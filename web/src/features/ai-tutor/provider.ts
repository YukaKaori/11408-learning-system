import { AiStreamError, openSseStream, parseSseStream, parseStreamError } from '@/api/sse'
import type { SendMessagePayload } from '@/api/modules/ai'
import type { ChatMessage } from './types'

/**
 * Chat provider abstraction — the ONLY seam through which the chat UI talks
 * to a model. {@link ServerSseChatProvider} is the real DeepSeek-backed
 * implementation (via the server's AiService); the UI never changes based on
 * which provider is wired in.
 */
export interface ChatProvider {
  /** Stable identifier, e.g. 'server-sse'. */
  readonly id: string
  /**
   * Stream the assistant reply for the given history as text chunks.
   * Consumers append chunks as they arrive; the generator completing means
   * the reply is finished. Abort by breaking out of the loop.
   */
  streamReply(history: ChatMessage[]): AsyncGenerator<string, void, undefined>
  /** Cancels an in-flight {@link streamReply}, if any. No-op otherwise. */
  cancel?(): void
}

// Re-exported for existing importers; the transport itself now lives in
// `api/sse.ts`, shared with the Notes selection toolbar (Phase 16 Step 5).
export { AiStreamError }

// Never expose an upstream response body or API key in either chat surface.
const issueKeys: Record<number, string> = {
  190000: 'unconfigured',
  190001: 'unavailable',
  190002: 'timeout',
  190003: 'auth',
  190004: 'limited',
  190005: 'quota',
  190006: 'model',
  190007: 'interrupted',
  190008: 'long',
  190010: 'missing',
  190011: 'missing',
  190012: 'pending',
  190013: 'conflict',
  190014: 'stopped',
  190015: 'exam',
  429: 'limited',
  504: 'timeout',
  401: 'session',
}

export function chatIssue(error: unknown) {
  if (error instanceof Error && error.name === 'AbortError') return 'companion.stopped'
  const code = error && typeof error === 'object' && 'code' in error ? Number(error.code) : -1
  return 'companion.' + (issueKeys[code] ?? 'unavailable')
}

/**
 * Real chat provider — POSTs the latest user message to the AI Tutor's
 * streaming endpoint and yields token deltas as they arrive over SSE.
 */
export class ServerSseChatProvider implements ChatProvider {
  readonly id = 'server-sse'

  private abortController: AbortController | null = null

  constructor(
    private readonly conversationId: string,
    private readonly context: Pick<SendMessagePayload, 'nodeCode'> = {},
  ) {}

  cancel() {
    this.abortController?.abort()
  }

  async *streamReply(history: ChatMessage[]): AsyncGenerator<string, void, undefined> {
    const lastUserMessage = [...history].reverse().find((message) => message.role === 'user')
    const reply = history.at(-1)
    if (!lastUserMessage?.requestId || !reply?.attempt || reply.requestId !== lastUserMessage.requestId) {
      throw new AiStreamError(190013, 'Missing chat turn')
    }

    const payload: SendMessagePayload = {
      content: lastUserMessage.content,
      requestId: lastUserMessage.requestId,
      attempt: reply.attempt,
      nodeCode: this.context.nodeCode,
    }

    const controller = new AbortController()
    this.abortController = controller
    let timedOut = false
    let received = false
    function expire() {
      timedOut = true
      controller.abort()
    }
    // Bound both the wait for text and the entire turn, including the POST.
    const total = setTimeout(expire, 270_000)
    let idle = setTimeout(expire, 65_000)
    try {
      const reader = await openSseStream(
        `/v1/ai/conversations/${this.conversationId}/messages`,
        payload,
        controller.signal,
      )
      for await (const event of parseSseStream(reader)) {
        if (event.event === 'token') {
          if (!event.data) continue
          if (event.data.trim()) {
            received = true
            clearTimeout(idle)
            idle = setTimeout(expire, 65_000)
          }
          yield event.data
        } else if (event.event === 'error') {
          throw parseStreamError(event.data)
        } else if (event.event === 'done') {
          if (event.data === 'cancelled') throw new DOMException('Cancelled', 'AbortError')
          if (!received || event.data !== 'stop') break
          return
        }
      }
      throw new AiStreamError(190007, 'Incomplete AI reply')
    } catch (error) {
      if (timedOut) throw new AiStreamError(190002, 'AI stream timeout')
      throw error
    } finally {
      clearTimeout(total)
      clearTimeout(idle)
      controller.abort()
      this.abortController = null
    }
  }
}
