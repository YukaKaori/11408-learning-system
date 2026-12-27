package com.yuka.learning.ai;

import com.yuka.learning.ai.dto.CreateConversationRequest;
import com.yuka.learning.ai.dto.SendMessageRequest;
import com.yuka.learning.ai.exception.AiErrorCode;
import com.yuka.learning.ai.provider.AiProvider;
import com.yuka.learning.ai.provider.ChatRequest;
import com.yuka.learning.ai.provider.ChatStreamListener;
import com.yuka.learning.ai.service.AiConversationService;
import com.yuka.learning.auth.security.AuthenticatedUser;
import com.yuka.learning.auth.token.TokenService;
import com.yuka.learning.common.exception.BusinessException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@ActiveProfiles("test")
@AutoConfigureMockMvc
class AiChatTurnTest {
    private static final long USER = 4181L;
    private static final long OTHER = 4182L;
    @Autowired AiConversationService chats;
    @Autowired JdbcTemplate db;
    @Autowired MockMvc mvc;
    @MockitoBean AiProvider model;
    @MockitoBean TokenService tokens;
    private final BlockingQueue<Call> calls = new LinkedBlockingQueue<>();
    private final UUID key = UUID.randomUUID();
    private Long thread;

    record Call(ChatRequest request, ChatStreamListener stream) {}

    @BeforeEach
    void prepare() {
        db.update("DELETE FROM ai_messages WHERE user_id IN (?,?)", USER, OTHER);
        db.update("DELETE FROM ai_conversations WHERE user_id IN (?,?)", USER, OTHER);
        when(model.isConfigured()).thenReturn(true);
        doAnswer(invocation -> {
            calls.add(new Call(invocation.getArgument(0), invocation.getArgument(1)));
            return null;
        }).when(model).chat(any(), any());
        thread = Long.valueOf(chats.create(USER, new CreateConversationRequest(null, null)).id());
    }

    private SendMessageRequest pv(int attempt) {
        return new SendMessageRequest("PV", null, key, attempt);
    }

    private Call next() throws InterruptedException {
        var call = calls.poll(3, TimeUnit.SECONDS);
        assertThat(call).isNotNull();
        return call;
    }

    @Test
    void sseCompletionRetainsOnlyThisRequestsAuthenticatedIdentity() throws Exception {
        when(tokens.parseAccessToken("test-access")).thenReturn(new TokenService.AccessTokenClaims(USER, "tester"));
        var started = mvc.perform(post("/api/v1/ai/conversations/{id}/messages", thread)
                        .header("Authorization", "Bearer test-access")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"content\":\"PV\",\"requestId\":\"" + key + "\"}"))
                .andExpect(request().asyncStarted()).andReturn();
        var stream = next().stream();
        stream.onToken("answer");
        stream.onComplete("stop");
        var finished = mvc.perform(asyncDispatch(started)).andExpect(status().isOk()).andReturn();
        assertThat(finished.getResponse().getContentAsString()).contains("event:token", "answer", "event:done");
        assertThat(finished.getRequest().getSession(false)).isNull();
        mvc.perform(get("/api/v1/ai/conversations/status")).andExpect(status().isUnauthorized());
    }

    @Test
    void retryReusesQuestionAndReplacementIsTheOnlyPersistedAnswer() throws Exception {
        assertThat(chats.status(USER).configured()).isTrue();
        assertThat(chats.status(USER).lastSuccessAt()).isNull();
        chats.streamReply(USER, thread, pv(1));
        var first = next().stream();
        first.onToken("fragment");
        first.onError(new BusinessException(AiErrorCode.STREAM_INTERRUPTED));
        first.onComplete("stop");
        var failed = chats.get(USER, thread).messages();
        assertThat(failed).hasSize(2);
        assertThat(failed.getLast().issueCode()).isEqualTo(190007);
        assertThat(failed.getLast().truncated()).isTrue();
        assertThat(failed.getLast().content()).isEqualTo("fragment");
        assertThat(chats.status(USER).lastSuccessAt()).isNull();

        chats.streamReply(USER, thread, pv(1));
        chats.streamReply(USER, thread, pv(2));
        var retry = next();
        assertThat(retry.request().trace()).isEqualTo(key + "/2");
        assertThat(retry.request().messages()).hasSize(2);
        assertThat(retry.request().messages().getLast().content()).isEqualTo("PV");
        retry.stream().onToken("complete");
        retry.stream().onComplete("stop");
        chats.streamReply(USER, thread, pv(3));
        verify(model, times(2)).chat(any(), any());
        var restored = chats.get(USER, thread).messages();
        assertThat(restored).hasSize(2);
        assertThat(restored.getFirst().id()).isEqualTo(failed.getFirst().id());
        assertThat(restored.getLast().id()).isEqualTo(failed.getLast().id());
        assertThat(restored.getLast().attempt()).isEqualTo(2);
        assertThat(restored.getLast().content()).isEqualTo("complete");
        assertThat(restored.getLast().issueCode()).isNull();
        assertThat(chats.status(USER).lastSuccessAt()).isNotNull();
        assertThat(chats.status(OTHER).lastSuccessAt()).isNull();
        chats.delete(USER, thread);
        assertThat(chats.status(USER).lastSuccessAt()).isNull();
    }

    @Test
    void concurrentPostsReserveOnePairAndCannotUseAnotherOwnersThread() throws Exception {
        try (var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var one = pool.submit(() -> chats.streamReply(USER, thread, pv(1)));
            var two = pool.submit(() -> chats.streamReply(USER, thread, pv(1)));
            one.get(5, TimeUnit.SECONDS);
            two.get(5, TimeUnit.SECONDS);
        }
        var first = next();
        chats.streamReply(USER, thread, pv(2));
        assertThatThrownBy(() -> chats.streamReply(OTHER, thread, pv(1))).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> chats.streamReply(USER, thread, new SendMessageRequest("changed", null, key, 2)))
                .isInstanceOf(BusinessException.class);
        first.stream().onComplete("cancelled");
        assertThat(chats.get(USER, thread).messages()).hasSize(2);
        assertThat(chats.get(USER, thread).messages().getLast().issueCode()).isEqualTo(190014);
        verify(model).chat(any(), any());
    }

    @Test
    void emptyAndLengthLimitedStreamsNeverBecomeSuccessful() throws Exception {
        chats.streamReply(USER, thread, pv(1));
        next().stream().onComplete("stop");
        assertThat(chats.get(USER, thread).messages().getLast().issueCode()).isEqualTo(190007);
        chats.streamReply(USER, thread, pv(2));
        var stream = next().stream();
        stream.onToken("partial");
        stream.onComplete("length");
        assertThat(chats.get(USER, thread).messages().getLast().truncated()).isTrue();
        assertThat(chats.status(USER).lastSuccessAt()).isNull();
    }

    @Test
    void examBlocksDirectAccessForItsOwnerOnly() throws Exception {
        db.update("""
                INSERT INTO paper_sessions (id,user_id,paper_id,subject,kind,title,sections,full_score,whole,
                    time_limit_minutes,started_at,deadline_at,answers,created_at,updated_at)
                VALUES (?, ?, 1,'cs408','mock','A1','[]',150,1,180,NOW(),NOW(),'{}',NOW(),NOW())
                """, USER, USER);
        try {
            for (long id : List.of(USER, OTHER)) {
                var auth = UsernamePasswordAuthenticationToken.authenticated(
                        new AuthenticatedUser(id, "tester"), null, List.of());
                mvc.perform(get("/api/v1/ai/conversations/status").with(authentication(auth)))
                        .andExpect(status().is(id == USER ? 403 : 200))
                        .andExpect(jsonPath("$.code").value(id == USER ? 190015 : 0));
            }
        } finally {
            db.update("DELETE FROM paper_sessions WHERE id = ?", USER);
        }
    }
}
