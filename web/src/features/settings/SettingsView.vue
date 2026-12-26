<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AppButton, AppCard, AppInput, AppPageHeader } from '@/components'
import { useAppStore, type ThemeMode } from '@/stores/app'
import type { XiaotuanColor } from '@/api/modules/preferences'
import XiaotuanAvatar from '@/features/ai-tutor/XiaotuanAvatar.vue'
import { xiaotuanColors } from '@/features/ai-tutor/xiaotuan'
import { hoursOf } from '@/features/focus/clock'
import { SUPPORTED_LOCALES, type AppLocale } from '@/locales'
import { getSystemInfo, type SystemInfo } from '@/api/modules/system'
import { ApiError, toApiError } from '@/api/types'
import ExamProfileCard from './components/ExamProfileCard.vue'

const { t, d } = useI18n()
const appStore = useAppStore()

const themeModes: ThemeMode[] = ['light', 'dark', 'system']
const localeLabels: Record<AppLocale, string> = {
  'zh-CN': '中文',
  'en-US': 'EN',
}

const info = ref<SystemInfo | null>(null)
const loading = ref(true)
const errorKey = ref<string | null>(null)

async function loadSystemInfo() {
  loading.value = true
  errorKey.value = null
  try {
    info.value = await getSystemInfo()
  } catch (error) {
    info.value = null
    errorKey.value = error instanceof ApiError ? error.messageKey : 'error.unknown'
  } finally {
    loading.value = false
  }
}

onMounted(loadSystemInfo)

// --- Appearance / language — instant local apply, persisted in the background ---

const preferenceErrorKey = ref<string | null>(null)
const colorError = ref(false)

async function selectColor(color: XiaotuanColor) {
  if (appStore.savingColor || color === appStore.xiaotuanColor) return
  colorError.value = false
  try {
    await appStore.updatePreferences({ xiaotuanColor: color })
  } catch {
    colorError.value = true
  }
}

async function selectThemeMode(mode: ThemeMode) {
  preferenceErrorKey.value = null
  try {
    await appStore.updatePreferences({ theme: mode })
  } catch (caught) {
    preferenceErrorKey.value = toApiError(caught).messageKey
  }
}

async function selectLocale(locale: AppLocale) {
  preferenceErrorKey.value = null
  try {
    await appStore.updatePreferences({ locale })
  } catch (caught) {
    preferenceErrorKey.value = toApiError(caught).messageKey
  }
}

// --- Daily study time --------------------------------------------------------
//
// A 考研 study day is counted in hours, and it is what the plan divides among
// the four papers, so it is edited in hours (half-hour steps) and stored in
// minutes like every other duration.

const MIN_GOAL_HOURS = 0.5
const MAX_GOAL_HOURS = 16

const goalDraft = ref(hoursOf(appStore.dailyGoalMinutes))
const savingGoal = ref(false)
const goalErrorKey = ref<string | null>(null)

watch(
  () => appStore.dailyGoalMinutes,
  (minutes) => {
    goalDraft.value = hoursOf(minutes)
  },
)

async function saveGoal() {
  const hours = Number(goalDraft.value)
  if (!Number.isFinite(hours) || hours < MIN_GOAL_HOURS || hours > MAX_GOAL_HOURS) {
    goalErrorKey.value = 'settings.dailyGoal.invalid'
    return
  }
  goalErrorKey.value = null
  const minutes = Math.round(hours * 60)
  if (minutes === appStore.dailyGoalMinutes) {
    return
  }
  savingGoal.value = true
  try {
    await appStore.updatePreferences({ dailyGoalMinutes: minutes })
  } catch (caught) {
    goalErrorKey.value = toApiError(caught).messageKey
    goalDraft.value = hoursOf(appStore.dailyGoalMinutes)
  } finally {
    savingGoal.value = false
  }
}
</script>

<template>
  <div class="page">
    <AppPageHeader :title="t('settings.title')" />

    <section class="section">
      <h2 class="section-title">{{ t('settings.exam.title') }}</h2>
      <ExamProfileCard />
    </section>

    <section class="section">
      <h2 class="section-title">{{ t('settings.appearance.title') }}</h2>
      <AppCard variant="flat" class="control-card">
        <p class="control-desc">{{ t('settings.appearance.desc') }}</p>
        <div class="chip-group" role="radiogroup" :aria-label="t('common.theme.label')">
          <button
            v-for="mode in themeModes"
            :key="mode"
            type="button"
            class="chip"
            :class="{ active: appStore.themeMode === mode }"
            @click="selectThemeMode(mode)"
          >
            {{ t(`common.theme.${mode}`) }}
          </button>
        </div>
      </AppCard>
    </section>

    <section class="section">
      <h2 id="xiaotuan-title" class="section-title">{{ t('settings.xiaotuan.title') }}</h2>
      <AppCard variant="flat">
        <div class="palette" role="radiogroup" aria-labelledby="xiaotuan-title" :aria-busy="appStore.savingColor">
          <label v-for="color in xiaotuanColors" :key="color" class="color-choice">
            <input
              type="radio"
              name="xiaotuan-color"
              :value="color"
              :checked="appStore.xiaotuanColor === color"
              :disabled="appStore.savingColor && appStore.xiaotuanColor !== color"
              @change="selectColor(color)"
            />
            <XiaotuanAvatar :size="56" :color="color" />
            <span>{{ t(`settings.xiaotuan.${color}`) }}</span>
          </label>
        </div>
        <label class="show-companion">
          <input
            type="checkbox"
            :checked="appStore.showCompanion"
            @change="appStore.setCompanionVisible(!appStore.showCompanion)"
          />
          {{ t('companion.show') }}
        </label>
      </AppCard>
      <p v-if="colorError" class="color-error" role="alert">{{ t('settings.xiaotuan.error') }}</p>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t('settings.language.title') }}</h2>
      <AppCard variant="flat" class="control-card">
        <p class="control-desc">{{ t('settings.language.desc') }}</p>
        <div class="chip-group" role="radiogroup" :aria-label="t('common.language')">
          <button
            v-for="loc in SUPPORTED_LOCALES"
            :key="loc"
            type="button"
            class="chip"
            :class="{ active: appStore.locale === loc }"
            @click="selectLocale(loc)"
          >
            {{ localeLabels[loc] }}
          </button>
        </div>
      </AppCard>
    </section>

    <p v-if="preferenceErrorKey" class="preference-error" role="alert">
      {{ t(preferenceErrorKey) }}
    </p>

    <section class="section">
      <h2 class="section-title">{{ t('settings.dailyGoal.title') }}</h2>
      <AppCard variant="flat" class="control-card">
        <p class="control-desc">{{ t('settings.dailyGoal.desc') }}</p>
        <form class="goal-form" @submit.prevent="saveGoal">
          <AppInput v-model="goalDraft" type="number" size="sm" class="goal-input" />
          <span class="goal-unit">{{ t('settings.dailyGoal.unit') }}</span>
          <AppButton type="submit" size="sm" variant="soft" :loading="savingGoal">
            {{ t('common.save') }}
          </AppButton>
        </form>
      </AppCard>
      <p v-if="goalErrorKey" class="preference-error" role="alert">{{ t(goalErrorKey) }}</p>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t('settings.system.title') }}</h2>
      <AppCard variant="flat">
        <div v-if="loading" class="status">
          <span class="status-dot pending"></span>
          <span>{{ t('common.loading') }}…</span>
        </div>
        <div v-else-if="info" class="status-block">
          <div class="status">
            <span class="status-dot ok"></span>
            <span>{{ t('settings.system.connected') }}</span>
          </div>
          <dl class="status-details">
            <div class="status-row">
              <dt>{{ t('settings.system.profile') }}</dt>
              <dd>{{ info.activeProfiles.join(', ') }}</dd>
            </div>
            <div class="status-row">
              <dt>{{ t('settings.system.serverTime') }}</dt>
              <dd>{{ d(new Date(info.serverTime), 'long') }}</dd>
            </div>
          </dl>
        </div>
        <div v-else class="status-block">
          <div class="status">
            <span class="status-dot error"></span>
            <span>{{ t('settings.system.disconnected') }}</span>
          </div>
          <p class="status-error-detail">{{ errorKey ? t(errorKey) : '' }}</p>
          <AppButton size="sm" variant="soft" @click="loadSystemInfo">
            {{ t('common.retry') }}
          </AppButton>
        </div>
      </AppCard>
    </section>

    <section class="section">
      <h2 class="section-title">{{ t('settings.about.title') }}</h2>
      <AppCard variant="flat">
        <div class="about-row">
          <span>{{ t('app.name') }}</span>
          <span class="about-version">{{ t('settings.about.version') }} 0.5.0</span>
        </div>
      </AppCard>
    </section>
  </div>
</template>

<style scoped>
.page {
  max-width: 640px;
  margin: 0 auto;
  padding: var(--space-8);
}

.section {
  margin-bottom: var(--space-6);
}

.section-title {
  margin: 0 0 var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-text-tertiary);
}

.control-card :deep(.card-body) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.control-desc {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.show-companion {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 44px;
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  cursor: pointer;
  accent-color: var(--color-primary);
}

.palette {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.color-choice {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-3) var(--space-1);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  text-align: center;
  cursor: pointer;
}

.color-choice input {
  position: absolute;
  top: var(--space-2);
  right: var(--space-2);
  margin: 0;
  accent-color: var(--color-primary);
  cursor: inherit;
}

.color-choice:has(:checked) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-text);
  font-weight: 600;
}

.color-choice:has(:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.color-choice:has(:disabled) {
  cursor: wait;
}

.color-error {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  color: var(--color-danger);
}

@media (max-width: 480px) {
  .color-choice {
    font-size: var(--text-xs);
    padding-top: var(--space-5);
  }
}

.chip-group {
  display: flex;
  gap: 2px;
  padding: 2px;
  flex-shrink: 0;
  border-radius: var(--radius-md);
  background-color: var(--color-surface-hover);
}

.chip {
  padding: var(--space-1) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  font-family: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-text-tertiary);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.chip.active {
  background-color: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sm);
}

.preference-error {
  margin: calc(-1 * var(--space-3)) 0 var(--space-6);
  font-size: var(--text-sm);
  color: var(--color-danger);
}

.goal-form {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}

.goal-input {
  width: 80px;
}

.goal-input :deep(input) {
  text-align: right;
}

.goal-unit {
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
}

.status {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-base);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--radius-full);
  flex-shrink: 0;
}

.status-dot.ok {
  background-color: var(--color-success);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-success) 20%, transparent);
}

.status-dot.error {
  background-color: var(--color-danger);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-danger) 20%, transparent);
}

.status-dot.pending {
  background-color: var(--color-text-tertiary);
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}

.status-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: flex-start;
}

.status-details {
  margin: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.status-row {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-sm);
}

.status-row dt {
  color: var(--color-text-tertiary);
}

.status-row dd {
  margin: 0;
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
}

.status-error-detail {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.about-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--text-sm);
}

.about-version {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
}

@media (max-width: 640px) {
  .page {
    padding: var(--space-5);
  }
}
</style>
