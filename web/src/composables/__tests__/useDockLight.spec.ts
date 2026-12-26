// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useDockLight } from '../useDockLight'

const resting = { x: 50, y: 50, strength: 0 }
let unmount: (() => void) | undefined

afterEach(() => {
  unmount?.()
  unmount = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountDock(enabled = true) {
  const media = Object.assign(new EventTarget(), { matches: enabled })
  vi.stubGlobal('matchMedia', (query: string) => {
    const clauses = query.replace(/\s/g, '').split('and')
    expect(clauses).toEqual(expect.arrayContaining([
      '(hover:hover)',
      '(pointer:fine)',
      '(min-width:641px)',
      '(prefers-reduced-motion:no-preference)',
    ]))
    return media
  })

  // Drive animation frames without relying on the host's refresh rate or clock.
  let now = 0
  let id = 0
  const frames = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  function advance(ms: number) {
    for (let remaining = ms; remaining > 0; remaining -= 16) {
      now += 16
      const callbacks = [...frames.values()]
      frames.clear()
      for (const cb of callbacks) cb(now)
    }
  }

  // Place the dock away from the origin to distinguish local and viewport coordinates.
  const bounds = new DOMRect(180, 600, 400, 80)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(bounds)
  const frame = ref<HTMLElement | null>(null)
  const app = createApp({
    setup() {
      useDockLight(frame)
      return () => h('nav', { ref: frame })
    },
  })
  app.mount(document.createElement('div'))
  unmount = () => app.unmount()
  await nextTick()
  const el = frame.value!

  function pointer(type: string, x = 80, y = 25, pointerType = 'mouse') {
    el.dispatchEvent(new PointerEvent(type, {
      pointerType,
      clientX: bounds.left + (bounds.width * x) / 100,
      clientY: bounds.top + (bounds.height * y) / 100,
    }))
  }

  function read() {
    // Removing the inline overrides also restores the CSS defaults.
    const value = (key: string) => el.style.getPropertyValue(`--dock-light-${key}`).trim()
    const x = value('x') || '50%'
    const y = value('y') || '50%'
    expect(x).toMatch(/%$/)
    expect(y).toMatch(/%$/)
    return { x: parseFloat(x), y: parseFloat(y), strength: Number(value('strength')) }
  }

  return { pointer, advance, read, frames, media }
}

describe('useDockLight', () => {
  it('follows the mouse in dock coordinates with inertia and fades back to the centre', async () => {
    const { pointer, advance, read } = await mountDock()
    expect(read()).toEqual(resting)
    pointer('pointerenter')
    advance(5000)
    const lit = read()
    expect(lit.x).toBeCloseTo(80, 0)
    expect(lit.y).toBeCloseTo(25, 0)
    expect(lit.strength).toBeGreaterThan(0)

    pointer('pointermove', 20, 75)
    advance(48)
    const moving = read()
    expect(moving.x).toBeGreaterThan(20)
    expect(moving.x).toBeLessThan(lit.x)
    advance(5000)
    const moved = read()
    expect(moved.x).toBeCloseTo(20, 0)
    expect(moved.y).toBeCloseTo(75, 0)

    pointer('pointerleave')
    advance(80)
    const fading = read()
    expect(fading.strength).toBeGreaterThan(0)
    expect(fading.strength).toBeLessThan(moved.strength)
    expect(fading.x).toBeGreaterThan(moved.x)
    expect(fading.x).toBeLessThan(50)
    advance(10000)
    expect(read().x).toBeCloseTo(50, 0)
    expect(read().y).toBeCloseTo(50, 0)
    expect(read().strength).toBeCloseTo(0, 2)
  })

  it('returns to rest outside a captured drag and resumes on re-entry', async () => {
    const { pointer, advance, read, frames } = await mountDock()
    pointer('pointerenter')
    advance(800)
    expect(read().strength).toBe(1)
    pointer('pointermove', 85, -10)
    advance(80)
    expect(read().strength).toBeLessThan(1)
    advance(2000)
    expect(read()).toEqual(resting)
    expect(frames.size).toBe(0)
    pointer('pointermove', 65, 50)
    advance(800)
    expect(read()).toEqual({ x: 65, y: 50, strength: 1 })
  })

  it.each(['touch', 'pen'])('ignores %s input even on a desktop with a mouse', async (device) => {
    const { pointer, advance, read } = await mountDock()
    pointer('pointerenter', 80, 25, device)
    pointer('pointermove', 20, 75, device)
    advance(500)
    expect(read()).toEqual(resting)
  })

  it('stays static when disabled and responds to live media preference changes', async () => {
    const { pointer, advance, read, media } = await mountDock(false)
    pointer('pointerenter')
    pointer('pointermove')
    advance(500)
    expect(read()).toEqual(resting)

    media.matches = true
    media.dispatchEvent(new Event('change'))
    await nextTick()
    pointer('pointerenter')
    advance(500)
    expect(read().strength).toBeGreaterThan(0)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    await nextTick()
    advance(500)
    expect(read()).toEqual(resting)
  })

  it('cancels the pending frame and stops responding to the detached dock on unmount', async () => {
    const { pointer, advance, read, frames } = await mountDock()
    pointer('pointerenter')
    advance(48)
    unmount!()
    unmount = undefined
    expect(frames.size).toBe(0)
    const disposed = read()
    pointer('pointermove', 10, 90)
    pointer('pointerleave')
    pointer('pointerenter')
    advance(500)
    expect(frames.size).toBe(0)
    expect(read()).toEqual(disposed)
  })
})
