// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { paintArc } from '@/components/experience/arcFilm'
import { useArcFilm } from '../useArcFilm'

vi.mock('@/components/experience/arcFilm', async (original) => ({
  ...(await original<typeof import('@/components/experience/arcFilm')>()),
  paintArc: vi.fn(),
}))

let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  unmount = undefined
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function mountFilm() {
  const dark = ref(false)
  const active = ref(true)
  const media = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', () => media)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const clearRect = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ clearRect } as unknown as CanvasRenderingContext2D)

  // Decode and the frame clock advance independently, as on a slow connection.
  const images: Array<{ src: string; resolve: () => void; reject: () => void }> = []
  vi.stubGlobal('Image', class {
    src = ''
    decode() {
      return new Promise<void>((resolve, reject) => images.push({ src: this.src, resolve, reject }))
    }
  })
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
    for (let remaining = ms; remaining > 0; remaining -= 50) {
      now += 50
      const callbacks = [...frames.values()]
      frames.clear()
      for (const cb of callbacks) cb(now)
    }
  }

  let film!: ReturnType<typeof useArcFilm>
  const app = createApp({
    setup() {
      film = useArcFilm(() => dark.value, () => active.value)
      return () => h('canvas', { ref: film.canvas })
    },
  })
  app.mount(document.createElement('div'))
  unmount = () => app.unmount()
  await nextTick()
  return { film, advance, frames, dark, active, hidden, media, clearRect, images }
}

describe('useArcFilm', () => {
  it('holds the current image until the successor decodes, then advances once', async () => {
    const { film, images, advance } = await mountFilm()
    advance(12000)
    expect(images).toHaveLength(1)
    expect(images[0]!.src).toMatch(/paper-light\.webp$/)
    expect(film.wallpaper.value).toMatch(/petal-light\.webp$/)
    expect(film.crossing.value).toBe(false)
    images[0]!.resolve()
    await nextTick()
    advance(400)
    expect(film.crossing.value).toBe(true)
    advance(2200)
    expect(film.crossing.value).toBe(false)
    expect(film.shot.value).toBe('paper')
  })

  it('resets on a theme change and ignores the previous theme’s late decode', async () => {
    const { film, advance, images, dark, clearRect } = await mountFilm()
    advance(4000)
    dark.value = true
    expect(clearRect).toHaveBeenCalled()
    expect(film.wallpaper.value).toMatch(/petal-dark\.webp$/)
    advance(2000)
    expect(images[1]!.src).toMatch(/paper-dark\.webp$/)
    images[0]!.resolve()
    await nextTick()
    advance(8000)
    expect(film.crossing.value).toBe(false)
    expect(film.shot.value).toBe('petal')
    images[1]!.resolve()
    await nextTick()
    advance(3000)
    expect(film.shot.value).toBe('paper')
  })

  it('freezes playback while paused, resumes in place and stops completely on unmount', async () => {
    const { film, advance, images, frames } = await mountFilm()
    advance(5000)
    images[0]!.resolve()
    film.paused.value = true
    await nextTick()
    vi.mocked(paintArc).mockClear()
    advance(15000)
    expect(paintArc).not.toHaveBeenCalled()
    film.paused.value = false
    await nextTick()
    advance(1300)
    expect(film.crossing.value).toBe(true)
    expect(paintArc).toHaveBeenCalled()
    unmount!()
    unmount = undefined
    expect(frames.size).toBe(0)
  })

  it('gates rendering on visibility, gallery activity and reduced motion', async () => {
    const { hidden, active, media, frames, film } = await mountFilm()
    active.value = false
    await nextTick()
    expect(frames.size).toBe(0)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    active.value = true
    await nextTick()
    expect(frames.size).toBe(0)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(frames.size).toBe(1)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    await nextTick()
    expect(film.reduced.value).toBe(true)
    expect(frames.size).toBe(0)
  })

  it('keeps a selected still when the next image fails to decode', async () => {
    const { film, advance, images, frames } = await mountFilm()
    film.choose('glass')
    advance(2000)
    expect(images[0]!.src).toMatch(/petal-light\.webp$/)
    images[0]!.reject()
    await Promise.resolve()
    await Promise.resolve()
    await nextTick()
    expect(film.shot.value).toBe('glass')
    expect(film.paused.value).toBe(true)
    expect(frames.size).toBe(0)
  })
})
