<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import StudyGlass from '@/components/experience/StudyGlass.vue'
import { useAppStore } from '@/stores/app'
import { useFocusStore } from '@/stores/focus'
import type { XiaotuanColor } from '@/api/modules/preferences'
import XiaotuanAvatar from './XiaotuanAvatar.vue'
import { xiaotuanColors } from './xiaotuan'
import { useCompanionChat } from './useCompanionChat'
import { useCompanionPosition } from './useCompanionPosition'
import ChatServiceStatus from './ChatServiceStatus.vue'
import ChatReplyIssue from './ChatReplyIssue.vue'
import { canRetry } from './chatTurn'

const RichText = defineAsyncComponent(() => import('@/components/RichText.vue'))
const { t } = useI18n()
const app = useAppStore()
const focus = useFocusStore()
const route = useRoute()
const root = ref<HTMLElement | null>(null)
const launcher = ref<HTMLButtonElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)
const log = ref<HTMLElement | null>(null)
const expanded = ref(false)
const colorError = ref(false)
const position = useCompanionPosition()
const { draft, conversationId, messages, busy, status, send, retry, reset, stop } = useCompanionChat()
const state = computed(() => (status.value === 'idle' && focus.running ? 'focused' : status.value))
const badges = {
  idle: 'sparkles',
  focused: 'timer',
  thinking: 'hourglass',
  speaking: 'message-square',
  error: 'alert-circle',
  complete: 'check',
  stopped: 'stop',
} as const
const suggestions = computed(() =>
  ['today', 'plan', 'calendar', 'analytics'].includes(String(route.name))
    ? ['plan', 'quiz']
    : ['explain', 'quiz'],
)

function onOutside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) expanded.value = false
}
watch(expanded, (open, _, cleanup) => {
  if (!open) return
  // Mobile keyboards can shrink only the visual viewport, leaving fixed
  // controls beneath the keyboard. Observe it only while the chat is open.
  const viewport = window.visualViewport
  const el = root.value
  function fitWindow() {
    if (!viewport || !el) return
    const keyboard = window.innerHeight - viewport.height - viewport.offsetTop
    if (keyboard > 90 && viewport.scale === 1) {
      el.style.setProperty('--chat-floor', keyboard + 6 + 'px')
      el.style.setProperty('--chat-cap', viewport.offsetTop + 6 + 'px')
    } else {
      el.style.removeProperty('--chat-floor')
      el.style.removeProperty('--chat-cap')
    }
  }
  fitWindow()
  viewport?.addEventListener('resize', fitWindow)
  viewport?.addEventListener('scroll', fitWindow)
  document.addEventListener('pointerdown', onOutside, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', onOutside, true)
    viewport?.removeEventListener('resize', fitWindow)
    viewport?.removeEventListener('scroll', fitWindow)
    el?.style.removeProperty('--chat-floor')
    el?.style.removeProperty('--chat-cap')
  })
})
watch(
  () => route.fullPath,
  () => {
    expanded.value = false
  },
)

function scrollToEnd() {
  if (log.value) log.value.scrollTop = log.value.scrollHeight
}
watch(() => messages.value.at(-1)?.content, scrollToEnd, { flush: 'post' })
watch(busy, scrollToEnd, { flush: 'post' })

async function open(event: MouseEvent) {
  if (!position.isClick(event)) return
  expanded.value = true
  await nextTick()
  scrollToEnd()
  input.value?.focus({ preventScroll: true })
}
async function close() {
  expanded.value = false
  await nextTick()
  launcher.value?.focus({ preventScroll: true })
}
function edit(text: string) {
  draft.value = text
  input.value?.focus()
}
async function selectColor(color: XiaotuanColor) {
  if (app.savingColor || app.xiaotuanColor === color) return
  colorError.value = false
  try {
    await app.updatePreferences({ xiaotuanColor: color })
  } catch {
    colorError.value = true
  }
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void send()
  }
}

function onWindowKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.isComposing) void close()
}
</script>

<template>
  <div
    ref="root"
    class="companion"
    :class="{ expanded, left: position.left.value }"
    :style="position.style.value"
    :data-state="state"
    :data-color="app.xiaotuanColor"
  >
    <StudyGlass kind="companion">
      <button
        v-if="!expanded"
        ref="launcher"
        type="button"
        class="launcher"
        aria-haspopup="dialog"
        :title="t('companion.open')"
        :aria-label="t('companion.open') + ' · ' + t(`companion.${state}`)"
        @pointerdown="position.start"
        @pointermove="position.move"
        @pointerup="position.end"
        @pointercancel="position.end"
        @lostpointercapture="position.end"
        @keydown="position.reposition"
        @click="open"
      >
        <XiaotuanAvatar :size="52" :streaming="busy" :has-text="state === 'speaking'" />
        <span class="badge"><AppIcon :name="badges[state]" :size="12" :stroke-width="2.4" /></span>
      </button>

      <section
        v-else
        role="dialog"
        :aria-label="t('aiTutor.title')"
        class="window"
        @keydown.stop="onWindowKey"
      >
        <header>
          <XiaotuanAvatar
            v-if="messages.length"
            :size="40"
            :streaming="busy"
            :has-text="state === 'speaking'"
          />
          <span v-else class="status-icon"><AppIcon :name="badges[state]" :size="20" /></span>
          <div class="identity">
            <strong>{{ t('aiTutor.title') }}</strong>
            <span role="status">{{ t(`companion.${state}`) }}</span>
          </div>
          <button
            v-if="messages.length && !busy"
            type="button"
            class="companion-icon"
            :aria-label="t('aiTutor.newChat')"
            :title="t('aiTutor.newChat')"
            @click="reset"
          >
            <AppIcon name="plus" />
          </button>
          <RouterLink
            v-if="!busy && !draft"
            class="companion-icon"
            :to="{ name: 'ai-tutor', params: { conversationId: conversationId || '' } }"
            :aria-label="t('companion.full')"
            :title="t('companion.full')"
          >
            <AppIcon name="expand" :size="16" />
          </RouterLink>
          <button
            type="button"
            class="companion-icon"
            :aria-label="t('companion.minimize')"
            :title="t('companion.minimize')"
            @click="close"
          >
            <AppIcon name="minus" />
          </button>
        </header>

        <ChatServiceStatus :busy="busy" />
        <div v-if="!messages.length" class="welcome">
          <div class="portrait">
            <XiaotuanAvatar :size="104" />
          </div>
          <strong>{{ t('companion.greeting') }}</strong>
          <div class="suggestions">
            <button
              v-for="key in suggestions"
              :key="key"
              type="button"
              @click="edit(t(`aiTutor.suggestions.${key}`))"
            >
              <AppIcon
                :name="key === 'plan' ? 'calendar' : key === 'quiz' ? 'pencil-line' : 'lightbulb'"
                :size="15"
              />
              {{ t(`companion.${key}`) }}
            </button>
          </div>
        </div>
        <div v-else ref="log" class="messages" role="log" :aria-busy="busy">
          <div v-for="(message, i) in messages" :key="message.id" :class="message.role">
            <template v-if="message.role === 'user'">{{ message.content }}</template>
            <template v-else>
              <RichText v-if="message.content" :source="message.content" />
              <span v-if="message.streaming && !message.content">{{ t('aiTutor.streaming') }}</span>
              <ChatReplyIssue
                v-if="message.issue"
                :message="message"
                :retryable="!busy && i === messages.length - 1 && canRetry(messages)"
                :editable="!busy && !draft && i === messages.length - 1"
                @retry="retry"
                @edit="edit(messages[i - 1]?.content ?? '')"
              />
            </template>
          </div>
        </div>

        <p v-if="colorError" class="issue" role="alert">{{ t('settings.xiaotuan.error') }}</p>
        <form @submit.prevent="send">
          <textarea
            ref="input"
            v-model="draft"
            rows="2"
            maxlength="8000"
            :placeholder="t('aiTutor.input.placeholder')"
            :aria-label="t('aiTutor.input.placeholder')"
            @keydown="onKeydown"
          ></textarea>
          <button
            v-if="busy"
            class="send"
            type="button"
            :aria-label="t('aiTutor.stop')"
            @click.prevent="stop"
          >
            <AppIcon name="stop" :size="16" />
          </button>
          <button
            v-else
            class="send"
            type="submit"
            :aria-label="t('aiTutor.input.send')"
            :disabled="!draft.trim()"
          >
            <AppIcon name="send" :size="17" />
          </button>
        </form>
        <footer>
          <div
            class="colors"
            role="group"
            :aria-label="t('settings.xiaotuan.title')"
            :aria-busy="app.savingColor"
          >
            <button
              v-for="color in xiaotuanColors"
              :key="color"
              :data-color="color"
              type="button"
              :aria-pressed="app.xiaotuanColor === color"
              :disabled="app.savingColor"
              :aria-label="t(`settings.xiaotuan.${color}`)"
              :title="t(`settings.xiaotuan.${color}`)"
              @click="selectColor(color)"
            >
              <span></span>
            </button>
          </div>
          <span class="color-label">{{ t(`settings.xiaotuan.${app.xiaotuanColor}`) }}</span>
          <RouterLink
            class="companion-icon"
            :to="{ name: 'settings' }"
            :aria-label="t('nav.settings')"
            :title="t('nav.settings')"
          >
            <AppIcon name="settings" :size="16" />
          </RouterLink>
        </footer>
      </section>
    </StudyGlass>
  </div>
</template>

<style scoped>
.companion {
  --floor: max(var(--space-5), env(safe-area-inset-bottom, 0px));
  --edge: var(--space-5);
  --cap: max(var(--space-3), env(safe-area-inset-top, 0px));
  position: fixed;
  right: var(--edge);
  bottom: clamp(var(--floor), var(--companion-y), 100dvh - 64px - var(--cap));
  width: 64px;
  height: 64px;
  z-index: 45;
  font-size: var(--text-sm);
}
.companion.left {
  left: var(--edge);
  right: auto;
}
.companion.expanded {
  width: min(368px, 100% - 2 * var(--edge));
  height: min(464px, 100dvh - var(--chat-floor, var(--floor)) - var(--chat-cap, var(--cap)));
  bottom: var(--chat-floor, var(--floor));
}
[data-color='pink'] {
  --hue: var(--companion-pink);
}
[data-color='lemon'] {
  --hue: var(--companion-lemon);
}
[data-color='iris'] {
  --hue: var(--companion-iris);
}

button {
  font: inherit;
  cursor: pointer;
  background: transparent;
  color: inherit;
  padding: 0;
  border: 0;
}
.launcher {
  display: grid;
  place-items: center;
  touch-action: none;
  user-select: none;
  background: radial-gradient(
    circle at 50% 70%,
    color-mix(in oklch, var(--hue) 55%, transparent),
    transparent 73%
  );
  width: 100%;
  height: 100%;
  border-radius: var(--radius-full);
}
.launcher:active {
  cursor: grabbing;
}
.badge {
  position: absolute;
  bottom: 4px;
  right: 5px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-full);
  width: 20px;
  height: 20px;
  color: var(--landing-paper);
  background: var(--landing-accent-ink);
  border: 2px solid var(--color-surface);
}
[data-state='error'] .badge {
  background: var(--color-danger);
}
[data-state='complete'] .badge {
  background: var(--color-success);
}

.window {
  height: 100%;
  container-type: size;
  overflow: auto;
  display: flex;
  flex-direction: column;
  padding: 12px 16px 6px;
  background: radial-gradient(
    ellipse 98% 50% at 10% 0%,
    color-mix(in oklch, var(--hue) 23%, transparent),
    transparent
  );
}
header,
footer,
.colors,
.suggestions,
.suggestions button,
form {
  display: flex;
  align-items: center;
}
header {
  gap: 4px;
}
.status-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-full);
  background: color-mix(in oklch, var(--hue) 30%, transparent);
  color: var(--color-text);
}
.identity {
  flex: 1;
  display: grid;
  margin-left: 5px;
}
.identity strong {
  font-size: var(--text-base);
}
.identity span {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
.welcome,
.messages {
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: var(--space-3) 0;
}
.welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: safe center;
  gap: 12px;
}
.welcome strong {
  font-size: var(--text-lg);
  letter-spacing: var(--tracking-tight);
}
.portrait {
  display: grid;
  place-items: center;
  width: 100%;
  background: radial-gradient(
    ellipse 42% 60%,
    color-mix(in oklch, var(--hue) 32%, transparent),
    transparent
  );
}
.suggestions {
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}
.suggestions button {
  gap: 5px;
  color: var(--color-text-secondary);
  background: color-mix(in oklch, var(--color-surface) 72%, transparent);
  border: 1px solid var(--color-border);
  padding: 8px 12px;
  border-radius: var(--radius-full);
  font-size: var(--text-xs);
}
.suggestions button:hover {
  color: var(--color-text);
  border-color: var(--color-primary);
}
.messages {
  overflow-wrap: anywhere;
  line-height: 1.65;
}
.user {
  width: fit-content;
  max-width: 90%;
  margin-left: auto;
  background: var(--color-primary-soft);
  white-space: pre-wrap;
  padding: 8px 12px;
  border-radius: 16px 16px 4px 16px;
}
.assistant {
  margin: 10px 0 16px;
}
.issue {
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}
form {
  align-items: flex-end;
  padding: 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 18px;
  gap: 4px;
}
form:focus-within {
  border-color: var(--color-primary);
}
textarea {
  resize: none;
  min-width: 0;
  flex: 1;
  font: inherit;
  line-height: 1.5;
  background: transparent;
  border: 0;
  padding: 3px 6px;
  color: inherit;
}
form textarea:focus-visible {
  outline: none;
}
.send {
  width: 38px;
  height: 38px;
  border-radius: var(--radius-full);
  background: var(--landing-accent-ink);
  color: var(--landing-paper);
  display: grid;
  place-items: center;
}
.send:disabled {
  opacity: 0.48;
  cursor: default;
}
footer {
  justify-content: space-between;
}
.color-label {
  margin: 0 auto 0 6px;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
.colors button {
  width: 32px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-full);
}
.colors span {
  width: 17px;
  height: 17px;
  border-radius: var(--radius-full);
  background: var(--hue);
  box-shadow: inset 0 0 0 1px var(--landing-line-strong);
}
.colors [aria-pressed='true'] span {
  outline: 2px solid var(--color-text-secondary);
  outline-offset: 2px;
}
@media (max-width: 768px) {
  .companion {
    --edge: 12px;
    --floor: calc(var(--app-dock-space) + 12px);
    --cap: calc(var(--header-height) + 6px);
  }
  .companion.on-welcome {
    --floor: 12px;
    --cap: 12px;
  }
  .companion.expanded {
    --cap: max(8px, env(safe-area-inset-top, 0px));
  }
  textarea {
    font-size: 16px;
  }
}
@media (pointer: coarse) {
  .colors button,
  .send {
    width: 44px;
    height: 44px;
  }
  .suggestions button,
  .issue button {
    min-height: 44px;
  }
}
@media (max-height: 520px) {
  .companion.expanded {
    --floor: 6px;
    --cap: 6px;
  }
  .portrait {
    display: none;
  }
}
@container (max-height: 360px) {
  .portrait {
    display: none;
  }
}
</style>
