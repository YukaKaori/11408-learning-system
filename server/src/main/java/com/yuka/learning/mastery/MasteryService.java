package com.yuka.learning.mastery;

import com.yuka.learning.exam.syllabus.Syllabus;
import com.yuka.learning.mistake.MistakeService;
import com.yuka.learning.question.QuestionService;
import com.yuka.learning.question.entity.AttemptResult;
import com.yuka.learning.question.mapper.PointAttemptRow;
import com.yuka.learning.question.mapper.QuestionAttemptMapper;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Builds {@link MasterySnapshot}s from the answer log. Owns no tables and no
 * cache — the same per-request read-model contract as Today and Analytics.
 *
 * <p>Evidence older than a year is not read: at a 30-day half-life its weight
 * is below 0.0003, and bounding the window bounds the query.
 */
@Service
public class MasteryService {

    static final int EVIDENCE_WINDOW_DAYS = 365;

    private final QuestionAttemptMapper attemptMapper;
    private final QuestionService questionService;
    private final MistakeService mistakeService;
    private final Syllabus syllabus;

    public MasteryService(QuestionAttemptMapper attemptMapper, QuestionService questionService,
                          MistakeService mistakeService, Syllabus syllabus) {
        this.attemptMapper = attemptMapper;
        this.questionService = questionService;
        this.mistakeService = mistakeService;
        this.syllabus = syllabus;
    }

    public MasterySnapshot snapshot(Long userId) {
        LocalDateTime now = LocalDateTime.now();
        return build(userId, now, attemptMapper.findPointAttemptsSince(userId, now.minusDays(EVIDENCE_WINDOW_DAYS)));
    }

    // Replay against a frozen bank and mistake set. This limits attempt time only,
    // it cannot reconstruct historical tags or mistakes from a live database.
    MasterySnapshot snapshotAt(Long userId, LocalDateTime now) {
        // Only replay has a strict cut-off. DATETIME may round a just-recorded live answer up.
        var rows = attemptMapper.findPointAttemptsSince(userId, now.minusDays(EVIDENCE_WINDOW_DAYS)).stream()
                .filter(row -> !row.getAttemptedAt().isAfter(now))
                .sorted(Comparator.comparing(PointAttemptRow::getAttemptedAt)
                        .thenComparing(PointAttemptRow::getAttemptId).thenComparing(PointAttemptRow::getNodeCode))
                .toList();
        return build(userId, now, rows);
    }

    private MasterySnapshot build(Long userId, LocalDateTime now, List<PointAttemptRow> rows) {
        Map<String, MasteryModel.Evidence> evidence = new HashMap<>();
        Map<Long, List<String>> answerTags = new HashMap<>();
        Map<Long, Boolean> answerCorrect = new HashMap<>();
        for (PointAttemptRow row : rows) {
            // A code retired from the syllabus keeps its history rows but no longer counts.
            if (syllabus.contains(row.getNodeCode()) && syllabus.require(row.getNodeCode()).isPoint()) {
                AttemptResult result = AttemptResult.of(row.getResult());
                evidence.computeIfAbsent(row.getNodeCode(), code -> new MasteryModel.Evidence())
                        .add(result, row.getAttemptedAt(), now);
                answerTags.computeIfAbsent(row.getAttemptId(), id -> new ArrayList<>()).add(row.getNodeCode());
                answerCorrect.put(row.getAttemptId(), result == AttemptResult.CORRECT);
            }
        }

        NodeCounts counts = new NodeCounts(syllabus);
        answerTags.forEach((id, tags) -> counts.attempt(tags, answerCorrect.get(id)));
        questionService.visibleTagsByQuestion(userId).values().forEach(counts::question);
        questionService.pointsOf(mistakeService.activeQuestionIds(userId)).values().forEach(counts::mistake);
        return MasterySnapshot.build(syllabus, evidence, counts);
    }
}
