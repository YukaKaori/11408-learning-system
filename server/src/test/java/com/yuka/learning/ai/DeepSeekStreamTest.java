package com.yuka.learning.ai;

import com.yuka.learning.ai.exception.AiErrorCode;
import com.yuka.learning.ai.provider.ChatRequest;
import com.yuka.learning.ai.provider.ChatStreamListener;
import com.yuka.learning.ai.provider.DeepSeekProvider;
import com.yuka.learning.common.exception.BusinessException;
import com.yuka.learning.config.AppProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** Exercise the actual stream decoder without a key or a network connection. */
class DeepSeekStreamTest {
    private static final String URL = "https://model.invalid";
    private static final String CHUNK = "data: {\"choices\":[{\"delta\":{\"content\":\"P(V)\"}}]}\n\n";
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();

    private Result run(String key, String model) {
        var config = new AppProperties.Ai.DeepSeek(key, URL, model, 0.2, 1, 256, Duration.ofSeconds(1), true);
        var properties = new AppProperties(null, null, new AppProperties.Ai("deepseek", config, 500), null, null);
        var provider = new DeepSeekProvider(builder.build(), new ObjectMapper(), properties);
        Result result = new Result();
        provider.chat(new ChatRequest(List.of()), result);
        server.verify();
        return result;
    }

    @Test
    void blankConfigurationNeverSends() {
        assertThat(run("", "model").issue).isEqualTo(AiErrorCode.PROVIDER_NOT_CONFIGURED);
        assertThat(run("test", " ").issue).isEqualTo(AiErrorCode.PROVIDER_NOT_CONFIGURED);
    }

    @ParameterizedTest
    @CsvSource({"401,190003", "402,190005", "404,190006", "429,190004", "408,190002"})
    void reportsFailureWithoutForwardingTheBody(int status, int code) {
        server.expect(requestTo(URL + "/chat/completions"))
                .andRespond(withStatus(HttpStatus.valueOf(status)).body("private upstream response"));
        assertThat(run("test", "model").issue.code()).isEqualTo(code);
    }

    @Test
    void eofWithoutTerminatorKeepsPartialTextAndNeverRetries() {
        server.expect(requestTo(URL + "/chat/completions")).andRespond(withSuccess(CHUNK, MediaType.TEXT_EVENT_STREAM));
        Result result = run("test", "model");
        assertThat(result.content).isEqualTo("P(V)");
        assertThat(result.issue).isEqualTo(AiErrorCode.STREAM_INTERRUPTED);
        assertThat(result.finish).isNull();
    }

    @Test
    void retriesBeforeFirstTokenAndRecognizesExplicitEnd() {
        server.expect(requestTo(URL + "/chat/completions")).andRespond(withStatus(HttpStatus.BAD_GATEWAY));
        server.expect(requestTo(URL + "/chat/completions"))
                .andRespond(withSuccess(CHUNK + "data: [DONE]\n\n", MediaType.TEXT_EVENT_STREAM));
        Result result = run("test", "model");
        assertThat(result.content).isEqualTo("P(V)");
        assertThat(result.finish).isEqualTo("stop");
        assertThat(result.issue).isNull();
    }

    private static final class Result implements ChatStreamListener {
        String content = "";
        String finish;
        AiErrorCode issue;

        public void onToken(String delta) { content += delta; }
        public void onComplete(String reason) { finish = reason; }
        public void onError(Throwable error) {
            assertThat(error.getMessage()).doesNotContain("private upstream response");
            issue = (AiErrorCode) ((BusinessException) error).getErrorCode();
        }
    }
}
