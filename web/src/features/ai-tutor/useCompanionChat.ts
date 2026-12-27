import { computed, onScopeDispose, ref } from 'vue'
import { createConversation } from '@/api/modules/ai'
import { chatIssue, ServerSseChatProvider, type ChatProvider } from './provider'
import type { ChatMessage } from './types'
import { beginTurn, canRetry } from './chatTurn'

/** One in-memory thread per mounted, account-keyed window. The server owns
 * history. Changing pages or minimising never copies text from the page. */
export function useCompanionChat() {
  const messages = ref<ChatMessage[]>([])
  const conversationId = ref('')
  const draft = ref('')
  const busy = ref(false)
  const latest = computed(() => messages.value.at(-1))
  const status = computed(() => {
    if (busy.value) return latest.value?.content ? 'speaking' : 'thinking'
    if (latest.value?.issue === 'companion.stopped') return 'stopped'
    if (latest.value?.issue) return 'error'
    return latest.value ? 'complete' : 'idle'
  })

  let provider: ChatProvider | null = null
  let attempt = 0
  function stop() {
    if (!busy.value) return
    attempt++
    provider?.cancel?.()
    provider = null
    if (latest.value) {
      latest.value.streaming = false
      latest.value.issue = 'companion.stopped'
    }
    busy.value = false
  }
  onScopeDispose(stop)

  function reset() {
    if (busy.value) return
    messages.value = []
    conversationId.value = ''
  }

  async function submit(retry: boolean) {
    if (retry && !canRetry(messages.value)) return
    const content = retry ? messages.value.at(-2)!.content : draft.value.trim()
    if (!content || busy.value) return
    const turn = ++attempt
    busy.value = true
    if (!retry) draft.value = ''
    const { reply, append } = beginTurn(messages.value, content, undefined, retry)
    try {
      if (!conversationId.value) {
        const created = await createConversation()
        if (turn !== attempt) return
        conversationId.value = created.id
      }
      provider = new ServerSseChatProvider(conversationId.value)
      for await (const token of provider.streamReply(messages.value)) {
        if (turn !== attempt) return
        append(token)
      }
    } catch (error) {
      if (turn === attempt) reply.issue = chatIssue(error)
    } finally {
      if (turn === attempt) {
        reply.streaming = false
        busy.value = false
        provider = null
      }
    }
  }

  return { messages, conversationId, draft, busy, status, send: () => submit(false),
    retry: () => submit(true), stop, reset }
}
