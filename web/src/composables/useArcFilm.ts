import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { nextShot, paintArc, type Shot } from '@/components/experience/arcFilm'

const HOLD = 6
const TRANSITION = 2.4

/** One still, one decoded successor and a transparent light layer.
 * The refraction plate samples the still only between transitions. */
export function useArcFilm(dark: () => boolean, active: () => boolean) {
  const shot = ref<Shot>('petal')
  const canvas = ref<HTMLCanvasElement | null>(null)
  const paused = ref(false)
  const reduced = ref(false)
  const visible = ref(false)
  const crossing = ref(false)
  const src = (name: Shot) =>
    `${import.meta.env.BASE_URL}images/arc/${name}-${dark() ? 'dark' : 'light'}.webp`
  const wallpaper = computed(() => src(shot.value))
  const running = computed(() => visible.value && active() && !paused.value && !reduced.value)
  const media = window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
  let frame = 0
  let lastTime = 0
  let seconds = 0
  let elapsed = 0
  let pending: HTMLImageElement | null = null
  let ready = false

  function reset() {
    pending = null
    elapsed = 0
    ready = false
    crossing.value = false
    const layer = canvas.value
    layer?.getContext('2d')?.clearRect(0, 0, layer.width, layer.height)
  }

  function choose(name: Shot) {
    reset()
    shot.value = name
  }

  // Decode off-screen. A slow network holds the current composition.
  function prepare() {
    const image = new Image()
    pending = image
    image.src = src(nextShot(shot.value))
    image.decode().then(() => {
      if (pending === image) ready = true
    }).catch(() => {
      if (pending !== image) return
      reset()
      paused.value = true
    })
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick)
    if (now - lastTime < 1000 / 25) return
    const delta = Math.min((now - lastTime) / 1000, 0.1)
    lastTime = now
    seconds += delta
    elapsed += delta
    if (!pending && elapsed >= 1.5) prepare()
    if (!ready) elapsed = Math.min(HOLD, elapsed)
    const t = Math.max(0, (elapsed - HOLD) / TRANSITION)
    if (t >= 1) {
      choose(nextShot(shot.value))
      return
    }
    crossing.value = t > 0
    const ctx = canvas.value?.getContext('2d')
    if (ctx) paintArc(ctx, shot.value, dark(), seconds, t * t * (3 - 2 * t), pending ?? undefined)
  }

  function updateMotion() {
    reduced.value = media.matches
    if (media.matches) reset()
  }

  function updateVisibility() {
    visible.value = !document.hidden
  }

  watch(dark, reset, { flush: 'sync' })
  watch(running, (play) => {
    cancelAnimationFrame(frame)
    if (play) {
      lastTime = performance.now()
      frame = requestAnimationFrame(tick)
    }
  })

  onMounted(() => {
    updateMotion()
    updateVisibility()
    media.addEventListener('change', updateMotion)
    document.addEventListener('visibilitychange', updateVisibility)
  })

  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    pending = null
    media.removeEventListener('change', updateMotion)
    document.removeEventListener('visibilitychange', updateVisibility)
  })

  return { wallpaper, canvas, shot, paused, reduced, crossing, choose }
}
