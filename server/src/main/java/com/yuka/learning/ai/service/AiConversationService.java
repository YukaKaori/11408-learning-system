package com.yuka.learning.ai.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.yuka.learning.ai.context.ContextHints;
import com.yuka.learning.ai.context.LearningContext;
import com.yuka.learning.ai.context.LearningContextService;
import com.yuka.learning.ai.dto.ChatStatusResponse;
import com.yuka.learning.ai.dto.ConversationDetailResponse;
import com.yuka.learning.ai.dto.ConversationSummaryResponse;
import com.yuka.learning.ai.dto.CreateConversationRequest;
import com.yuka.learning.ai.dto.SendMessageRequest;
import com.yuka.learning.ai.dto.UpdateConversationRequest;
import com.yuka.learning.ai.entity.AiConversation;
import com.yuka.learning.ai.entity.AiMessage;
import com.yuka.learning.ai.entity.AiMessageRole;
import com.yuka.learning.ai.exception.AiErrorCode;
import com.yuka.learning.ai.mapper.AiConversationMapper;
import com.yuka.learning.ai.mapper.AiMessageMapper;
import com.yuka.learning.ai.prompt.PromptBuilder;
import com.yuka.learning.ai.prompt.PromptTemplate;
import com.yuka.learning.ai.provider.AiProvider;
import com.yuka.learning.ai.provider.ChatRequest;
import com.yuka.learning.ai.provider.ChatRole;
import com.yuka.learning.ai.provider.ChatTurn;
import com.yuka.learning.ai.stream.RelayCallback;
import com.yuka.learning.ai.stream.SseRelay;
import com.yuka.learning.common.OwnershipGuard;
import com.yuka.learning.common.exception.BusinessException;
import com.yuka.learning.exam.syllabus.Syllabus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Objects;
import java.util.stream.Collectors;

/**
 * Conversation CRUD plus the "send a message → stream the reply → persist
 * both sides" use-case. {@link SseRelay} owns the SSE mechanics; this class
 * only deals in plain text and persistence.
 */
@Service
public class AiConversationService {

    private static final String DEFAULT_TITLE = "新对话";
    private static final int TITLE_PREVIEW_LENGTH = 24;

    private final AiConversationMapper conversationMapper;
    private final AiMessageMapper messageMapper;
    private final LearningContextService learningContextService;
    private final PromptBuilder promptBuilder;
    private final SseRelay sseRelay;
    private final Syllabus syllabus;
    private final AiProvider provider;
    private final TransactionTemplate transactions;

    public AiConversationService(AiConversationMapper conversationMapper, AiMessageMapper messageMapper,
                                 LearningContextService learningContextService, PromptBuilder promptBuilder,
                                 SseRelay sseRelay, Syllabus syllabus, AiProvider provider,
                                 TransactionTemplate transactions) {
        this.conversationMapper = conversationMapper;
        this.messageMapper = messageMapper;
        this.learningContextService = learningContextService;
        this.promptBuilder = promptBuilder;
        this.sseRelay = sseRelay;
        this.syllabus = syllabus;
        this.provider = provider;
        this.transactions = transactions;
    }

    public ChatStatusResponse status(Long userId) {
        LocalDateTime last = messageMapper.lastSuccessfulReply(userId);
        return new ChatStatusResponse(provider.isConfigured(), last == null ? null
                : last.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli());
    }

    public List<ConversationSummaryResponse> list(Long userId) {
        return conversationMapper.selectList(new LambdaQueryWrapper<AiConversation>()
                        .eq(AiConversation::getUserId, userId)
                        .orderByDesc(AiConversation::getUpdatedAt))
                .stream()
                .map(ConversationSummaryResponse::from)
                .toList();
    }

    public ConversationDetailResponse create(Long userId, CreateConversationRequest request) {
        AiConversation conversation = new AiConversation();
        conversation.setUserId(userId);
        conversation.setTitle(request.title() != null && !request.title().isBlank()
                ? request.title() : DEFAULT_TITLE);
        conversation.setNodeCode(syllabus.resolve(request.nodeCode()));
        conversation.setArchived(false);
        conversationMapper.insert(conversation);
        return ConversationDetailResponse.from(conversation, List.of());
    }

    public ConversationDetailResponse get(Long userId, Long conversationId) {
        AiConversation conversation = requireOwned(userId, conversationId);
        return ConversationDetailResponse.from(conversation, messagesOf(userId, conversationId));
    }

    public ConversationSummaryResponse update(Long userId, Long conversationId, UpdateConversationRequest request) {
        AiConversation conversation = requireOwned(userId, conversationId);
        if (request.title() != null && !request.title().isBlank()) {
            conversation.setTitle(request.title());
        }
        if (request.archived() != null) {
            conversation.setArchived(request.archived());
        }
        conversationMapper.updateById(conversation);
        return ConversationSummaryResponse.from(conversation);
    }

    public void delete(Long userId, Long conversationId) {
        AiConversation conversation = requireOwned(userId, conversationId);
        conversationMapper.deleteById(conversation.getId());
    }

    private record Turn(AiMessage reply, String scope, List<ChatTurn> history, boolean replay) {}

    public SseEmitter streamReply(Long userId, Long conversationId, SendMessageRequest request) {
        // The row lock lasts only until the pair is reserved, never during model IO.
        Turn turn = Objects.requireNonNull(transactions.execute(ignored -> reserve(userId, conversationId, request)));
        AiMessage reply = turn.reply();
        if (turn.replay()) {
            return sseRelay.replay(reply.getContent(), reply.getIssueCode());
        }
        String trace = reply.getRequestId() + "/" + reply.getAttempt();
        try {
            LearningContext context = learningContextService.build(userId, ContextHints.scoped(turn.scope()));
            List<ChatTurn> messages = promptBuilder.build(PromptTemplate.TUTOR, context, turn.history(), null);
            return sseRelay.stream(new ChatRequest(messages, trace), new RelayCallback() {
                @Override
                public void onFinished(String text, boolean cancelled) {
                    finish(reply, text, cancelled ? AiErrorCode.REPLY_CANCELLED.code() : null);
                }

                @Override
                public void onFailed(String text, Throwable error) {
                    finish(reply, text, failureCode(error));
                }
            });
        } catch (RuntimeException ex) {
            finish(reply, "", failureCode(ex));
            throw ex;
        }
    }

    private Turn reserve(Long userId, Long conversationId, SendMessageRequest request) {
        AiConversation conversation = OwnershipGuard.require(conversationMapper.selectOne(
                new LambdaQueryWrapper<AiConversation>().eq(AiConversation::getId, conversationId)
                        .eq(AiConversation::getUserId, userId).last("FOR UPDATE")),
                AiConversation::getUserId, userId, AiErrorCode.CONVERSATION_NOT_FOUND,
                AiErrorCode.CONVERSATION_ACCESS_DENIED);
        String scope = request.nodeCode() == null ? conversation.getNodeCode() : syllabus.resolve(request.nodeCode());
        String id = request.requestId().toString();
        List<AiMessage> history = messagesOf(userId, conversationId);
        List<AiMessage> pair = history.stream().filter(m -> id.equals(m.getRequestId())).toList();
        AiMessage reply;
        if (pair.isEmpty()) {
            if (history.isEmpty()) conversation.setTitle(previewTitle(request.content()));
            conversation.setNodeCode(scope);
            conversation.setUpdatedAt(null); // request a fresh audit timestamp from strictUpdateFill
            conversationMapper.updateById(conversation);
            AiMessage question = message(conversation, id, AiMessageRole.USER, request.content());
            messageMapper.insert(question);
            history.add(question);
            reply = message(conversation, id, AiMessageRole.ASSISTANT, "");
            reply.setAttempt(request.attempt());
            reply.setIssueCode(AiErrorCode.REPLY_PENDING.code());
            messageMapper.insert(reply);
        } else {
            if (pair.size() != 2 || !pair.getFirst().getContent().equals(request.content())
                    || !Objects.equals(scope, conversation.getNodeCode())) {
                throw new BusinessException(AiErrorCode.TURN_CONFLICT);
            }
            reply = pair.getLast();
            // Replays of a successful send never regenerate it, including a lost final SSE event.
            if (reply.getIssueCode() == null || request.attempt() <= reply.getAttempt()) {
                return new Turn(reply, scope, List.of(), true);
            }
            if (history.getLast() != reply) throw new BusinessException(AiErrorCode.TURN_CONFLICT);
            if (reply.getIssueCode() == AiErrorCode.REPLY_PENDING.code()
                    && reply.getUpdatedAt().isAfter(LocalDateTime.now().minusMinutes(5))) {
                return new Turn(reply, scope, List.of(), true);
            }
            // Only an explicit new attempt may acquire a failed or abandoned turn.
            reply.setAttempt(request.attempt());
            reply.setIssueCode(AiErrorCode.REPLY_PENDING.code());
            reply.setUpdatedAt(null);
            messageMapper.updateById(reply);
        }

        // A retry should see the original question exactly once and no failed response fragments.
        var incomplete = history.stream().filter(m -> m.getIssueCode() != null)
                .map(AiMessage::getRequestId).collect(Collectors.toSet());
        List<ChatTurn> prompt = history.stream()
                .filter(m -> id.equals(m.getRequestId()) ? m.getRole() == AiMessageRole.USER
                        : !incomplete.contains(m.getRequestId()) && !Boolean.TRUE.equals(m.getTruncated()))
                .map(AiConversationService::toChatTurn).toList();
        return new Turn(reply, scope, prompt, false);
    }

    private static int failureCode(Throwable error) {
        return error instanceof BusinessException ex ? ex.getErrorCode().code() : AiErrorCode.STREAM_INTERRUPTED.code();
    }

    private void finish(AiMessage reply, String text, Integer issue) {
        if (!text.isBlank()) reply.setContent(text);
        reply.setTruncated(issue != null && !reply.getContent().isBlank());
        reply.setIssueCode(issue);
        reply.setUpdatedAt(null);
        // Fence stale callbacks if a server restart left an expired turn behind.
        int changed = messageMapper.update(reply, new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getId, reply.getId()).eq(AiMessage::getUserId, reply.getUserId())
                .eq(AiMessage::getAttempt, reply.getAttempt())
                .eq(AiMessage::getIssueCode, AiErrorCode.REPLY_PENDING.code()));
        if (changed != 1) throw new BusinessException(AiErrorCode.TURN_CONFLICT);
    }

    private List<AiMessage> messagesOf(Long userId, Long conversationId) {
        return messageMapper.selectList(new LambdaQueryWrapper<AiMessage>()
                .eq(AiMessage::getUserId, userId).eq(AiMessage::getConversationId, conversationId)
                .orderByAsc(AiMessage::getCreatedAt).orderByAsc(AiMessage::getId));
    }

    private static AiMessage message(AiConversation conversation, String requestId, AiMessageRole role, String text) {
        AiMessage message = new AiMessage();
        message.setConversationId(conversation.getId());
        message.setUserId(conversation.getUserId());
        message.setRequestId(requestId);
        message.setRole(role);
        message.setContent(text);
        message.setTruncated(false);
        return message;
    }

    private AiConversation requireOwned(Long userId, Long conversationId) {
        return OwnershipGuard.require(conversationMapper.selectById(conversationId), AiConversation::getUserId,
                userId, AiErrorCode.CONVERSATION_NOT_FOUND, AiErrorCode.CONVERSATION_ACCESS_DENIED);
    }

    private static ChatTurn toChatTurn(AiMessage message) {
        ChatRole role = message.getRole() == AiMessageRole.ASSISTANT ? ChatRole.ASSISTANT : ChatRole.USER;
        return new ChatTurn(role, message.getContent());
    }

    private static String previewTitle(String content) {
        String trimmed = content.trim();
        return trimmed.length() > TITLE_PREVIEW_LENGTH
                ? trimmed.substring(0, TITLE_PREVIEW_LENGTH) + "…" : trimmed;
    }
}
