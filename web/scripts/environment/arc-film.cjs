// Offline print of the login sequence. Run with Node 24, @napi-rs/canvas and FFmpeg.
// node scripts/environment/arc-film.cjs output.mp4 [ffmpeg] [H.264 encoder] [film|light|dark]
const { createCanvas, loadImage } = require('@napi-rs/canvas')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')
const { paintArc, shots } = require('../../src/components/experience/arcFilm.ts')
const [output, ffmpeg = 'ffmpeg', encoder = 'libx264', mode = 'film'] = process.argv.slice(2)
const loop = mode !== 'film'
const W = 1920, H = 1080, rate = 24, beat = loop ? 8 : 4
const canvas = createCanvas(W, H)
const ctx = canvas.getContext('2d')
const overlay = createCanvas(W, H)
const glow = overlay.getContext('2d')
const smooth = n => {
  const u = Math.min(1, Math.max(0, n))
  return u * u * (3 - 2 * u)
}

function letterpress(line, font, tracking, y) {
  const chars = Array.from(line)
  ctx.font = font
  const widths = chars.map(c => ctx.measureText(c).width)
  let x = (W - widths.reduce((a, b) => a + b, 0) - (chars.length - 1) * tracking) / 2
  chars.forEach((c, i) => {
    ctx.fillText(c, x, y)
    x += widths[i] + tracking
  })
}

function frame(seq, t) {
  const i = Math.floor(t / beat)
  const local = t % beat
  const { shot, dark, image } = seq[i]
  const next = seq[i + 1] ?? (loop ? seq[0] : undefined)
  const duration = loop ? 2.4 : i === 3 ? 2.2 : 1.44
  const p = next ? smooth(1 + (local - beat) / duration) : 0
  ctx.drawImage(image, 0, 0, W, H)
  paintArc(glow, shot, dark, t, p, next?.image, next?.shot, next?.dark)
  ctx.drawImage(overlay, 0, 0)
  if (!loop && (i === 0 || !next)) {
    ctx.save()
    ctx.globalAlpha = smooth((local - 0.18) / 0.85) * smooth((beat - local - (next ? 1.02 : 0)) / 0.8)
    ctx.fillStyle = dark ? '#f0efff' : '#2b2842'
    letterpress(next ? '学习的弧度' : '11408 学习系统', '68px STSong, SimSun, serif', 15, 287)
    ctx.globalAlpha *= 0.84
    letterpress('THE ARC OF LEARNING', '18px Arial, sans-serif', 6, 348)
    ctx.restore()
  }
}

async function render() {
  if (!output) throw Error('Provide an MP4 output path')
  if (!['film', 'light', 'dark'].includes(mode)) throw Error('Expected film, light or dark')
  const order = loop ? shots : shots.concat([...shots].reverse())
  const seq = await Promise.all(order.map(async (shot, i) => {
    const dark = loop ? mode === 'dark' : i >= shots.length
    const file = shot + (dark ? '-dark' : '-light') + '.webp'
    const image = await loadImage(path.join(__dirname, '../../public/images/arc', file))
    return { shot, dark, image }
  }))
  const processVideo = spawn(ffmpeg, [
    '-v', 'error', '-n', '-f', 'rawvideo', '-pixel_format', 'rgba', '-s', W + 'x' + H,
    '-framerate', String(rate), '-i', 'pipe:0', '-an', '-pix_fmt', 'yuv420p',
    '-c:v', encoder, '-b:v', '12M', '-movflags', '+faststart', output,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] })
  const closed = once(processVideo, 'close')
  const input = processVideo.stdin
  const count = seq.length * beat * rate
  // Place the file boundary in the still petal shot, between adjacent frames.
  const start = loop ? 2 * rate : 0
  for (let j = 0; j < count; j++) {
    frame(seq, ((j + start) % count) / rate)
    if (!input.write(Buffer.from(canvas.data()))) await once(input, 'drain')
  }
  input.end()
  const [code] = await closed
  if (code) throw Error('FFmpeg exited ' + code)
}
render().catch(error => { console.error(error); process.exitCode = 1 })
