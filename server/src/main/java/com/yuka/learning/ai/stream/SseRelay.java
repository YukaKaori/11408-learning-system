package com.yuka.learning.ai.stream;

import com.yuka.learning.ai.exception.AiErrorCode;
import com.yuka.learning.ai.provider.AiProvider;
import com.yuka.learning.ai.provider.ChatRequest;
import com.yuka.learning.ai.provider.ChatStreamListener;
import com.yuka.learning.common.api.ApiResponse;
import com.yuka.learning.common.exception.BusinessException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** One terminal outcome per stream. Persist before the browser can observe completion. */
@Slf4j
@Component
public class SseRelay {

    // Leave time for persistence and transport before the client's 65 s idle / 270 s total limits.
    static final Duration IDLE_LIMIT = Duration.ofSeconds(55);
    static final Duration TOTAL_LIMIT = Duration.ofSeconds(240);
    private final AiProvider aiProvider;
    private final ExecutorService streamingExecutor;

    public SseRelay(AiProvider aiProvider, ExecutorService aiStreamingExecutor) {
        this.aiProvider = aiProvider;
        this.streamingExecutor = aiStreamingExecutor;
    }

    public SseEmitter stream(ChatRequest request, RelayCallback callback) {
        Exchange exchange = new Exchange(request, callback);
        exchange.start();
        return exchange.emitter;
    }

    /** Re-send the durable result without another model call or database write. */
    public SseEmitter replay(String text, Integer issue) {
        SseEmitter emitter = new SseEmitter(10_000L);
        if (!text.isBlank()) send(emitter, "token", text);
        if (issue == null) {
            send(emitter, "done", "stop");
        } else {
            send(emitter, "error", new ApiResponse<Void>(issue, "AI reply unavailable", null, System.currentTimeMillis()));
        }
        emitter.complete();
        return emitter;
    }

    private static boolean send(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data));
            return true;
        } catch (IOException | IllegalStateException disconnected) {
            return false;
        }
    }

    private final class Exchange implements ChatStreamListener {
        private final SseEmitter emitter = new SseEmitter(Duration.ofSeconds(255).toMillis());
        private final ChatRequest request;
        private final RelayCallback callback;
        private final StringBuilder text = new StringBuilder();
        private final long started = System.nanoTime();
        private long lastText = started;
        private long firstMs = -1;
        private boolean ended;
        private final FutureTask<Void> generation;
        private final FutureTask<Void> watchdog;

        Exchange(ChatRequest request, RelayCallback callback) {
            this.request = request;
            this.callback = callback;
            generation = new FutureTask<>(() -> {
                try {
                    aiProvider.chat(request, this);
                } catch (RuntimeException ex) {
                    onError(ex);
                }
            }, null);
            watchdog = new FutureTask<>(this::monitor, null);
        }

        void start() {
            emitter.onTimeout(() -> abort(true));
            emitter.onError(ex -> abort(false));
            emitter.onCompletion(() -> abort(false));
            streamingExecutor.execute(watchdog);
            streamingExecutor.execute(generation);
        }

        // A comment flush detects a closed tab even while the model is silent.
        private void monitor() {
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    Thread.sleep(5000);
                    synchronized (this) {
                        if (ended) return;
                        long now = System.nanoTime();
                        if (now - started >= TOTAL_LIMIT.toNanos() || now - lastText >= IDLE_LIMIT.toNanos()) {
                            abort(true);
                            return;
                        }
                        emitter.send(SseEmitter.event().comment("alive"));
                    }
                }
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
            } catch (IOException | IllegalStateException disconnected) {
                abort(false);
            }
        }

        private synchronized void abort(boolean timedOut) {
            if (ended) return;
            generation.cancel(true);
            if (timedOut) onError(new BusinessException(AiErrorCode.PROVIDER_TIMEOUT));
            else onComplete("cancelled");
        }

        @Override
        public synchronized void onToken(String delta) {
            if (ended) return;
            if (!delta.isBlank()) {
                lastText = System.nanoTime();
                if (firstMs < 0) firstMs = TimeUnit.NANOSECONDS.toMillis(lastText - started);
            }
            text.append(delta);
            if (!send(emitter, "token", delta)) abort(false);
        }

        @Override
        public synchronized void onComplete(String reason) {
            if (ended) return;
            boolean cancelled = "cancelled".equals(reason);
            if (!cancelled && (!"stop".equals(reason) || firstMs < 0)) {
                onError(new BusinessException(AiErrorCode.STREAM_INTERRUPTED));
                return;
            }
            finish(cancelled ? AiErrorCode.REPLY_CANCELLED : null);
        }

        @Override
        public synchronized void onError(Throwable error) {
            if (ended) return;
            finish(error instanceof BusinessException ex && ex.getErrorCode() instanceof AiErrorCode code
                    ? code : AiErrorCode.STREAM_INTERRUPTED);
        }

        private void finish(AiErrorCode issue) {
            ended = true;
            // Do not interrupt a persistence callback running on the watchdog itself.
            watchdog.cancel(false);
            try {
                if (issue == null || issue == AiErrorCode.REPLY_CANCELLED) {
                    callback.onFinished(text.toString(), issue != null);
                } else {
                    callback.onFailed(text.toString(), new BusinessException(issue));
                }
            } catch (RuntimeException persistenceFailure) {
                log.error("AI trace={} failed to store reply", request.trace());
                issue = AiErrorCode.STREAM_INTERRUPTED;
            }
            log.info("AI trace={} firstMs={} totalMs={} result={}", request.trace(), firstMs,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started), issue == null ? 0 : issue.code());
            if (issue == null) send(emitter, "done", "stop");
            else if (issue == AiErrorCode.REPLY_CANCELLED) send(emitter, "done", "cancelled");
            else send(emitter, "error", ApiResponse.failure(issue));
            emitter.complete();
        }
    }
}
