import { onBeforeUnmount, onMounted, type Ref } from 'vue'

const POINTER_LIGHT =
  '(hover: hover) and (pointer: fine) and (min-width: 641px) and (prefers-reduced-motion: no-preference)'

/** Light is local to the bar. It never steers the selection or captures input. */
export function useDockLight(frameRef: Ref<HTMLElement | null>) {
  let el: HTMLElement | null = null
  let media: MediaQueryList | undefined
  let frame = 0
  let last = 0
  let x = 50
  let y = 50
  let strength = 0
  let goalX = 50
  let goalY = 50
  let inside = false
  let pointer: { x: number; y: number } | null = null

  function tick(now: number) {
    frame = 0
    if (!el) return
    // Coalesce mouse events. No layout reads while easing or returning to rest.
    if (pointer) {
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
      // A captured drag can continue outside the bar without a pointerleave.
      inside = pointer.x >= left && pointer.x < right && pointer.y >= top && pointer.y < bottom
      goalX = inside ? ((pointer.x - left) * 100) / width : 50
      goalY = inside ? ((pointer.y - top) * 100) / height : 50
      pointer = null
    }

    // Time-based damping behaves consistently on 60 Hz and high refresh displays.
    const dt = last ? Math.min(64, Math.max(1, now - last)) : 1000 / 60
    last = now
    const follow = 1 - Math.exp(-dt / (inside ? 78 : 215))
    const target = inside ? 1 : 0
    x += (goalX - x) * follow
    y += (goalY - y) * follow
    strength += (target - strength) * (1 - Math.exp(-dt / (inside ? 105 : 190)))
    const settled = Math.abs(goalX - x) < 0.05 && Math.abs(goalY - y) < 0.05 &&
      Math.abs(target - strength) < 0.002
    if (settled) {
      x = goalX
      y = goalY
      strength = target
      last = 0
    } else {
      frame = requestAnimationFrame(tick)
    }
    el.style.setProperty('--dock-light-x', x.toFixed(2) + '%')
    el.style.setProperty('--dock-light-y', y.toFixed(2) + '%')
    el.style.setProperty('--dock-light-strength', strength.toFixed(3))
  }

  function follow(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || !media?.matches) return
    pointer = { x: event.clientX, y: event.clientY }
    if (!frame) frame = requestAnimationFrame(tick)
  }

  function release() {
    if (!inside && !pointer) return
    inside = false
    pointer = null
    goalX = goalY = 50
    if (!frame) frame = requestAnimationFrame(tick)
  }

  function reset() {
    if (frame) cancelAnimationFrame(frame)
    frame = last = strength = 0
    x = y = goalX = goalY = 50
    inside = false
    pointer = null
    el?.style.removeProperty('--dock-light-x')
    el?.style.removeProperty('--dock-light-y')
    el?.style.removeProperty('--dock-light-strength')
  }

  onMounted(() => {
    el = frameRef.value
    if (!el) return
    media = window.matchMedia(POINTER_LIGHT)
    media.addEventListener('change', reset)
    el.addEventListener('pointerenter', follow)
    el.addEventListener('pointermove', follow)
    el.addEventListener('pointerleave', release)
    el.addEventListener('pointercancel', release)
    window.addEventListener('blur', release)
  })

  onBeforeUnmount(() => {
    reset()
    media?.removeEventListener('change', reset)
    el?.removeEventListener('pointerenter', follow)
    el?.removeEventListener('pointermove', follow)
    el?.removeEventListener('pointerleave', release)
    el?.removeEventListener('pointercancel', release)
    window.removeEventListener('blur', release)
    el = null
  })
}
