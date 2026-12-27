package com.yuka.learning.ai.controller;

import com.yuka.learning.ai.exception.AiErrorCode;
import com.yuka.learning.auth.security.AuthenticatedUser;
import com.yuka.learning.common.exception.BusinessException;
import com.yuka.learning.paper.PaperSessionService;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ModelAttribute;

/** Cover both controllers, including direct history and explanation requests from another tab. */
@ControllerAdvice(assignableTypes = {AiChatController.class, AiGenerationController.class})
public class ExamChatGuard {
    private final PaperSessionService papers;

    public ExamChatGuard(PaperSessionService papers) {
        this.papers = papers;
    }

    @ModelAttribute
    public void requireOutsideExam(@AuthenticationPrincipal AuthenticatedUser user) {
        if (user != null && papers.hasUnsubmittedPaper(user.id())) {
            throw new BusinessException(AiErrorCode.EXAM_IN_PROGRESS);
        }
    }
}
