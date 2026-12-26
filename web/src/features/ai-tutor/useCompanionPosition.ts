import { computed, ref } from 'vue'

/** Dock a launcher to either edge. CSS clamps its vertical position to the
 * usable viewport, including after a resize, zoom or orientation change. */
export function useCompanionPosition() {
  const left = ref(false)
  const height = ref(0)
  const x = ref<number | null>(null)
  const style = computed(() => ({
    '--companion-y': height.value + 'dvh',
    left: x.value === null ? undefined : x.value + 'px',
    right: x.value === null ? undefined : 'auto',
  }))
  let drag: { id: number; x: number; y: number; dx: number; dy: number; width: number } | undefined
  let moved = false

  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return
    moved = false
    const el = event.currentTarget as HTMLElement
    const box = el.getBoundingClientRect()
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dx: box.left - event.clientX,
      dy: box.bottom - event.clientY,
      width: box.width,
    }
    el.setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return
    if (!moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return
    moved = true
    x.value = Math.max(0, Math.min(window.innerWidth - drag.width, event.clientX + drag.dx))
    height.value = Math.max(
      0,
      Math.min(100, 100 * (1 - (event.clientY + drag.dy) / window.innerHeight)),
    )
  }
  function end(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    if (x.value !== null) left.value = x.value + drag.width / 2 < window.innerWidth / 2
    x.value = null
    drag = undefined
  }
  function reposition(event: KeyboardEvent) {
    if (!event.key.startsWith('Arrow')) return
    const el = event.currentTarget as HTMLElement
    const bottom = window.innerHeight - el.getBoundingClientRect().bottom
    switch (event.key) {
      case 'ArrowLeft':
        left.value = true
        break
      case 'ArrowRight':
        left.value = false
        break
      case 'ArrowUp':
        height.value = Math.min(100, ((bottom + 56) * 100) / window.innerHeight)
        break
      case 'ArrowDown':
        height.value = Math.max(0, ((bottom - 56) * 100) / window.innerHeight)
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  function isClick(event: MouseEvent) {
    return !moved || event.detail === 0
  }
  return { left, style, start, move, end, reposition, isClick }
}
