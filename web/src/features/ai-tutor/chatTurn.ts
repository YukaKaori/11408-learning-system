import { reactive } from 'vue'
import type { AiMessageDto } from '@/api/modules/ai'
import { chatIssue } from './provider'
import type { ChatMessage } from './types'

function newRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // A phone opening the development server over LAN HTTP has getRandomValues only.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function restoreMessage(message: AiMessageDto, scope: string): ChatMessage {
  return {
    ...message,
    role: message.role === 'assistant' ? 'assistant' : 'user',
    requestId: message.requestId ?? undefined,
    attempt: message.attempt ?? undefined,
    scope,
    issue: message.issueCode
      ? chatIssue({ code: message.issueCode })
      : message.truncated ? 'companion.interrupted' : undefined,
  }
}

export function canRetry(messages: ChatMessage[]) {
  const question = messages.at(-2)
  const reply = messages.at(-1)
  return !!(question?.requestId && question.role === 'user' && reply?.role === 'assistant' &&
    reply.requestId === question.requestId && reply.issue && !reply.streaming &&
    !['companion.missing', 'companion.conflict', 'companion.exam', 'companion.session'].includes(reply.issue))
}

// Both entry points use one pair per turn. Editing creates a new question. A retry
// keeps the scope, question and partial text until the first replacement token.
export function beginTurn(messages: ChatMessage[], content: string, scope?: string, retry = false) {
  const now = Date.now()
  let reply: ChatMessage
  if (retry) {
    if (!canRetry(messages)) throw new Error('No failed chat turn')
    reply = messages.at(-1)!
    reply.attempt = (reply.attempt ?? 1) + 1
    reply.issue = undefined
    reply.streaming = true
  } else {
    const requestId = newRequestId()
    messages.push({ id: requestId, requestId, role: 'user', content, createdAt: now })
    reply = reactive<ChatMessage>({
      id: requestId + '-reply', requestId, attempt: 1, scope,
      role: 'assistant', content: '', createdAt: now, streaming: true,
    })
    messages.push(reply)
  }
  let replacing = retry
  return {
    reply,
    append(chunk: string) {
      reply.content = replacing ? chunk : reply.content + chunk
      replacing = false
    },
  }
}
