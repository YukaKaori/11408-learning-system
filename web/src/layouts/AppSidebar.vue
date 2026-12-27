<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AppIcon, AppTooltip } from '@/components'
import type { IconName } from '@/components'
import { useNavIndicator } from '@/composables/useNavIndicator'
import { useAppStore, type ThemeMode } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useFocusStore } from '@/stores/focus'
import { SUPPORTED_LOCALES, type AppLocale } from '@/locales'

const props = defineProps<{ rail?: boolean; pendingPath?: string }>()
defineEmits<{ navigate: [] }>()

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const appStore = useAppStore()
const authStore = useAuthStore()
const focusStore = useFocusStore()

// The rail and indicator scroll together inside the pane. A route change
// travels to the new link, a resize places it directly. The drawer stays static.
const sidebar = ref<HTMLElement | null>(null)
if (props.rail) {
  const activeLink = shallowRef<HTMLElement | null>(null)
  function selectLink() {
    if (props.pendingPath && sidebar.value) {
      const href = router.resolve(props.pendingPath).href
      const link = Array.from(sidebar.value.querySelectorAll<HTMLAnchorElement>('a.nav-item'))
        .find((item) => item.getAttribute('href') === href)
      if (link) {
        activeLink.value = link
        return
      }
    }
    activeLink.value = sidebar.value?.querySelector<HTMLElement>(
      '.nav-item.in-section, .nav-item.router-link-active',
    ) ?? null
  }
  onMounted(selectLink)
  watch([() => props.pendingPath, () => route.path, () => appStore.sidebarCollapsed], selectLink, { flush: 'post' })
  useNavIndicator(sidebar, {
    vertical: true,
    target: () => activeLink.value,
    layoutKey: () => [appStore.sidebarCollapsed, appStore.locale],
  })
}

/*
 * The study timer's controls are feature code (dialogs, the syllabus picker):
 * they load after the shell, as their own chunk, and never ride in it —
 * `richTextBundle.spec.ts` holds the shell to static imports of no feature.
 */
const FocusIndicator = defineAsyncComponent(() => import('@/features/focus/FocusIndicator.vue'))

async function handleLogout() {
  await authStore.logout()
  focusStore.reset()
  await router.replace({ name: 'login' })
}

const themeModes: ThemeMode[] = ['light', 'dark', 'system']

const localeLabels: Record<AppLocale, string> = {
  'zh-CN': '中文',
  'en-US': 'EN',
}

interface NavEntry {
  to: string
  icon: IconName
  labelKey: string
  /** Further routes that belong to this section (the calendar is part of the plan). */
  also?: string[]
}

/**
 * The loop, in order: the day (今日), the map (考纲), practice at the 考点
 * level and at the paper level (练习, 模考), repair (错题本), memory (记忆卡片),
 * what the candidate writes (笔记), the tutor, then the long view — where the
 * time goes (规划, with the calendar) and what the evidence says (学习分析).
 */
const navEntries: NavEntry[] = [
  { to: '/today', icon: 'home', labelKey: 'nav.today' },
  { to: '/syllabus', icon: 'network', labelKey: 'nav.syllabus' },
  { to: '/practice', icon: 'pencil-line', labelKey: 'nav.practice' },
  { to: '/sittings', icon: 'clipboard-check', labelKey: 'nav.sittings' },
  { to: '/mistakes', icon: 'book-x', labelKey: 'nav.mistakes' },
  { to: '/flashcards', icon: 'layers', labelKey: 'nav.flashcards' },
  { to: '/notes', icon: 'notebook-pen', labelKey: 'nav.notes' },
  { to: '/ai-tutor', icon: 'sparkles', labelKey: 'nav.aiTutor' },
  { to: '/plan', icon: 'route', labelKey: 'nav.plan', also: ['/calendar'] },
  { to: '/analytics', icon: 'bar-chart', labelKey: 'nav.analytics' },
]

/**
 * A detail route belongs to its section: `/syllabus/:code` and
 * `/practice/:id` are sibling routes of their lists, so RouterLink's own
 * active class would leave the section unmarked there.
 */
function inSection(entry: NavEntry): boolean {
  return [entry.to, ...(entry.also ?? [])].some(
    (to) => route.path === to || route.path.startsWith(`${to}/`),
  )
}

const footerEntries: NavEntry[] = [
  { to: '/settings', icon: 'settings', labelKey: 'nav.settings' },
  { to: '/profile', icon: 'user', labelKey: 'nav.profile' },
]
</script>

<template>
  <div ref="sidebar" class="app-sidebar" :class="{ collapsed: appStore.sidebarCollapsed, 'is-rail': rail }">
    <span v-if="rail" class="rail-indicator" aria-hidden="true"></span>
    <div class="brand">
      <svg class="brand-mark" viewBox="0 0 44 44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8">
        <path d="M-1 30Q22 12 45 30" />
        <path d="M-1 35Q22 17 45 35" opacity=".5" />
        <circle cx="15" cy="15" r="3" fill="currentColor" stroke="none" />
      </svg>
      <span v-if="!appStore.sidebarCollapsed" class="brand-name">{{ t('app.name') }}</span>
    </div>

    <nav class="nav">
      <template v-for="entry in navEntries" :key="entry.to">
        <AppTooltip
          v-if="appStore.sidebarCollapsed"
          :content="t(entry.labelKey)"
          placement="right"
        >
          <RouterLink
            :to="entry.to"
            :aria-label="t(entry.labelKey)"
            class="nav-item"
            :class="{ 'in-section': inSection(entry) }"
            @click="$emit('navigate')"
          >
            <AppIcon :name="entry.icon" />
          </RouterLink>
        </AppTooltip>
        <RouterLink
          v-else
          :to="entry.to"
          class="nav-item"
          :class="{ 'in-section': inSection(entry) }"
          @click="$emit('navigate')"
        >
          <AppIcon :name="entry.icon" />
          <span class="nav-label">{{ t(entry.labelKey) }}</span>
        </RouterLink>
      </template>
    </nav>

    <FocusIndicator :variant="appStore.sidebarCollapsed ? 'collapsed' : 'rail'" />

    <div class="nav nav-footer">
      <template v-for="entry in footerEntries" :key="entry.to">
        <AppTooltip
          v-if="appStore.sidebarCollapsed"
          :content="t(entry.labelKey)"
          placement="right"
        >
          <RouterLink :to="entry.to" :aria-label="t(entry.labelKey)" class="nav-item" @click="$emit('navigate')">
            <AppIcon :name="entry.icon" />
          </RouterLink>
        </AppTooltip>
        <RouterLink v-else :to="entry.to" class="nav-item" @click="$emit('navigate')">
          <AppIcon :name="entry.icon" />
          <span class="nav-label">{{ t(entry.labelKey) }}</span>
        </RouterLink>
      </template>
    </div>

    <div class="sidebar-footer">
      <div v-if="authStore.user && !appStore.sidebarCollapsed" class="user-row">
        <span class="user-name">{{ authStore.user.nickname || authStore.user.username }}</span>
        <button class="logout-button" type="button" @click="handleLogout">
          {{ t('auth.logout') }}
        </button>
      </div>
      <AppTooltip
        v-else-if="authStore.user"
        :content="t('auth.logout')"
        placement="right"
      >
        <button class="logout-button-collapsed" type="button" @click="handleLogout">
          <AppIcon name="log-out" size="sm" />
        </button>
      </AppTooltip>

      <template v-if="!appStore.sidebarCollapsed">
        <div class="control-group" role="radiogroup" :aria-label="t('common.theme.label')">
          <button
            v-for="mode in themeModes"
            :key="mode"
            class="control-chip"
            :class="{ active: appStore.themeMode === mode }"
            type="button"
            @click="appStore.updatePreferences({ theme: mode }).catch(() => {})"
          >
            {{ t(`common.theme.${mode}`) }}
          </button>
        </div>
        <div class="control-group" role="radiogroup" :aria-label="t('common.language')">
          <button
            v-for="loc in SUPPORTED_LOCALES"
            :key="loc"
            class="control-chip"
            :class="{ active: appStore.locale === loc }"
            type="button"
            @click="appStore.updatePreferences({ locale: loc }).catch(() => {})"
          >
            {{ localeLabels[loc] }}
          </button>
        </div>
      </template>

      <button
        type="button"
        class="collapse-toggle"
        :aria-label="t(appStore.sidebarCollapsed ? 'nav.expand' : 'nav.collapse')"
        @click="appStore.toggleSidebar()"
      >
        <AppIcon :name="appStore.sidebarCollapsed ? 'panel-left-open' : 'panel-left-close'" size="sm" />
        <span v-if="!appStore.sidebarCollapsed">{{ t('nav.collapse') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.app-sidebar {
  --sidebar-inset: var(--space-3);
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
  padding: var(--space-5) var(--sidebar-inset);
  transition: padding var(--duration-base) var(--ease-out);
}

.app-sidebar.collapsed {
  --sidebar-inset: var(--space-2);
  align-items: center;
}

.app-sidebar.is-rail {
  position: relative;
  isolation: isolate;
  min-height: 100%;
  height: auto;
  overflow: visible;
}

/* On short screens the scrollport can be narrower than the pane.
   Center all rows in the pane, including when the scrollbar is overlaid. */
@supports (width: 1cqi) {
  .app-sidebar.is-rail {
    --half-scrollbar: max(0px, (100cqi - 100%) / 2);
    padding-inline-start: calc(var(--sidebar-inset) + var(--half-scrollbar));
    padding-inline-end: max(0px, var(--sidebar-inset) - var(--half-scrollbar));
  }
}

.rail-indicator {
  position: absolute;
  top: 0;
  left: 0;
  z-index: -1;
  width: var(--nav-indicator-w, 0px);
  height: var(--nav-indicator-h, 0px);
  transform:
    translate(var(--nav-indicator-x, 0px), var(--nav-indicator-y, 0px))
    scale(calc(1 + var(--rail-stretch, 0) * 0.025), calc(1 + var(--rail-stretch, 0) * 0.1));
  opacity: var(--nav-indicator-ready, 0);
  pointer-events: none;
}

@media (prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine) {
  .rail-indicator {
    --rail-stretch: var(--nav-indicator-stretch, 0);
  }
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-2) var(--space-5);
}

.collapsed .brand {
  padding: 0 0 var(--space-5);
}

.brand-mark {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  color: white;
  border-radius: 34%;
  background: linear-gradient(145deg, var(--color-primary-hover), var(--color-primary-active));
  box-shadow: var(--shadow-md);
}

.brand-name {
  font-size: var(--text-base);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
}

.nav:first-of-type {
  flex: 1;
}

.nav-footer {
  margin-bottom: var(--space-2);
  padding-top: var(--space-2);
  border-top: var(--border-width-sm) solid var(--color-border);
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-2);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.collapsed .nav-item {
  justify-content: center;
}

.nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-item:hover {
  background-color: var(--color-surface-hover);
  color: var(--color-text);
}

.nav-item.router-link-active,
.nav-item.in-section {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 500;
  box-shadow: var(--shadow-glow-primary);
}

.sidebar-footer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
}

.user-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-2);
  border-radius: var(--radius-md);
  background-color: var(--color-surface-hover);
}

.user-name {
  overflow: hidden;
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logout-button {
  flex-shrink: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text-tertiary);
  font-family: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out);
}

.logout-button:hover {
  color: var(--color-danger);
}

.logout-button-collapsed {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  align-self: center;
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.logout-button-collapsed:hover {
  background-color: var(--color-surface-hover);
  color: var(--color-danger);
}

.control-group {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-md);
  background-color: var(--color-surface-hover);
}

.control-chip {
  flex: 1;
  padding: var(--space-1) 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-tertiary);
  font-family: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.control-chip:hover {
  color: var(--color-text-secondary);
}

.control-chip.active {
  background-color: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sm);
}

.collapse-toggle {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-tertiary);
  font-family: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.collapsed .collapse-toggle {
  justify-content: center;
}

.collapse-toggle:hover {
  background-color: var(--color-surface-hover);
  color: var(--color-text);
}

@media (max-height: 810px) and (min-width: 769px) {
  .app-sidebar {
    padding-block: var(--space-3);
  }
  .brand, .collapsed .brand { padding-bottom: var(--space-2); }
  .nav-item { padding-block: 6px; }
  .sidebar-footer { gap: var(--space-1); }
}

@media (pointer: coarse) {
  .nav-item, .control-chip, .collapse-toggle { min-height: 44px; }
}
</style>
