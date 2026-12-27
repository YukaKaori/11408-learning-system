import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/**
 * The navigation indicator — a light that travels between items (Phase B2,
 * `navigation.md` §4 "The indicator", `implementation.md` §15).
 *
 * The indicator is not a material: it is a state of the bar, painted by the
 * bar's own light layer from custom properties this composable writes on the
 * navigation container:
 *
 *   --nav-indicator-x / --nav-indicator-w   the travelling values (position, width)
 *   --nav-indicator-y / --nav-indicator-h   vertical position (travels on rails), height
 *   --nav-indicator-ready                    0 until the first measurement lands, then 1
 *
 * Discipline (the spotlight loop's, `implementation.md` §2):
 *
 *   measure   only when geometry can have changed — mount, the marked item
 *             changing, container resize, window resize, a layout key (locale,
 *             item set) changing, fonts settling. Never per frame.
 *   place     direct on first paint, at rest and under reduced motion.
 *             Measurements during travel update the destination in place.
 *   travel    time-based critical damping. A second selection redirects
 *             the moving indicator without restarting the clock.
 *
 * Indicator physics is not material physics: the bar never moves or morphs;
 * only its light does, which is why width may interpolate here.
 *
 * Amendment A1 (2026-10-02, `navigation.md` §4 "The selection lens"): a host
 * may paint the same geometry as a *lens* — a small slab of its own — instead
 * of the light. Two additions serve it, both inert for the light:
 *
 *   steer     a pointer may steer the indicator (a drag): it eases toward an
 *             explicit geometry, faster than a travel, and `null` hands it
 *             back to the marked item. Placed directly under reduced motion.
 *   moving    true while the indicator travels — the lens lifts while it moves.
 */

export interface IndicatorGeometry {
  x: number
  y: number
  w: number
  h: number
}

/** Rect-relative geometry of an item inside its container. */
export function relativeGeometry(container: DOMRect, item: DOMRect): IndicatorGeometry {
  return {
    x: item.left - container.left,
    y: item.top - container.top,
    w: item.width,
    h: item.height,
  }
}

/** Rates per second. A click covers 90% in ~205ms. A drag lags ~32ms. */
const TRAVEL_RATE = 19
export const STEER_RATE = 62
// On a reversal a guide this far ahead coasts at most 28/e ≈ 10px.
const MAX_TURN_LEAD = 28
/** Below this distance (px) the light snaps to its goal and the loop stops. */
export const INDICATOR_SETTLE = 0.15

export interface IndicatorMotionOptions {
  /** Ease along the rail when the active row changes. Docks keep a fixed baseline. */
  vertical?: boolean
  requestFrame?: (cb: FrameRequestCallback) => number
  cancelFrame?: (handle: number) => void
  now?: () => number
  /** Called with true when a travel starts, false when it settles or stops. */
  onActiveChange?: (active: boolean) => void
}

/**
 * The pure motion model. `place` lands directly; `travel` eases x and w,
 * plus y for vertical rails. Height is always taken from the marked item.
 */
export function createIndicatorMotion(
  write: (geometry: IndicatorGeometry, stretch: number) => void,
  options: IndicatorMotionOptions = {},
) {
  const requestFrame = options.requestFrame ?? ((cb) => requestAnimationFrame(cb))
  const cancelFrame = options.cancelFrame ?? ((handle) => cancelAnimationFrame(handle))
  const now = options.now ?? (() => performance.now())
  const onActiveChange = options.onActiveChange ?? (() => {})
  const axes = options.vertical ? (['x', 'w', 'y'] as const) : (['x', 'w'] as const)

  let current: IndicatorGeometry | null = null
  let guide: IndicatorGeometry | null = null
  let goal: IndicatorGeometry | null = null
  let frame = 0
  let lastTime = 0
  let starting = false
  let rate = TRAVEL_RATE

  /** The loop ended on its own (settled, or nothing to travel toward). */
  function rest() {
    frame = 0
    onActiveChange(false)
  }

  function halt() {
    if (frame === 0) return
    cancelFrame(frame)
    rest()
  }

  function tick(time: number) {
    if (!current || !guide || !goal) {
      rest()
      return
    }
    // Integrate two coupled first-order responses exactly. The guide leads
    // the glass, so it starts from rest and brakes smoothly on reversal.
    // Neither can leave the span of the cells, even on a dropped frame.
    // A lazy route can block the main thread before the first paint. Don't
    // spend that entire delay in the first visible step, or it looks like a cut.
    const frameLimit = rate === STEER_RATE ? 48 : starting ? 20 : 34
    const dt = Math.min(frameLimit, Math.max(0, time - lastTime)) / 1000
    starting = false
    lastTime = time
    const step = rate * dt
    const decay = Math.exp(-step)
    let settled = true
    for (const axis of axes) {
      const offset = current[axis] - goal[axis]
      const lead = guide[axis] - goal[axis]
      current[axis] = goal[axis] + (offset + step * lead) * decay
      guide[axis] = goal[axis] + lead * decay
      if (
        Math.abs(current[axis] - goal[axis]) >= INDICATOR_SETTLE ||
        Math.abs(guide[axis] - goal[axis]) >= INDICATOR_SETTLE
      ) settled = false
    }
    if (!options.vertical) current.y = goal.y
    current.h = goal.h
    if (settled) {
      current = { ...goal }
      guide = { ...goal }
      write(current, 0)
      rest()
      return
    }
    // The stretch follows speed, not a second animation clock.
    const axis = options.vertical ? 'y' : 'x'
    const speed = Math.abs(guide[axis] - current[axis]) * rate
    write(current, 1 - Math.exp(-speed / (options.vertical ? 450 : 1000)))
    frame = requestFrame(tick)
  }

  return {
    /** Land directly — no travel. */
    place(geometry: IndicatorGeometry) {
      halt()
      current = { ...geometry }
      guide = { ...geometry }
      goal = { ...geometry }
      write(current, 0)
    },
    /**
     * Ease toward a new goal. The first goal ever is a direct placement.
     * Only an actual drag uses the faster response.
     */
    travel(geometry: IndicatorGeometry, response = TRAVEL_RATE) {
      rate = response
      // Brake on a true direction change. Keep low-speed momentum intact,
      // but don't slide a whole extra row after a fast second click.
      if (frame !== 0 && current && guide && goal) {
        for (const axis of axes) {
          if (goal[axis] === geometry[axis]) continue
          const lead = guide[axis] - current[axis]
          if (lead * (geometry[axis] - current[axis]) < 0 && Math.abs(lead) > MAX_TURN_LEAD) {
            guide[axis] = current[axis] + Math.sign(lead) * MAX_TURN_LEAD
          }
        }
      }
      goal = { ...geometry }
      if (!current) {
        this.place(geometry)
        return
      }
      if (frame === 0) {
        if (
          current.x === goal.x && current.y === goal.y &&
          current.w === goal.w && current.h === goal.h
        ) return
        starting = true
        lastTime = now()
        frame = requestFrame(tick)
        onActiveChange(true)
      }
    },
    stop() {
      halt()
    },
    get current(): IndicatorGeometry | null {
      return current ? { ...current } : null
    },
    get settled(): boolean {
      return frame === 0
    },
  }
}

export interface NavIndicatorOptions {
  vertical?: boolean
  /** The element currently marked (the active item), or null for no indicator. */
  target: () => HTMLElement | null
  /**
   * Anything whose change can move items without resizing the container —
   * the item list, the locale. Re-measured after the DOM settles.
   */
  layoutKey?: () => unknown
}

const PX = (value: number) => `${value.toFixed(1)}px`

/**
 * Binds the indicator to a navigation container. Writes only custom
 * properties; the container's CSS paints the light.
 */
export function useNavIndicator(container: Ref<HTMLElement | null>, options: NavIndicatorOptions) {
  /** True once the indicator has been placed from real geometry. */
  const ready = ref(false)
  /** True while the indicator travels (A1: the lens lifts while it moves). */
  const moving = ref(false)

  let reducedMotion: MediaQueryList | null = null
  let resizeObserver: ResizeObserver | null = null
  let scheduled = 0

  function write(geometry: IndicatorGeometry, stretch: number) {
    const el = container.value
    if (!el) return
    el.style.setProperty('--nav-indicator-x', PX(geometry.x))
    el.style.setProperty('--nav-indicator-y', PX(geometry.y))
    el.style.setProperty('--nav-indicator-w', PX(geometry.w))
    el.style.setProperty('--nav-indicator-h', PX(geometry.h))
    el.style.setProperty('--nav-indicator-stretch', stretch.toFixed(4))
  }

  const motion = createIndicatorMotion(write, {
    vertical: options.vertical,
    onActiveChange: (active) => {
      moving.value = active
    },
  })

  /** An element's geometry inside the container, measured now. */
  function geometryOf(target: HTMLElement | null | undefined): IndicatorGeometry | null {
    const el = container.value
    if (!el || !target) return null
    return relativeGeometry(el.getBoundingClientRect(), target.getBoundingClientRect())
  }

  function measure(): IndicatorGeometry | null {
    return geometryOf(options.target())
  }

  function hide() {
    motion.stop()
    ready.value = false
    container.value?.style.setProperty('--nav-indicator-ready', '0')
  }

  function show() {
    if (!ready.value) {
      ready.value = true
      container.value?.style.setProperty('--nav-indicator-ready', '1')
    }
  }

  /** Re-measuring during a switch must not teleport the capsule to its goal. */
  function place() {
    const geometry = measure()
    if (!geometry) {
      hide()
      return
    }
    if (!motion.settled && !reducedMotion?.matches) motion.travel(geometry)
    else motion.place(geometry)
    show()
  }

  /** The selection changed: travel — unless nothing is placed yet or motion is reduced. */
  function travel() {
    const geometry = measure()
    if (!geometry) {
      hide()
      return
    }
    if (!ready.value || reducedMotion?.matches) motion.place(geometry)
    else motion.travel(geometry)
    show()
  }

  /**
   * A pointer steers the indicator (A1, a drag): ease toward an explicit
   * geometry — or, with `null`, hand it back to the marked item. The caller
   * measures once per gesture (`geometryOf`) and passes plain numbers per
   * move, so no layout is read per frame. The user's own hand is the clock,
   * so reduced motion places directly instead of easing.
   */
  function steer(geometry: IndicatorGeometry | null, dragging = false) {
    if (!geometry) {
      travel()
      return
    }
    if (!ready.value || reducedMotion?.matches) motion.place(geometry)
    else motion.travel(geometry, dragging ? STEER_RATE : TRAVEL_RATE)
    show()
  }

  /** Coalesces layout triggers into one measurement per frame. */
  function schedulePlace() {
    if (scheduled !== 0) return
    scheduled = requestAnimationFrame(() => {
      scheduled = 0
      place()
    })
  }

  onMounted(() => {
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotion.addEventListener('change', place)
    // Before the first paint: the indicator is correct or invisible.
    place()
    if (container.value) {
      resizeObserver = new ResizeObserver(schedulePlace)
      resizeObserver.observe(container.value)
    }
    window.addEventListener('resize', schedulePlace)
    // Fonts settling after mount can move label edges by a pixel.
    document.fonts?.ready.then(schedulePlace).catch(() => {})
  })

  watch(options.target, travel, { flush: 'post' })
  if (options.layoutKey) watch(options.layoutKey, schedulePlace, { flush: 'post' })

  onBeforeUnmount(() => {
    reducedMotion?.removeEventListener('change', place)
    motion.stop()
    if (scheduled !== 0) cancelAnimationFrame(scheduled)
    scheduled = 0
    resizeObserver?.disconnect()
    resizeObserver = null
    window.removeEventListener('resize', schedulePlace)
  })

  return { ready, moving, steer, geometryOf, remeasure: schedulePlace }
}
