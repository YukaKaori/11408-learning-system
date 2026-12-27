<script lang="ts">
import type { IconName } from '../icons/registry'

/**
 * One destination on the bar (Phase B5 — items are data, not a hardcoded list).
 *
 * The recipe has two hosts and one implementation: the landing stage passes
 * three bare-label galleries, the authenticated shell passes five routes plus
 * More. Everything optical, geometric and motional is shared; only this list
 * and the `layout` presentation differ.
 */
export interface DockItem {
  /** Stable identity: what `active` is matched against and what `navigate` emits. */
  key: string
  /** Already-localized label — the host owns the wording. */
  label: string
  /** Optional glyph above the label (the `stacked` layout). */
  icon?: IconName
  /** Set when the item summons a panel instead of moving the view. */
  haspopup?: 'dialog'
  /** Reflected as `aria-expanded`; only meaningful with `haspopup`. */
  expanded?: boolean
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import AppIcon from '../AppIcon.vue'
import GlassSurface from './GlassSurface.vue'
import { NAVIGATION_LENS, NAVIGATION_OPTICS } from './materials'
import { useNavIndicator, type IndicatorGeometry } from '@/composables/useNavIndicator'
import { useDockLight } from '@/composables/useDockLight'

/**
 * The landing galleries and the compact app share one bar. Its visual layers
 * sit behind the button row, so refraction never samples the text. The label
 * layout uses a glass capsule, the stacked layout a light under the item.
 * Selection follows navigation and dragging. Hover only moves the light.
 */
const props = withDefaults(
  defineProps<{
    /** The destinations, in bar order. */
    items: ReadonlyArray<DockItem>
    /** Key of the item that reads lit, or null while nothing here is current. */
    active: string | null
    /** Pending destination for the animation only. */
    preview?: string | null
    /** Accessible name of the bar itself. */
    label: string
    /** Tooltip on the marked item — "you are here" in words. */
    currentTitle?: string
    /** Item presentation; see the docblock. */
    layout?: 'labels' | 'stacked'
    /** Mark the current item with the selection lens (A1) instead of the light. */
    lens?: boolean
  }>(),
  {
    currentTitle: undefined,
    layout: 'labels',
    lens: false,
  },
)

const emit = defineEmits<{ navigate: [target: string] }>()

// Item elements, kept for focus restoration when a summoned panel closes:
// focus returns to the label that opened it, so keyboard travel never resets.
const itemEls = new Map<string, HTMLButtonElement>()

function registerItem(key: string, el: unknown) {
  if (el instanceof HTMLButtonElement) itemEls.set(key, el)
  else itemEls.delete(key)
}

function focusItem(key: string) {
  itemEls.get(key)?.focus()
}

// The indicator (Phase B2) — a light the bar paints under the current item
// from measured geometry: correct on first paint, travels on navigation,
// re-placed directly when the layout (locale, viewport) changes. It is a state
// of this bar, not a second material. Its geometry is written on the frame,
// so the light, the lens and the labels all read the same numbers.
//
// The layout key is the item set as text rather than the array itself: a host
// that rebuilds the list to flip one item's `expanded` must not read as a
// layout change, while a locale switch or a changed destination must.
const frameRef = ref<HTMLElement | null>(null)
useDockLight(frameRef)
const layoutKey = computed(() => props.items.map((item) => `${item.key}:${item.label}`).join('|'))

const indicator = useNavIndicator(frameRef, {
  target: () => {
    const key = props.preview ?? props.active
    return key == null ? null : itemEls.get(key) ?? null
  },
  layoutKey: () => layoutKey.value,
})

/*
 * A1 — the lens answers the hand. A press lifts the lens and carries it to the
 * pressed cell; past a few pixels of travel the press becomes a drag that
 * steers it along the bar (clamped between the first and last cell centres),
 * and releasing over a cell navigates there. A plain click still navigates
 * through its button, so keyboard and assistive paths are untouched. Cells
 * are measured once per gesture; every move after that is arithmetic.
 */
const DRAG_THRESHOLD = 6

const pressed = ref(false)
const lifted = computed(() => props.lens && (pressed.value || indicator.moving.value))

interface Cell {
  key: string
  geometry: IndicatorGeometry
}

interface Gesture {
  pointerId: number
  startX: number
  /** The frame's left edge at the press — pointer x minus this is frame-local. */
  originX: number
  cells: Cell[]
  dragging: boolean
}

let gesture: Gesture | null = null
let suppressClick = false
let settleFrame = 0

const centreOf = (geometry: IndicatorGeometry) => geometry.x + geometry.w / 2

/** Frame-local x of the pointer, clamped to the span of cell centres. */
function trackX(g: Gesture, clientX: number) {
  const first = centreOf(g.cells[0]!.geometry)
  const last = centreOf(g.cells[g.cells.length - 1]!.geometry)
  return Math.min(Math.max(clientX - g.originX, first), last)
}

function nearestCell(g: Gesture, x: number): Cell {
  return g.cells.reduce((best, cell) =>
    Math.abs(centreOf(cell.geometry) - x) < Math.abs(centreOf(best.geometry) - x) ? cell : best,
  )
}

function steerTo(g: Gesture, clientX: number) {
  const x = trackX(g, clientX)
  const cell = nearestCell(g, x)
  // Use the same response on press and click. Only a real drag tracks the hand.
  if (g.dragging) indicator.steer({ ...cell.geometry, x: x - cell.geometry.w / 2 }, true)
  else indicator.steer(cell.geometry)
}

function onPointerDown(event: PointerEvent) {
  if (!props.lens || event.button !== 0 || !event.isPrimary || !frameRef.value || gesture) return
  cancelAnimationFrame(settleFrame)
  const cells = props.items.flatMap((item) => {
    const geometry = indicator.geometryOf(itemEls.get(item.key))
    return geometry ? [{ key: item.key, geometry }] : []
  })
  if (cells.length === 0) return
  suppressClick = false
  gesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    originX: frameRef.value.getBoundingClientRect().left,
    cells,
    dragging: false,
  }
  pressed.value = true
  window.addEventListener('blur', cancelGesture)
  steerTo(gesture, event.clientX)
}

function cancelGesture() {
  if (!gesture) return
  gesture = null
  window.removeEventListener('blur', cancelGesture)
  pressed.value = false
  indicator.steer(null)
}

function onPointerLeave(event: PointerEvent) {
  if (gesture?.pointerId === event.pointerId && !gesture.dragging) cancelGesture()
}

function onPointerMove(event: PointerEvent) {
  const g = gesture
  if (!g || event.pointerId !== g.pointerId) return
  if (!g.dragging) {
    if (Math.abs(event.clientX - g.startX) < DRAG_THRESHOLD) return
    g.dragging = true
    // Captured only once it is a drag: a plain click keeps landing on its button.
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  steerTo(g, event.clientX)
}

function onPointerUp(event: PointerEvent) {
  const g = gesture
  if (!g || event.pointerId !== g.pointerId) return
  gesture = null
  window.removeEventListener('blur', cancelGesture)
  pressed.value = false
  if (g.dragging) {
    // The release lands on a button that never received the press: the drag
    // navigates itself and swallows the stray click the browser may still send.
    suppressClick = true
    window.setTimeout(() => {
      suppressClick = false
    }, 0)
    const landing = nearestCell(g, trackX(g, event.clientX))
    if (landing.key !== props.active) emit('navigate', landing.key)
  }
  // The button's click and the host's active prop land before the next paint.
  // Don't send the lens back toward the previous item in the meantime.
  settleFrame = requestAnimationFrame(() => indicator.steer(null))
}

function onPointerCancel(event: PointerEvent) {
  if (gesture?.pointerId === event.pointerId) cancelGesture()
}

onBeforeUnmount(() => {
  cancelAnimationFrame(settleFrame)
  window.removeEventListener('blur', cancelGesture)
})

function onItemClick(key: string) {
  if (suppressClick) {
    suppressClick = false
    return
  }
  emit('navigate', key)
}

defineExpose({ focusItem })
</script>

<template>
  <div
    ref="frameRef"
    class="dock-frame"
    data-material="chrome"
    :class="{ 'has-lens': lens, 'is-lifted': lifted }"
  >
    <GlassSurface
      class="glass-dock"
      material="chrome"
      width="100%"
      height="auto"
      v-bind="NAVIGATION_OPTICS"
      aria-hidden="true"
    />
    <div v-if="lens" class="dock-lens-track" aria-hidden="true">
      <GlassSurface
        class="dock-lens"
        material="chrome"
        width="100%"
        height="100%"
        v-bind="NAVIGATION_LENS"
      />
    </div>
    <nav
      class="dock glass-material"
      :class="`dock--${props.layout}`"
      :aria-label="props.label"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerLeave"
      @lostpointercapture.self="onPointerCancel"
    >
      <span v-if="!lens" class="dock-indicator" aria-hidden="true"></span>
      <button
        v-for="item in items"
        :key="item.key"
        :ref="(el) => registerItem(item.key, el)"
        type="button"
        class="dock-item"
        :class="{ 'is-active': item.key === props.active }"
        :aria-current="item.key === props.active ? 'page' : undefined"
        :aria-haspopup="item.haspopup"
        :aria-expanded="item.haspopup ? (item.expanded ? 'true' : 'false') : undefined"
        :title="item.key === props.active ? props.currentTitle : undefined"
        @click="onItemClick(item.key)"
      >
        <AppIcon v-if="item.icon" class="dock-item__glyph" :name="item.icon" />
        <span class="dock-item__label">{{ item.label }}</span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
/*
 * The frame — three layers in one box (A1): the label row is in flow and
 * gives the frame its size; the bar's slab fills it from behind; the lens,
 * when there is one, rides between them.
 */
.dock-frame {
  position: relative;
  width: 100%;
  /* Keep the stage spotlight out of the dock's local coordinate system. */
  --glass-light-strength: 0;
  --dock-light-x: 50%;
  --dock-light-y: 50%;
  --dock-light-strength: 0;
  --dock-shine: color-mix(in srgb, white 18%, transparent);
  --dock-shadow: color-mix(in srgb, var(--landing-ink) 12%, transparent);
}

.dock-frame > .glass-dock {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  box-shadow:
    inset 0 1px 0 var(--dock-shine),
    inset 0 -1px 0 var(--dock-shadow),
    0 4px 14px var(--dock-shadow);
}

/* A single soft reflection crosses the capsule without crossing its label. */
.dock-frame::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  border-radius: var(--material-radius-chrome);
  background:
    radial-gradient(ellipse 120px 48px at var(--dock-light-x) var(--dock-light-y),
      var(--dock-shine), transparent),
    radial-gradient(ellipse 148px 2px at var(--dock-light-x) 0,
      color-mix(in srgb, white 66%, transparent), transparent),
    radial-gradient(ellipse 106px 2px at var(--dock-light-x) 100%,
      var(--dock-shine), transparent);
  opacity: var(--dock-light-strength);
}

/* Press and focus illumination (Phase B2) reach the slab from the label layer
   above it — they used to arrive through `:has()` inside the slab itself. */
.dock-frame:has(.dock-item:active) > .glass-dock {
  --glass-press: 1;
}

.dock-frame:has(.dock-item:focus-visible) > .glass-dock {
  --glass-focus: 1;
}

/*
 * One row of floating labels, centered like the Text meshes on the bar.
 * The spacing steps mirror FluidGlass's DEVICE table (desktop 0.3 →
 * tablet 0.24 → mobile 0.2 world units) as a viewport-driven clamp. The
 * padding is the primitive's own inset plus the row's: the labels sit exactly
 * where they sat when they lived inside the slab (`components.md` §7).
 */
.dock {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  gap: clamp(var(--space-2), 4vw, var(--space-8));
  padding: calc(var(--material-inset) + var(--space-2)) calc(var(--material-inset) + var(--space-4));
}

/*
 * The indicator — light gathered under the current item, not a slab. Its
 * geometry is written by useNavIndicator as custom properties on the frame
 * (measured, never guessed); only x and w travel. It is invisible until the
 * first measurement lands, so it is never seen in the wrong place. Body: a
 * faint pool rising from below; rim: a thin light-catching lip — both from
 * the on-glass light tokens (glass.css), so the bar stays transparent and
 * the stage keeps showing through. Width changes are the light's extent,
 * not the bar's geometry.
 */
.dock-indicator {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 0;
  width: var(--nav-indicator-w, 0px);
  height: var(--nav-indicator-h, 44px);
  border-radius: var(--material-radius-chrome-control);
  transform: translate(var(--nav-indicator-x, 0px), var(--nav-indicator-y, 0px));
  opacity: var(--nav-indicator-ready, 0);
  pointer-events: none;
  background: radial-gradient(
    120% 90% at 50% 115%,
    var(--on-glass-indicator-pool),
    transparent 70%
  );
  box-shadow:
    inset 0 0 0 1px var(--on-glass-indicator-rim),
    inset 0 1px 0 var(--on-glass-indicator-lip);
  transition: opacity var(--duration-base) var(--ease-out);
}

/*
 * Nav labels — bare text resting on the glass: no borders, no panes, no
 * chrome. The FluidGlass halo (outlineBlur "20%", black at 0.5) becomes a
 * soft dark text-shadow so white text clears whatever the bar refracts.
 * Interaction is light only: hover lifts the label out of the dusk, press
 * is the damped settle of mass, the active label holds a faint white
 * bloom instead of an underline.
 */
.dock-item {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  padding-inline: var(--space-3);
  border: none;
  /* Concentric with the bar: the chrome radius minus the primitive's inset
     and this row's block padding (`components.md` §7), authored once as a
     token. Phase B1 corrected this from a 22px pill. */
  border-radius: var(--material-radius-chrome-control);
  background: transparent;
  color: color-mix(in srgb, var(--on-glass-text) 74%, var(--on-glass-text-dim));
  font-size: var(--text-sm);
  font-weight: 550;
  letter-spacing: 0.02em;
  /* Halo tokens (glass.css), overridable from the stage: over a bright room
     the labels flip to dark ink and the dark halo would read as smudge. The
     near halo is transparent for dusk labels and hugs ink ones. */
  text-shadow:
    0 0 3px var(--on-glass-halo-near),
    0 1px 10px var(--on-glass-halo);
  cursor: pointer;
  transition:
    color 320ms var(--ease-out),
    text-shadow var(--duration-base) var(--ease-out);
}

.dock-item:hover {
  color: var(--on-glass-text);
}

/* Press illumination (Phase B2): light gathers at the point of contact — a
   pool under the pressed label, opacity only, gone when the press ends. The
   bar's rim answers too, through --glass-press on the surface. */
.dock-item::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: radial-gradient(90% 80% at 50% 60%, var(--on-glass-indicator-press), transparent 72%);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--duration-fast) var(--ease-out);
}

.dock-item:active::before {
  opacity: 1;
}

/* The active label simply holds more light: full dusk white plus a faint
   bloom breathing through the glass around it. */
.dock-item.is-active {
  color: var(--on-glass-text);
  text-shadow:
    0 0 3px var(--on-glass-halo-near),
    0 1px 10px var(--on-glass-halo),
    0 0 18px var(--on-glass-halo-active);
}

.dock-item:focus-visible {
  outline: var(--border-width-md) solid var(--color-focus-ring);
  outline-offset: 2px;
}

/* Mobile step of the DEVICE table: labels stay (the bar is text-first),
   only the type and breathing room tighten. */
@media (max-width: 640px) {
  .dock-item {
    height: 40px;
    padding-inline: var(--space-2);
    font-size: var(--text-xs);
  }
}

/* ------------------------------------------------------------------ */
/* The selection lens (A1) — the landing dock                          */
/* ------------------------------------------------------------------ */

/*
 * A segmented bar: equal cells across the whole width (Apple's tab bars and
 * segmented controls), larger type, and one capsule of glass under the
 * current cell. The cell height is the lens's resting height; the bar is the
 * cell plus the primitive's inset, leaving a margin even during a press.
 */
.dock-frame.has-lens {
  --dock-cell: 56px;
  --dock-lens-lift: 1.04;
  /* As wide as a label needs, never wider than its cell. */
  --dock-lens-w: min(156px, calc(var(--nav-indicator-w, 0px) - var(--space-2)));
}

.dock-frame.has-lens > .dock {
  gap: 0;
  padding: var(--material-inset);
  /* Horizontal drags steer the lens; vertical swipes stay the page's. */
  touch-action: pan-y;
}

.dock-frame.has-lens .dock-item {
  flex: 1 1 0;
  min-width: 0;
  height: var(--dock-cell);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

/* The lens supplies press feedback on the landing page. */
.dock-frame.has-lens .dock-item::before {
  display: none;
}

/*
 * The lens rides on the indicator's geometry: centred in the marked cell,
 * a cell high. The track carries the position (written per frame by the
 * composable, so it has no transition of its own); the slab inside it carries
 * the lift (a CSS transition, so the two never fight). Invisible until the
 * first measurement lands, like the light.
 */
.dock-lens-track {
  position: absolute;
  top: 50%;
  left: 0;
  z-index: 1;
  width: var(--dock-lens-w);
  height: var(--dock-cell);
  /* The centre line belongs to the frame, independent of entrance transforms. */
  transform: translate(
    calc(var(--nav-indicator-x, 0px) + var(--nav-indicator-w, 0px) / 2 - 50%),
    -50%
  ) scaleX(calc(1 + var(--lens-stretch, 0) * 0.08));
  opacity: var(--nav-indicator-ready, 0);
  pointer-events: none;
  transition: opacity var(--duration-base) var(--ease-out);
}

/* The stretch is centred on the moving cell and follows its velocity.
   It changes only the painted shape, never the measured button bounds. */
@media (prefers-reduced-motion: no-preference) and (min-width: 641px) and (hover: hover) and (pointer: fine) {
  .dock-lens-track {
    --lens-stretch: var(--nav-indicator-stretch, 0);
  }
}

.dock-lens-track > .dock-lens {
  transform: scale(1);
  transform-origin: center;
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, white 32%, transparent),
    inset 0 -1px 0 var(--dock-shine),
    0 2px 6px var(--dock-shadow);
  transition: transform 520ms var(--ease-out);
}

.dock-frame.is-lifted > .dock-lens-track > .dock-lens {
  transform: scale(var(--dock-lens-lift)) scaleY(1.065);
  transition-duration: 280ms;
}

@media (prefers-reduced-motion: reduce), (max-width: 640px), (hover: none), (pointer: coarse) {
  .dock-frame.is-lifted > .dock-lens-track > .dock-lens {
    transform: none;
    transition: none;
  }
}

/*
 * Forced colours (Windows High Contrast): the light and the lens are drawn
 * with shadows, gradients and a second slab, all of which the system palette
 * erases — the current item would be marked by nothing. It is marked the way
 * the system marks a selection instead: its own highlight pair. The bar itself
 * keeps the primitive's forced edge.
 */
@media (forced-colors: active) {
  .dock-frame::after,
  .dock-indicator,
  .dock-lens-track {
    display: none;
  }

  .dock-item.is-active {
    forced-color-adjust: none;
    background-color: Highlight;
    color: HighlightText;
    text-shadow: none;
  }
}

@media (max-width: 640px) {
  .dock-frame.has-lens {
    --dock-cell: 48px;
  }

  .dock-frame.has-lens .dock-item {
    font-size: var(--text-sm);
  }
}

/* ------------------------------------------------------------------ */
/* The `stacked` presentation (Phase B5) — the app dock's six items    */
/* ------------------------------------------------------------------ */

/*
 * The same bar and the same item, re-laid-out so five destinations plus More
 * fit a 390px phone: the glyph sits above a small label, items share the row
 * evenly instead of being gap-spaced, and labels ellipsize. `navigation.md` §4
 * allows exactly this — adapt spacing and truncation, never the bar's shape —
 * so nothing here touches geometry the material depends on: the slab's radius,
 * the concentric item radius, the indicator light and the press pool are the
 * landing dock's, unchanged.
 *
 * Nothing optical is declared here either: still `material="chrome"`, still
 * the clear water glass. Only layout.
 */
.dock--stacked {
  gap: var(--space-1);
  padding: calc(var(--material-inset) + var(--space-2));
}

.dock--stacked .dock-item {
  /* Equal shares of the row, so the bar's shape never depends on the labels. */
  flex: 1 1 0;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  /* ≥44px touch target at every viewport — this overrides the 640px step
     above, which tightens a three-label bar that has room to spare. */
  height: var(--app-dock-item);
  /* The label may use its whole cell: the 4px a side this once reserved cut
     the English "Syllabus" and "Mistakes" short at 390px. The cells, their
     gaps, the indicator and the targets keep their geometry, and a label that
     fits stays centred where it was — the Chinese set is unchanged. */
  padding-inline: 0;
  letter-spacing: normal;
}

.dock--stacked .dock-item__glyph {
  flex-shrink: 0;
  opacity: 0.85;
  transition: opacity 400ms var(--ease-out);
}

.dock--stacked .dock-item:hover .dock-item__glyph,
.dock--stacked .dock-item.is-active .dock-item__glyph {
  opacity: 1;
}

/* The label ellipsizes before the bar reflows (`navigation.md` §4). */
.dock--stacked .dock-item__label {
  max-width: 100%;
  overflow: hidden;
  font-size: var(--app-dock-label);
  font-weight: 500;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/*
 * English on the narrowest phones (< 360px). Six cells of 40.7px (at 320px)
 * cannot hold "Syllabus", "Practice" or "Mistakes" at 12px — they ellipsized,
 * the open item of the 2026-10-17 pass. The row gives the cells its gaps and
 * a little of its side padding (45px each at 320px, still above the 44px
 * touch floor) and the label steps down to a native tab bar's size. Only the
 * inline geometry moves: the block padding — the part the concentric radius is
 * derived from — and the item height stay. Chinese two-character labels fit
 * the shipped bar and are left exactly as they were.
 */
@media (max-width: 359px) {
  .dock--stacked:lang(en) {
    gap: 0;
    padding-inline: calc(var(--material-inset) + var(--space-1));
  }

  .dock--stacked:lang(en) .dock-item__label {
    font-size: var(--app-dock-label-narrow);
  }
}
</style>
