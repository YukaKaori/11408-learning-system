import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { createConversation } from '@/api/modules/ai'
import { openSseStream } from '@/api/sse'
import { useCompanionChat } from '../useCompanionChat'

vi.mock('@/api/modules/ai', () => ({ createConversation: vi.fn() }))
vi.mock('@/api/sse', async (original) => ({
  ...(await original<typeof import('@/api/sse')>()),
  openSseStream: vi.fn(),
}))

const scope = () => {
  const owner = effectScope()
  const chat = owner.run(useCompanionChat)!
  return { chat, owner }
}
const created = {
  id: 'thread1',
  title: '',
  nodeCode: null,
  archived: false,
  updatedAt: 1,
  messages: [],
}

function respond(...chunks: string[]) {
  vi.mocked(createConversation).mockResolvedValue(created)
  vi.mocked(openSseStream).mockResolvedValueOnce(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
        controller.close()
      },
    }).getReader(),
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('Xiaotuan quick chat', () => {
  it('can start a turn on LAN browsers without randomUUID', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    const { chat } = scope()
    respond('event: token\ndata: Hello\n\nevent: done\ndata: stop\n\n')
    chat.draft.value = 'PV'
    await chat.send()
    expect(chat.messages.value[0]?.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(chat.status.value).toBe('complete')
  })

  it('sends only after submit, ignores double clicks and reuses the same conversation', async () => {
    const { chat } = scope()
    expect(chat.status.value).toBe('idle')
    expect(createConversation).not.toHaveBeenCalled()
    respond('event: token\r\ndata: Hello\r\n\r', '\nevent: done\r\ndata: stop\r\n\r\n')
    chat.draft.value = '  PV  '
    const first = chat.send()
    expect(chat.status.value).toBe('thinking')
    chat.draft.value = 'Next'
    await chat.send()
    await first
    expect(chat.status.value).toBe('complete')
    expect(chat.messages.value.map((m) => m.content)).toEqual(['PV', 'Hello'])
    respond('event: token\ndata: Hi\n\nevent: done\ndata: stop\n\n')
    await chat.send()
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(openSseStream).toHaveBeenLastCalledWith(
      '/v1/ai/conversations/thread1/messages',
      { content: 'Next', nodeCode: undefined, requestId: expect.any(String), attempt: 1 },
      expect.any(AbortSignal),
    )
    chat.reset()
    expect(chat.conversationId.value).toBe('')
    expect(chat.messages.value).toHaveLength(0)
  })

  it('retries the same turn once, preserves the draft and replaces a partial answer', async () => {
    const { chat } = scope()
    respond('event: token\ndata: partial\n\n')
    chat.draft.value = 'PV'
    await chat.send()
    const id = chat.messages.value[0]!.requestId
    expect(id).toBeTruthy()
    chat.draft.value = 'next question'
    respond('event: token\ndata: full reply\n\nevent: done\ndata: stop\n\n')
    await Promise.all([chat.retry(), chat.retry()])
    await chat.retry()
    expect(chat.messages.value.map(m => m.content)).toEqual(['PV', 'full reply'])
    expect(chat.draft.value).toBe('next question')
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(openSseStream).toHaveBeenCalledTimes(2)
    expect(vi.mocked(openSseStream).mock.calls[1]?.[1]).toMatchObject({ requestId: id, attempt: 2 })
  })

  it.each([
    [190000, 'unconfigured'],
    [190003, 'auth'],
    [190004, 'limited'],
    [190005, 'quota'],
    [190006, 'model'],
    [190002, 'timeout'],
    [190011, 'missing'],
  ] as const)('surfaces %i without raw upstream data or automatic replays', async (code, issue) => {
    const { chat } = scope()
    respond(
      'event: error\ndata: ' +
        JSON.stringify({ code, message: 'private upstream detail' }) +
        '\n\n',
    )
    chat.draft.value = 'test'
    await chat.send()
    expect(chat.status.value).toBe('error')
    expect(chat.messages.value.at(-1)).toMatchObject({ content: '', issue: 'companion.' + issue })
    expect(openSseStream).toHaveBeenCalledTimes(1)
  })

  it.each(['', 'event: done\ndata: stop\n\n', 'event: token\ndata: part\n\n'])(
    'does not treat an empty or incomplete stream as success',
    async (chunk) => {
      const { chat } = scope()
      respond(chunk)
      chat.draft.value = 'test'
      await chat.send()
      expect(chat.messages.value.at(-1)).toMatchObject({
        issue: 'companion.interrupted',
        content: chunk.includes('part') ? 'part' : '',
      })
    },
  )

  it('cancels on account disposal before a delayed creation can send a message', async () => {
    const { chat, owner } = scope()
    vi.mocked(createConversation).mockResolvedValueOnce(created)
    chat.draft.value = 'private'
    const pending = chat.send()
    owner.stop()
    await pending
    expect(openSseStream).not.toHaveBeenCalled()
    expect(scope().chat.messages.value).toHaveLength(0)
  })

  it('bounds the wait for the initial response and releases the send button', async () => {
    vi.useFakeTimers()
    vi.mocked(createConversation).mockResolvedValueOnce(created)
    vi.mocked(openSseStream).mockImplementationOnce(
      (_path, _body, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('Abort', 'AbortError')))
        }),
    )
    const { chat } = scope()
    chat.draft.value = 'test'
    const pending = chat.send()
    await vi.advanceTimersByTimeAsync(65_001)
    await pending
    expect(chat.messages.value.at(-1)?.issue).toBe('companion.timeout')
    expect(chat.busy.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([true, false])(
    'distinguishes a user stop from a stalled stream (stop=%s)',
    async (manual) => {
      vi.useFakeTimers()
      vi.mocked(createConversation).mockResolvedValueOnce(created)
      vi.mocked(openSseStream).mockImplementationOnce(async (_path, _body, signal) =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('event: token\ndata: text\n\n'))
            signal?.addEventListener('abort', () =>
              controller.error(new DOMException('Abort', 'AbortError')),
            )
          },
        }).getReader(),
      )
      const { chat } = scope()
      chat.draft.value = 'test'
      const pending = chat.send()
      await vi.advanceTimersByTimeAsync(10)
      expect(chat.status.value).toBe('speaking')
      if (manual) chat.stop()
      else await vi.advanceTimersByTimeAsync(65_000)
      await pending
      expect(chat.messages.value.at(-1)).toMatchObject({
        issue: manual ? 'companion.stopped' : 'companion.timeout',
        content: 'text',
        streaming: false,
      })
      expect(vi.getTimerCount()).toBe(0)
    },
  )
})
