package com.yuka.learning.mastery;

import com.yuka.learning.ai.context.ContextHints;
import com.yuka.learning.ai.context.LearningContextService;
import com.yuka.learning.content.ContentPack;
import com.yuka.learning.content.PackValidator;
import com.yuka.learning.exam.ExamPhase;
import com.yuka.learning.exam.ExamSubject;
import com.yuka.learning.exam.syllabus.Syllabus;
import com.yuka.learning.mistake.MistakeService;
import com.yuka.learning.question.QuestionService;
import com.yuka.learning.question.entity.AttemptResult;
import com.yuka.learning.question.entity.Question;
import com.yuka.learning.question.grading.QuestionRules;
import com.yuka.learning.user.entity.User;
import com.yuka.learning.user.entity.UserStatus;
import com.yuka.learning.user.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** A fresh, non-networked database. Test transactions roll back users, tokens and all answers. */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:a5;MODE=MySQL;DATABASE_TO_LOWER=TRUE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.flyway.enabled=false",
        "app.content.packs-dir=", "app.ai.deepseek.api-key="
})
@ActiveProfiles("test")
@AutoConfigureMockMvc
@Transactional
class A5BaselineTest {
    private static final Path LAB = Path.of("../experiments/a5");
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired UserMapper users;
    @Autowired PasswordEncoder encoder;
    @Autowired MockMvc mvc;
    @Autowired QuestionService questions;
    @Autowired MistakeService mistakes;
    @Autowired MasteryService mastery;
    @Autowired RecommendationService ranking;
    @Autowired LearningContextService tutor;
    @Autowired Syllabus syllabus;
    private JsonNode split;
    private Clock clock;
    private LocalDateTime cutoff;
    private String point;
    private final Set<String> practice = new HashSet<>();
    private final List<ContentPack.Item> offline = new ArrayList<>();

    @BeforeEach
    void load() throws Exception {
        split = json.readTree(Files.readString(LAB.resolve("split.json")));
        point = split.get("point").asString();
        clock = Clock.fixed(Instant.parse(split.get("asOf").asString()), ZoneId.of(split.get("zone").asString()));
        // The database stores local server times, while phases use the learner's time zone.
        cutoff = LocalDateTime.ofInstant(clock.instant(), ZoneId.systemDefault());
        for (var family : split.get("families")) {
            if (family.get("use").asString().equals("practice")) {
                for (var key : family.get("keys")) practice.add(key.asString());
            }
        }
        assertThat(db.queryForObject("SELECT COUNT(*) FROM users", Integer.class)).isZero();
        var files = new ArrayList<>(List.of(LAB.resolve("development.a5")));
        // Normal CI does not possess the final set. The acceptance runner requires it.
        if (Boolean.getBoolean("a5.export")) files.add(Path.of("../.a5-private/final.a5"));
        for (var file : files) {
            var items = json.readValue(Files.readString(file), ContentPack.Item[].class);
            assertThat(items.length).isEqualTo(2);
            offline.addAll(List.of(items));
        }
    }

    private User account(String name) {
        User user = new User();
        user.setUsername("a5-" + name);
        user.setNickname(name);
        user.setEmail(name + "@a5.invalid");
        user.setPasswordHash(encoder.encode(password));
        user.setStatus(UserStatus.ACTIVE);
        users.insert(user);
        return user;
    }

    private final String password = "A5!" + UUID.randomUUID();

    private String login(User user) throws Exception {
        var body = json.writeValueAsString(Map.of("usernameOrEmail", user.getUsername(), "password", password));
        var response = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse();
        return "Bearer " + json.readTree(response.getContentAsByteArray()).get("data").get("accessToken").asString();
    }

    private Question byKey(long userId, String key) {
        assertThat(practice).contains(key);
        return questions.requireVisible(userId, db.queryForObject(
                "SELECT id FROM questions WHERE pack_key = ? AND status=0 AND deleted=0", Long.class, key));
    }

    private void seed(User alpha) {
        for (var row : split.get("history")) {
            assertThat(row.get("account").asString()).isEqualTo(alpha.getNickname());
            Question q = byKey(alpha.getId(), row.get("key").asString());
            String response = row.get("response").asString();
            var result = AttemptResult.valueOf(questions.grade(q, response).name());
            var at = clock.instant().minus(row.get("hoursAgo").asLong(), ChronoUnit.HOURS);
            questions.recordAttempt(alpha.getId(), q, null, response, result, false, 30, at);
            mistakes.onAttempt(alpha.getId(), q, result, at, clock.getZone());
        }
    }

    private record Replay(Double mastery, int attempts, int mistakes,
                          Map<String, List<RecommendationService.Focus>> scopes,
                          List<RecommendationService.Focus> today) {}

    private Replay replay(long userId) {
        var snapshot = mastery.snapshotAt(userId, cutoff);
        var stats = snapshot.of(point);
        var phase = ExamPhase.of(ChronoUnit.DAYS.between(LocalDate.now(clock),
                LocalDate.parse(split.get("examDate").asString())));
        assertThat(phase).isEqualTo(ExamPhase.SPRINT);
        var scopes = new TreeMap<String, List<RecommendationService.Focus>>();
        for (var subject : ExamSubject.values()) {
            scopes.put(subject.code(), ranking.rankAt(snapshot, phase, subject.code(), Integer.MAX_VALUE, cutoff));
        }
        return new Replay(stats.mastery(), stats.attempts(), stats.mistakes(), scopes,
                ranking.rankAcrossPapersAt(snapshot, phase, 3, cutoff));
    }

    @Test
    void replayBothAccountsAndProbeOrdinaryEntrances() throws Exception {
        var alpha = account("alpha");
        var beta = account("beta");
        seed(alpha);
        Replay weak = replay(alpha.getId());
        Replay fresh = replay(beta.getId());
        assertThat(weak.attempts()).isEqualTo(2);
        assertThat(weak.mistakes()).isEqualTo(2);
        assertThat(weak.mastery()).isLessThan(0.20);
        assertThat(fresh.attempts()).isZero();
        assertThat(fresh.mistakes()).isZero();
        assertThat(fresh.mastery()).isNull();
        assertThat(replay(alpha.getId())).isEqualTo(weak);
        assertThat(replay(beta.getId())).isEqualTo(fresh);

        var left = login(alpha);
        var right = login(beta);
        var leftSession = probe(alpha.getId(), left);
        var rightSession = probe(beta.getId(), right);
        for (var entry : Map.of(left, rightSession, right, leftSession).entrySet()) {
            mvc.perform(get("/api/v1/practice/sessions/" + entry.getValue()).header("Authorization", entry.getKey()))
                    .andExpect(status().isForbidden());
        }
        if (Boolean.getBoolean("a5.export")) {
            var destination = Path.of("target/a5/replay.json");
            Files.createDirectories(destination.getParent());
            Files.writeString(destination, json.writerWithDefaultPrettyPrinter()
                    .writeValueAsString(new TreeMap<>(Map.of("alpha", weak, "beta", fresh))));
        }
    }

    private JsonNode call(String auth, MockHttpServletRequestBuilder request) throws Exception {
        var result = mvc.perform(request.header("Authorization", auth).contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk()).andReturn().getResponse();
        JsonNode response = json.readTree(result.getContentAsByteArray());
        assertThat(response.get("code").asInt()).isZero();
        checkText(response.toString());
        return response.get("data");
    }

    private void checkText(String text) {
        // No assertion should print an answer, the protected question or the source text.
        for (var item : offline) {
            assertThat(text.contains(item.key()) || text.contains(item.stem()) || text.contains(item.analysis()))
                    .as("offline material exposed: %s", item.key()).isFalse();
        }
    }

    private String probe(long userId, String auth) throws Exception {
        // Enumerate every active question, not just those drawn by a random practice or paper.
        var visible = questions.visibleTagsByQuestion(userId).keySet();
        assertThat(visible).hasSize(db.queryForObject(
                "SELECT COUNT(*) FROM questions WHERE deleted=0 AND status=0", Integer.class));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM questions WHERE pack_key LIKE 'eval-%'", Integer.class))
                .isZero();
        var expected = new HashSet<Long>();
        for (String key : practice) expected.add(byKey(userId, key).getId());
        var catalog = call(auth, get("/api/v1/questions").param("nodeCode", point));
        assertThat(catalog.get("total").asInt()).isEqualTo(expected.size());
        Set<Long> listed = new HashSet<>();
        for (var item : catalog.get("items")) {
            listed.add(item.get("id").asLong());
            call(auth, get("/api/v1/questions/" + item.get("id").asString()));
        }
        assertThat(listed).isEqualTo(expected);
        var practiceSet = call(auth, post("/api/v1/practice/sessions").content(
                json.writeValueAsString(Map.of("mode", "topic", "nodeCode", point, "count", 50))));
        assertThat(practiceSet.get("items").size()).isEqualTo(expected.size());
        Set<Long> drawn = new HashSet<>();
        for (var item : practiceSet.get("items")) {
            drawn.add(item.get("question").get("id").asLong());
        }
        assertThat(drawn).isEqualTo(expected);
        for (String mode : List.of("random", "weakness")) {
            var draw = call(auth, post("/api/v1/practice/sessions").content(
                    json.writeValueAsString(Map.of("mode", mode, "subject", "cs408", "count", 10))));
            assertThat(draw.get("items").size()).isPositive();
            for (var item : draw.get("items")) assertThat(visible).contains(item.get("question").get("id").asLong());
        }
        call(auth, get("/api/v1/mistakes"));
        call(auth, get("/api/v1/mastery/focus").param("scope", "cs408"));
        checkText(json.writeValueAsString(tutor.build(userId, ContextHints.scoped(point))));
        // Offline material is never assigned a database id. A nonexistent id cannot be explained.
        mvc.perform(post("/api/v1/ai/questions/0/explain/stream").header("Authorization", auth))
                .andExpect(status().isNotFound());
        var paper = call(auth, post("/api/v1/papers/assemble").content("{\"subject\":\"cs408\"}"));
        var sitting = call(auth, post("/api/v1/paper-sessions").content(
                json.writeValueAsString(Map.of("paperId", paper.get("id").asString()))));
        int total = 0;
        for (var section : sitting.get("sections")) {
            for (var item : section.get("items")) {
                assertThat(visible).contains(item.get("question").get("id").asLong());
                total++;
            }
        }
        assertThat(total).isEqualTo(paper.get("questionCount").asInt()).isPositive();
        return practiceSet.get("session").get("id").asString();
    }

    @Test
    void evidenceWindowIncludesBothBoundariesButNeverTomorrow() {
        long id = account("alpha").getId();
        var q = byKey(id, "cs408-os-001");
        for (var instant : List.of(cutoff.minusDays(365).minusSeconds(1), cutoff.minusDays(365),
                cutoff, cutoff.plusSeconds(1))) {
            questions.recordAttempt(id, q, null, "B", AttemptResult.CORRECT, false, 30,
                    instant.atZone(ZoneId.systemDefault()).toInstant());
        }
        var stats = mastery.snapshotAt(id, cutoff).of(point);
        assertThat(stats.attempts()).isEqualTo(2);
        assertThat(stats.lastAttemptAt()).isEqualTo(cutoff);
    }

    @Test
    void offlineQuestionsFollowHouseRulesButCannotBeImported() {
        db.query("SELECT stem, analysis FROM questions", (org.springframework.jdbc.core.RowCallbackHandler)
                row -> checkText(row.getString("stem") + "\n" + row.getString("analysis")));
        for (var item : offline) {
            var valid = QuestionRules.validate(syllabus, new QuestionRules.Draft(item.subject(),
                    item.section(), item.type(), item.points(), item.difficulty(), item.score(),
                    item.source(), item.sourceYear(), item.stem(), item.passage(), item.options(),
                    item.answer(), item.accept(), item.analysis()));
            assertThat(valid.points()).containsExactly(point);
            assertThat(valid.analysis()).isNotBlank();
            var pack = new ContentPack("probe", "probe", 1, null, null, null, List.of(item), null);
            assertThat(PackValidator.validate(syllabus, List.of(pack)).errors())
                    .singleElement().asString().contains("reserved");
        }
    }
}
