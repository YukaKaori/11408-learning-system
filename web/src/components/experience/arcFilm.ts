/** Match cut for 学习的弧度. All coordinates refer to the same 1672 × 941 camera. */
export const shots = ['petal', 'paper', 'porcelain', 'glass'] as const
export type Shot = (typeof shots)[number]

export function nextShot(shot: Shot): Shot {
  return shots[(shots.indexOf(shot) + 1) % shots.length]!
}

// The rim is sampled from the actual silhouettes at equal intervals across the frame.
// Interpolation lets the glint follow each subject without displacing the photographs.
const contours: Record<Shot, number[]> = {
  petal: [668, 555, 502, 458, 454, 481, 524, 593, 699],
  paper: [630, 540, 484, 454, 446, 467, 506, 577, 664],
  porcelain: [616, 532, 480, 454, 447, 464, 507, 577, 675],
  glass: [624, 544, 492, 460, 453, 467, 507, 569, 654],
}

const W = 1672
const H = 941
const tau = Math.PI * 2
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const ease = (v: number) => v * v * (3 - 2 * v)

export function crest(shot: Shot, x: number) {
  const points = contours[shot]
  const u = clamp(x / W) * 8
  const i = Math.min(7, Math.floor(u))
  const a = points[i]!
  const b = points[i + 1]!
  const before = points[i - 1] ?? 2 * a - b
  const after = points[i + 2] ?? 2 * b - a
  const t = u - i
  return a + (b - a) * ease(t) + 0.5 * t * (1 - t) * ((1 - t) * (b - before) - t * (after - a))
}

type Context = CanvasRenderingContext2D

function glow(ctx: Context, x: number, y: number, size: number, tint: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, size)
  g.addColorStop(0, 'white')
  g.addColorStop(0.13, tint)
  g.addColorStop(1, tint + '00')
  ctx.globalAlpha = alpha
  ctx.fillStyle = g
  ctx.fillRect(x - size, y - size, size * 2, size * 2)
}

// A thin band of the new landscape appears along the horizon, then spreads
// outwards into sky and foreground. Both shots retain a locked camera.
function reveal(ctx: Context, image: CanvasImageSource, progress: number) {
  const centerY = 2070
  const radius = centerY - 452
  const feather = 132
  const mask = ctx.createRadialGradient(810, centerY, 0, 810, centerY, 2700)
  const band = progress * (700 + feather) - feather
  const outer = band + feather
  const inner = Math.max(0, band)
  for (const delta of [-outer, -inner, inner, outer]) {
    const alpha = clamp((band + feather - Math.abs(delta)) / feather)
    mask.addColorStop((radius + delta) / 2700, 'rgba(0,0,0,' + alpha + ')')
  }
  ctx.fillStyle = mask
  ctx.fillRect(0, 0, W, H)
  ctx.globalCompositeOperation = 'source-in'
  ctx.drawImage(image, 0, 0, W, H)
}

function glint(ctx: Context, x: number, y: number, power: number, tint: string) {
  glow(ctx, x, y, 112, tint, power * 0.24)
  glow(ctx, x, y, 23, tint, power * 0.9)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1, 0.027)
  glow(ctx, 0, 0, 136, tint, power * 0.58)
  ctx.restore()
}

// One stable distribution, so a refresh or a transition never shuffles the dust.
const grains = Array.from({ length: 128 }, (_, i) => ({
  x: (i * 967) % W,
  y: ((i * 859) % 997) / 997,
  phase: i * 2.39996,
  depth: 0.25 + 0.75 * ((i * 137) % 113) / 113,
}))

function reflections(ctx: Context, shot: Shot, dark: boolean, seconds: number, fade: number) {
  const phase = seconds * tau / 8
  if (shot === 'porcelain' || shot === 'glass') {
    // One broad, moving softbox. Keep the bevel and the matte grain unobstructed.
    const matte = shot === 'porcelain'
    const x = W * (0.28 + 0.18 * Math.sin(phase))
    const y = crest(shot, x)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(matte ? 0.46 : Math.atan((crest(shot, x + 4) - crest(shot, x - 4)) / 8))
    ctx.scale(1, matte ? 0.55 : 0.08)
    const opacity = fade * (dark ? 0.052 : 0.12)
    glow(ctx, 0, 0, matte ? 790 : 480, matte ? '#ffe8d3' : '#c7ddff', opacity)
    ctx.restore()
    return
  }

  const tint = dark ? '#8ccfff' : '#ffc681'
  const pulse = 0.5 + 0.5 * Math.sin(phase)
  glint(ctx, 350, crest(shot, 350), (0.33 + 0.34 * pulse) * fade, tint)
  if (shot === 'petal') {
    // Point reflections on the photographed dew beads.
    for (const [x, y, offset] of [[176, 548, 0], [1126, 653, 2], [286, 688, 4]] as const) {
      const sparkle = Math.max(0, Math.sin(1.7 * seconds + offset)) ** 8
      glow(ctx, x, y, 15, tint, sparkle * fade * 0.85)
    }
  }
  for (const grain of grains) {
    const { x, y, depth, phase: p } = grain
    const rise = (1 + y - (seconds * depth / 22) % 1) % 1
    const px = x + Math.sin(p + seconds * 0.35) * depth * 26
    const py = crest(shot, x) + 28 - 415 * rise
    const twinkle = (0.5 + 0.5 * Math.sin(seconds * (0.7 + depth) + p)) ** 2
    const alpha = fade * Math.sin(Math.PI * rise) * twinkle * depth
    if (alpha < 0.04) continue
    const size = 2.2 * depth
    ctx.globalAlpha = alpha * (dark ? 0.77 : 0.9)
    ctx.fillStyle = '#ffedbf'
    ctx.beginPath()
    ctx.arc(px, py, size, 0, tau)
    ctx.fill()
    if (depth > 0.86) glow(ctx, px, py, size * 6, tint, alpha * 0.25)
  }
}

/** Paint a transparent overlay. Only the transition needs a second decoded image. */
export function paintArc(
  ctx: Context,
  shot: Shot,
  dark: boolean,
  seconds: number,
  progress: number,
  incoming?: CanvasImageSource,
  destination = nextShot(shot),
  destinationDark = dark,
) {
  ctx.save()
  ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.height / H, 0, 0)
  ctx.clearRect(0, 0, W, H)
  if (incoming && progress > 0) reveal(ctx, incoming, progress)

  ctx.globalCompositeOperation = 'lighter'
  // Fade out the old glints before the new subject emerges from the rim.
  if (progress < 0.5) reflections(ctx, shot, dark, seconds, 1 - ease(progress * 2))
  else reflections(ctx, destination, destinationDark, seconds, ease(progress * 2 - 1))

  // Keep the moving pinpoint confined to the dew-to-paper match cut.
  const dewToPaper =
    (shot === 'petal' && destination === 'paper') || (shot === 'paper' && destination === 'petal')
  if (progress > 0 && progress < 1 && dewToPaper) {
    const tint = dark ? '#8ccfff' : '#ffc681'
    const f = ease(progress)
    const x = W * f
    const power = Math.sin(Math.PI * progress)
    const rim = (at: number) => crest(shot, at) * (1 - f) + crest(destination, at) * f
    const line = ctx.createLinearGradient(x - 460, 0, x + 64, 0)
    line.addColorStop(0, 'transparent')
    line.addColorStop(0.78, tint)
    line.addColorStop(0.88, 'white')
    line.addColorStop(1, 'transparent')
    ctx.strokeStyle = line
    ctx.beginPath()
    for (let at = Math.max(0, x - 460); at <= x + 64; at += 4) ctx.lineTo(at, rim(at))
    for (const width of [16, 6, 1.8]) {
      ctx.lineWidth = width
      ctx.globalAlpha = power / width
      ctx.stroke()
    }
    glint(ctx, x, rim(x), power, tint)
  }
  ctx.restore()
}
