<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppHeader from './AppHeader.vue'
import AppSidebar from './AppSidebar.vue'
import StudyGlass from '@/components/experience/StudyGlass.vue'
import { useAuthStore } from '@/stores/auth'
import AppDrawer from '@/components/AppDrawer.vue'
import GlassDock, { type DockItem } from '@/components/experience/GlassDock.vue'
import type { IconName } from '@/components'
import type { MaterialBackdrop } from '@/components/experience/materials'
import { useScrollEdge } from '@/composables/useScrollEdge'
import { useNavigationPreview } from '@/composables/useNavigationPreview'
import { useAppStore } from '@/stores/app'
import { useFocusStore } from '@/stores/focus'

const XiaotuanWindow = defineAsyncComponent(() => import('@/features/ai-tutor/XiaotuanWindow.vue'))
const mobileNavOpen = ref(false)
const appStore = useAppStore()
const auth = useAuthStore()
const focusStore = useFocusStore()
const route = useRoute()
const companionVisible = computed(() => route.name !== 'ai-tutor' && appStore.showCompanion)
const router = useRouter()
const pending = useNavigationPreview(router)
const { t } = useI18n()

// The shell's declared backdrop (Phase B4, `environment.md` E5): here the
// content is the backdrop and the content follows the theme, so the theme is
// this stage's source. Any glass mounted in the shell reads this declaration —
// since Phase B5 the app dock is its first consumer.
const backdrop = computed<MaterialBackdrop>(() => (appStore.isDark ? 'dark' : 'light'))

/* ------------------------------------------------------------------ */
/* The app dock (Phase B5) — the shell's chrome on compact viewports   */
/* ------------------------------------------------------------------ */

/*
 * `navigation.md` §4: the authenticated shell's mobile navigation is the
 * landing's `GlassDock` recipe with items as data, mounted ONCE here, fixed and
 * inset, with content passing under it. The desktop rail floats over a quiet
 * colour field. It and the dock are mutually exclusive.
 *
 * The bar is mounted behind a `v-if` on a mounted-time media query, not hidden
 * with CSS: a `display: none` dock would still carry a live SVG filter chain
 * and a ResizeObserver on every desktop session. Each surface owns its
 * local light. There is no page-wide pointer effect.
 */

/** The width at which the rail gives way to the dock — matches the CSS step. */
const COMPACT_QUERY = '(max-width: 768px)'

const isCompact = ref(false)
let compactQuery: MediaQueryList | null = null

function evaluateCompact() {
  isCompact.value = compactQuery?.matches ?? false
}

onMounted(() => {
  // The study timer lives on the server and may have been started on another
  // device: the shell re-reads it whenever it mounts (every sign-in).
  void focusStore.load(true)
  compactQuery = window.matchMedia(COMPACT_QUERY)
  compactQuery.addEventListener('change', evaluateCompact)
  evaluateCompact()
})

onBeforeUnmount(() => {
  compactQuery?.removeEventListener('change', evaluateCompact)
  compactQuery = null
})

/*
 * The scroll edge (Phase B5.2, `scroll-edge.md` §7) — the obligation the dock
 * puts on its scroll container. The container owns it, never the bar: content
 * dissolves across a band just above the dock instead of arriving at the glass
 * and being cut in half under its labels. `useScrollEdge` writes one property,
 * `--scroll-edge`, from the scroll position alone; the mask that reads it is in
 * the style block. Only while the dock exists — desktop has no floating chrome.
 */
const contentRef = ref<HTMLElement | null>(null)
useScrollEdge(contentRef, { active: () => isCompact.value })

/**
 * The five primary destinations — the practice loop: plan (Today), map
 * (考纲), drill (练习), repair (错题本), ask (AI 导师). Notes, cards, the
 * calendar and analytics live under More.
 */
const DOCK_ROUTES: ReadonlyArray<{ key: string; icon: IconName; path: string }> = [
  { key: 'today', icon: 'home', path: '/today' },
  { key: 'syllabus', icon: 'network', path: '/syllabus' },
  { key: 'practice', icon: 'pencil-line', path: '/practice' },
  { key: 'mistakes', icon: 'book-x', path: '/mistakes' },
  { key: 'aiTutor', icon: 'sparkles', path: '/ai-tutor' },
]

/** The sixth item: it summons the existing solid drawer, it does not navigate. */
const MORE_KEY = 'more'

/**
 * Route name → the dock key it marks. A detail route marks its section (a 考点
 * page under `/syllabus/:code` is still "考纲"); a route the dock does not
 * carry marks nothing, and the indicator is simply absent rather than wrong
 * (`navigation.md` §4).
 */
const MARKED_BY_ROUTE: Readonly<Record<string, string>> = {
  today: 'today',
  syllabus: 'syllabus',
  'syllabus-node': 'syllabus',
  practice: 'practice',
  'practice-session': 'practice',
  mistakes: 'mistakes',
  'ai-tutor': 'aiTutor',
}

const dockItems = computed<DockItem[]>(() => [
  ...DOCK_ROUTES.map((entry) => ({
    key: entry.key,
    label: t(`nav.dock.${entry.key}`),
    icon: entry.icon,
  })),
  {
    key: MORE_KEY,
    label: t('nav.dock.more'),
    icon: 'more-horizontal' as IconName,
    haspopup: 'dialog' as const,
    expanded: mobileNavOpen.value,
  },
])

const markedDockKey = computed(() => MARKED_BY_ROUTE[String(route.name ?? '')] ?? null)

const dockRef = ref<InstanceType<typeof GlassDock> | null>(null)

/**
 * Which control summoned the drawer. The dock's More button must get focus
 * back when the drawer closes; the header's menu button is Element Plus's own
 * focus-restoration target and needs nothing from us.
 */
let summonedFrom: 'dock' | 'header' | null = null

function openNav(from: 'dock' | 'header') {
  summonedFrom = from
  mobileNavOpen.value = true
}

function onDockNavigate(key: string) {
  if (key === MORE_KEY) {
    openNav('dock')
    return
  }
  const target = DOCK_ROUTES.find((entry) => entry.key === key)
  if (target && route.path !== target.path) router.push(target.path)
}

// Focus returns to More after the drawer closes, so keyboard travel resumes
// where it left off. Deferred one frame: Element Plus restores focus to its own
// trigger as the overlay unmounts, and this must land after that.
watch(mobileNavOpen, (open, wasOpen) => {
  if (open || !wasOpen) return
  const from = summonedFrom
  summonedFrom = null
  if (from !== 'dock') return
  requestAnimationFrame(() => dockRef.value?.focusItem(MORE_KEY))
})
</script>

<template>
  <div class="layout" :data-material-backdrop="backdrop" :class="{ 'has-companion': companionVisible }">
    <AppHeader @toggle-nav="openNav('header')" />

    <div class="body">
      <aside v-if="!isCompact" class="sidebar-static arc-navigation" :class="{ collapsed: appStore.sidebarCollapsed }">
        <StudyGlass kind="rail">
          <AppSidebar rail :pending-path="pending?.path" />
        </StudyGlass>
      </aside>

      <AppDrawer v-model="mobileNavOpen" direction="ltr" size="272" class="sidebar-drawer">
        <AppSidebar @navigate="mobileNavOpen = false" />
      </AppDrawer>

      <main ref="contentRef" class="content">
        <RouterView />
      </main>
    </div>

    <XiaotuanWindow
      v-if="auth.user && companionVisible"
      :key="auth.user.id"
    />

    <!--
      The dock sits outside `.body` but inside the stage that declares the
      backdrop, so `[data-material-backdrop] [data-material='chrome']` still
      reaches it by ancestry (Phase B4). The anchor owns the geometry; the
      recipe owns the material (`components.md` §5 — layout belongs to the
      caller).
    -->
    <div v-if="isCompact" class="app-dock-anchor arc-navigation">
      <GlassDock
        ref="dockRef"
        class="app-dock"
        layout="stacked"
        :items="dockItems"
        :active="markedDockKey"
        :preview="pending && MARKED_BY_ROUTE[String(pending.name)]"
        :label="t('nav.dock.label')"
        :current-title="t('nav.dock.current')"
        @navigate="onDockNavigate"
      />
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  background:
    radial-gradient(ellipse 420px 70% at -2% 12%, color-mix(in oklch, var(--color-primary) 23%, transparent), transparent),
    radial-gradient(ellipse 440px 70% at 5% 105%, color-mix(in oklch, var(--color-info) 14%, transparent), transparent),
    radial-gradient(ellipse 52% 60% at 100% 0%, var(--color-primary-soft), transparent),
    var(--color-bg);
}

.body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.sidebar-static {
  position: relative;
  container-type: inline-size;
  width: var(--sidebar-width);
  flex-shrink: 0;
  padding: var(--space-3) 0 var(--space-3) var(--space-3);
  transition: width var(--duration-base) var(--ease-out);
}

/* Quiet colour behind the clear rail, fading into the reading surface. */
html:not([data-glass-tier='dense']) .sidebar-static::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(ellipse 95% 32% at 0 48%, color-mix(in oklch, var(--companion-pink) 24%, transparent), transparent),
    radial-gradient(ellipse 75% 28% at 40% 82%, color-mix(in oklch, var(--companion-iris) 21%, transparent), transparent);
}

.sidebar-static.collapsed {
  width: calc(var(--sidebar-width-collapsed) + var(--space-3));
}

.content {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
}

/* When there is room, leave a clear lane for the launcher outside the
   reading column. Keep the original width on narrow, dense workspaces. */
@media (min-width: 1120px) {
  .has-companion .content {
    padding-inline-end: 68px;
  }
}

@media (forced-colors: active), (prefers-reduced-transparency: reduce) {
  .layout { background: var(--color-bg); }
}

/*
 * The dock's anchor — a full-width strip parked above the safe area, laying the
 * bar out centred and capped. `pointer-events` is off on the strip and back on
 * for the bar itself, so the gutters beside a 560px bar never swallow a tap
 * meant for the content underneath.
 *
 * Deliberately NOT here: any background, shadow or divider. The bar separates
 * itself optically; a tinted rectangle under glass destroys the transmission it
 * exists for (`navigation.md` §7). The graduated boundary that dissolves
 * content as it approaches is the scroll edge, and it belongs to the scroll
 * container (`.content`, below) — not to this anchor.
 */
.app-dock-anchor {
  position: fixed;
  right: 0;
  bottom: calc(var(--app-dock-gutter) + env(safe-area-inset-bottom, 0px));
  left: 0;
  z-index: 40;
  display: flex;
  justify-content: center;
  padding-inline: var(--app-dock-gutter);
  pointer-events: none;
}

.app-dock {
  /* `max-width` only: the recipe sets `width: 100%` inline, which resolves
     against the anchor's content box and already respects the gutters. */
  max-width: 560px;
  pointer-events: auto;
}

@media (max-width: 768px) {
  .sidebar-static {
    display: none;
  }

  /*
   * The room the dock owes its scroll container. Reserved as padding rather
   * than a margin so it works for both kinds of route: a document that scrolls
   * inside `.content` gains scrollable room past its last row, and a
   * `height: 100%` workspace (Notes, AI Tutor) resolves its height against the
   * shortened content box, so its own inner scrollers and its composer end
   * above the bar instead of beneath it.
   */
  .content {
    padding-bottom: var(--app-dock-space);
    scroll-padding-bottom: var(--app-dock-space);
    /*
     * The scroll edge (Phase B5.2). A mask on the scroll container itself, so
     * the band stays put while the page moves through it: content keeps its
     * full presence down to `--scroll-edge-band` above the bar, then dissolves
     * across the band toward 1 − depth, the trace that passes under the glass.
     * `--scroll-edge` (written by useScrollEdge) scales it: 1 while the page
     * continues, 0 at the end of the document, where nothing is left to
     * dissolve and the last row must read. A position, never a transition —
     * and never a shadow, a hairline or a change to the bar.
     */
    mask-image: linear-gradient(
      to bottom,
      black calc(100% - var(--app-dock-space) - var(--scroll-edge-band)),
      color-mix(
          in srgb,
          black calc((1 - var(--scroll-edge, 0) * var(--scroll-edge-depth)) * 100%),
          transparent
        )
        calc(100% - var(--app-dock-space))
    );
  }

  /*
   * A view that pins its own foot to the bottom of the scroll container (the
   * scoring bar of a handed-in paper) stands exactly where the band would be —
   * sticky positioning honours the dock's padding, so the foot rests on the
   * bar's top edge. Its controls are the one thing the edge must never
   * dissolve. While it is there the band moves below it: the solid foot is the
   * content's boundary, and what passes on beneath it dissolves under the
   * glass instead.
   */
  .content:has([data-scroll-edge='pinned']) {
    mask-image: linear-gradient(
      to bottom,
      black calc(100% - var(--app-dock-space)),
      color-mix(
          in srgb,
          black calc((1 - var(--scroll-edge, 0) * var(--scroll-edge-depth)) * 100%),
          transparent
        )
        calc(100% - var(--app-dock-space) + var(--scroll-edge-band) / 2)
    );
  }

  /*
   * A slab inside the container keeps its backdrop (2026-10-23). A mask makes
   * the element carrying it a backdrop root, and a GlassSurface inside it —
   * the note editor's toolbar and `[[` list — then refracted and diffused
   * nothing: on phones the line under the toolbar showed through its smoke
   * crisp and unbent, beside the labels (the trap `implementation.md` §9
   * names for an animated wrapper). While a slab is mounted here the band
   * steps aside. The view that hosts them (Notes) never scrolls this
   * container — it is a `height: 100%` workspace — so the band had nothing
   * to dissolve there; it returns the moment the slab leaves.
   */
  .content:has(.glass-surface) {
    mask-image: none;
  }
}
</style>

<style>
/* AppDrawer renders via ElDrawer's teleport, so this must be unscoped;
   .sidebar-drawer scopes it to this instance. */
.sidebar-drawer .el-drawer__header {
  display: none;
}
.sidebar-drawer .el-drawer__body {
  padding: 0;
}
@media (min-width: 769px) {
  .sidebar-drawer {
    display: none;
  }
}
</style>
