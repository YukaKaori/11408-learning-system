import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MATERIAL_BACKDROPS, MATERIAL_PRESETS } from '../../components/experience/materials'
import { MATERIAL_SURFACES } from '../../components/experience/__tests__/materialSurfaces'

/**
 * Liquid Material token contract (Phase 17.2 Phase B/C).
 *
 * Phase B moved the optical dials out of three sets of hand-typed numbers into
 * canonical `--material-*` tokens bundled as named presets. Phase C tagged each
 * surface with `material="…"` and deleted the inline values.
 *
 * `SHIPPED` below is the golden baseline: the exact dial values the three
 * surfaces carried before the migration, captured from their source in Phase B
 * and asserted equal to the presets then. It is what proves the migration moved
 * no pixels, and it stays as the regression guard — retuning any token fails
 * here and names the slab that would have moved.
 *
 * Changing a `SHIPPED` value is a deliberate visual change to a shipped
 * surface. It is never the way to make this test pass.
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))

const read = (path: string) => readFileSync(`${SRC}/${path}`, 'utf8')

/** The six ambient dials GlassSurface reads from its caller's cascade. */
const DIALS = ['density', 'tint', 'depth', 'fresnel', 'edge-glow', 'inner-glow'] as const
type Dial = (typeof DIALS)[number]

/** The pre-migration values of every shipped slab. See the docblock. */
const SHIPPED: Record<string, Record<Dial, string>> = {
  chrome: {
    density: '0.16',
    tint: 'light-dark(rgb(24 26 36), rgb(13 15 24))',
    depth: '1',
    fresnel: '1',
    'edge-glow': '0.85',
    'inner-glow': '0.65',
  },
  hero: {
    density: '0.34',
    tint: 'light-dark(rgb(17 18 24), rgb(7 9 15))',
    depth: '1',
    fresnel: '1',
    'edge-glow': '0.68',
    // The login card never declared this — the preset must reproduce
    // GlassSurface's own fallback, not a number someone liked.
    'inner-glow': '0.55',
  },
  floating: {
    // .62 until 2026-10-23: over the dark theme's page a white heading under
    // the note toolbar brought its dusk labels to 3.65 : 1 (worst 5 % of
    // pixels); .78 measured 5.7 there (`docs/liquid-material-global-reassessment.md` §26)
    density: '0.78',
    tint: 'light-dark(rgb(12 13 19), rgb(7 8 14))',
    depth: '1',
    fresnel: '1',
    'edge-glow': '0.7',
    'inner-glow': '0.5',
  },
}

/**
 * Recipe file → the preset it declares, derived from the one registry since
 * Phase B5 so this file and the budget guard cannot disagree. The two dock
 * instances share a recipe and a rank, so the map has one entry per *file* —
 * which is what the assertions below read (they inspect source, not surfaces).
 */
const SURFACES: Record<string, string> = Object.fromEntries(
  MATERIAL_SURFACES.map((surface) => [surface.recipe, surface.preset]),
)

/** Declarations of `--glass-<dial>: value;` in a block, last one winning. */
function declaredDials(source: string): Partial<Record<Dial, string>> {
  const found: Partial<Record<Dial, string>> = {}
  for (const dial of DIALS) {
    const matches = [...source.matchAll(new RegExp(`--glass-${dial}:\\s*([^;]+);`, 'g'))]
    if (matches.length > 0) found[dial] = matches[matches.length - 1][1].trim()
  }
  return found
}

/** The body of a `[data-material='<name>']` rule in glass.css. */
function presetBlock(source: string, name: string): string {
  const match = source.match(new RegExp(`\\[data-material='${name}'\\]\\s*\\{([^}]*)\\}`))
  if (!match) throw new Error(`no [data-material='${name}'] preset in glass.css`)
  return match[1]
}

/** Resolve one level of `var(--material-…)` against the token layer. */
function resolveToken(tokens: string, value: string): string {
  const reference = value.match(/^var\(\s*(--material-[\w-]+)\s*\)$/)
  if (!reference) return value
  const declaration = tokens.match(new RegExp(`${reference[1]}:\\s*([^;]+);`))
  if (!declaration) throw new Error(`${reference[1]} is referenced but never defined`)
  return declaration[1].trim()
}

describe('liquid material tokens', () => {
  const tokens = read('styles/tokens.css')
  const glass = read('styles/glass.css')

  it.each(Object.entries(SHIPPED))('the %s preset reproduces its shipped dials', (preset, want) => {
    const resolved = declaredDials(presetBlock(glass, preset))

    for (const dial of DIALS) {
      expect(resolveToken(tokens, resolved[dial] ?? ''), `--glass-${dial} on ${preset}`).toBe(
        want[dial],
      )
    }
  })

  it('every preset dial is token-sourced, never a literal', () => {
    for (const preset of MATERIAL_PRESETS) {
      for (const [dial, value] of Object.entries(declaredDials(presetBlock(glass, preset)))) {
        expect(value, `--glass-${dial} on ${preset}`).toMatch(/^var\(--material-[\w-]+\)$/)
      }
    }
  })

  it('the presets cover exactly the ambient dials, and no per-frame state', () => {
    // Light position/strength/proximity must stay undriven so reduced-motion and
    // coarse-pointer users keep the zero-by-construction frozen light.
    for (const preset of MATERIAL_PRESETS) {
      const block = presetBlock(glass, preset)
      expect(Object.keys(declaredDials(block)).sort()).toEqual([...DIALS].sort())
      expect(block).not.toMatch(/--glass-(light-|proximity)/)
    }
  })

  it('glass.css defines exactly the presets the type union declares', () => {
    const defined = [...glass.matchAll(/\[data-material='([\w-]+)'\]/g)].map((m) => m[1]).sort()

    expect([...new Set(defined)]).toEqual([...MATERIAL_PRESETS].sort())
  })

  it('the two Apple variants resolve to the shipped densities', () => {
    const density = (name: string) => resolveToken(tokens, `var(--material-density-${name})`)

    // Clear = the stage supplies the dimming; Regular = the material does.
    expect(density('clear')).toBe('0.16') // dock, over its dark stage
    expect(density('clear-stage')).toBe('0.34') // login, stage-tuned for brighter art
    expect(density('regular')).toBe('0.78') // toolbar, over arbitrary note content
  })

  it('every glass surface declares a valid material — no anonymous glass', () => {
    for (const [file, preset] of Object.entries(SURFACES)) {
      const declared = read(file).match(/\smaterial="([\w-]+)"/)

      expect(declared?.[1], `${file} must declare its material`).toBe(preset)
      expect(MATERIAL_PRESETS).toContain(declared?.[1] as (typeof MATERIAL_PRESETS)[number])
    }
  })

  it('no surface hand-types an optical dial any more', () => {
    for (const file of Object.keys(SURFACES)) {
      expect(declaredDials(read(file)), `${file} must inherit its optics`).toEqual({})
    }
  })

  // ---- Phase B1: the radius family and the tier dials -----------------------

  it('every preset sets --glass-radius from its own --material-radius token', () => {
    for (const preset of MATERIAL_PRESETS) {
      const block = presetBlock(glass, preset)
      expect(block).toContain(`--glass-radius: var(--material-radius-${preset});`)
    }
  })

  it('the material radii and the primitive inset are the shipped geometry', () => {
    const value = (name: string) => resolveToken(tokens, `var(${name})`)
    expect(value('--material-radius-chrome')).toBe('30px')
    expect(value('--material-radius-hero')).toBe('28px')
    expect(value('--material-radius-floating')).toBe('16px')
    expect(value('--material-inset')).toBe('0.5rem')
  })

  it('no surface hand-types a border-radius on the primitive — the recipe owns it', () => {
    for (const file of Object.keys(SURFACES)) {
      expect(read(file), `${file} must inherit its radius`).not.toMatch(/<GlassSurface[^>]*:border-radius=/s)
    }
  })

  it('the primitive pads its content with --material-inset', () => {
    const primitive = read('components/experience/GlassSurface.vue')
    expect(primitive).toMatch(/\.glass-surface__content \{[^}]*padding: var\(--material-inset\)/)
  })

  it('the chrome control radius is authored once as max(radius − inset − row padding, --radius-md) = 14px', () => {
    const declaration = tokens.match(/--material-radius-chrome-control:\s*([^;]+);/)?.[1].replace(/\s+/g, ' ')
    expect(declaration).toBe(
      'max( calc(var(--material-radius-chrome) - var(--material-inset) - var(--space-2)), var(--radius-md) )',
    )
    // resolve it by hand: 30px − 8px − 8px = 14px, above the 8px floor
    const px = (name: string) => {
      const raw = tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? ''
      return raw.endsWith('rem') ? parseFloat(raw) * 16 : parseFloat(raw)
    }
    const derived = Math.max(
      px('--material-radius-chrome') - px('--material-inset') - px('--space-2'),
      px('--radius-md'),
    )
    expect(derived).toBe(14)
    expect(read('components/experience/GlassDock.vue')).toContain(
      'border-radius: var(--material-radius-chrome-control);',
    )
  })

  it('the non-refracting tiers read their two dials from tokens', () => {
    const value = (name: string) => resolveToken(tokens, `var(${name})`)
    expect(value('--material-diffusion')).toBe('10px')
    expect(parseFloat(value('--material-density-dense-floor'))).toBeGreaterThan(0.5)
    expect(parseFloat(value('--material-density-dense-floor'))).toBeLessThan(1)
  })

  it('the targeted material literals moved into tokens', () => {
    expect(read('components/experience/GlassDock.vue')).not.toMatch(/rgba\(/)
    expect(read('features/notes/editor/NoteSelectionToolbar.vue')).not.toMatch(/rgba\(/)
    expect(read('features/notes/editor/WikiLinkSuggestions.vue')).not.toMatch(/rgba\(|#[0-9a-f]{3,8}\b|oklch\(/i)
    expect(read('components/experience/GlassSurface.vue')).not.toMatch(/#0(07aff|a84ff)/)
    expect(read('views/LoginView.vue')).not.toContain('rgba(228, 226, 240, 0.38)')
    // the colophon's dusk token left with the dusk room; it reads the daylight ink
    expect(tokens).not.toContain('--environment-stage-text:')
    expect(read('views/LoginView.vue')).toMatch(/\.stage-colophon \{[^}]*color: var\(--landing-ink\);/)
    expect(glass).toContain('--on-glass-halo:')
    expect(glass).toContain('--on-glass-inset-bg:')
  })

  // ---- Phase B4: the declared backdrop (theme ≠ backdrop) -------------------

  /** Every .vue/.css/.ts file under src/, relative, tests excluded. */
  function sourceFiles(dir = SRC, prefix = ''): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = `${dir}/${name}`
      const rel = prefix ? `${prefix}/${name}` : name
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path, rel)
      return /\.(vue|css|ts)$/.test(name) ? [rel] : []
    })
  }

  /** The stages that host glass, and where their declaration comes from. */
  const STAGES = {
    'views/LoginView.vue': 'authored per gallery',
    'layouts/AppLayout.vue': 'derived from the theme',
    'views/WelcomeView.vue': 'companion follows the theme',
    'features/papers/PaperExamView.vue': 'exam controls follow the paper theme',
  } as const

  /**
   * The Product-room ink flip, moved byte-for-byte out of LoginView — with two
   * measured changes since: Phase B5.3 raised the dim step .6 → .7, because the
   * app dock's idle labels read 3.7:1 over the light shell (AA needs 4.5); the
   * daylight sign-in room (2026-10-21) raised it to .8 and added a near halo,
   * because over a picture behind clear glass .7 read 4.5:1 at best and 3.3:1
   * on phones (`docs/liquid-material-global-reassessment.md`, the record).
   */
  const LIGHT_INK = {
    '--on-glass-text': 'rgba(33, 28, 68, 0.92)',
    '--on-glass-text-dim': 'rgba(33, 28, 68, 0.8)',
    '--on-glass-text-faint': 'rgba(33, 28, 68, 0.4)',
    '--on-glass-halo': 'rgba(255, 255, 255, 0.7)',
    '--on-glass-halo-near': 'color-mix(in oklch, white 85%, transparent)',
    '--on-glass-halo-active': 'rgba(120, 90, 255, 0.4)',
    '--on-glass-indicator-pool': 'rgba(33, 28, 68, 0.1)',
    '--on-glass-indicator-rim': 'rgba(33, 28, 68, 0.14)',
    '--on-glass-indicator-lip': 'rgba(255, 255, 255, 0.5)',
    '--on-glass-indicator-press': 'rgba(33, 28, 68, 0.08)',
  }

  const block = (source: string, selector: string) => {
    const escaped = selector.replace(/[[\]().*+?^$|\\]/g, '\\$&')
    const match = source.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))
    if (!match) throw new Error(`no ${selector} rule`)
    return match[1]
  }

  it('the undeclared backdrop follows the theme', () => {
    const root = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf('html.dark {'))
    const dark = tokens.slice(tokens.indexOf('html.dark {'))
    expect(root).toMatch(/--material-backdrop:\s*light;/)
    expect(dark).toMatch(/--material-backdrop:\s*dark;/)
  })

  it('each declared backdrop sets the token, and glass.css declares exactly the typed values', () => {
    for (const backdrop of MATERIAL_BACKDROPS) {
      expect(block(glass, `[data-material-backdrop='${backdrop}']`).trim()).toBe(
        `--material-backdrop: ${backdrop};`,
      )
    }
    const declared = [...glass.matchAll(/\[data-material-backdrop='([\w-]+)'\]/g)].map((m) => m[1])
    expect([...new Set(declared)].sort()).toEqual([...MATERIAL_BACKDROPS].sort())
  })

  it('the primitive resolves its light-dark() pairs against the backdrop, not the theme', () => {
    expect(read('components/experience/GlassSurface.vue')).toMatch(
      /\.glass-surface \{[^}]*color-scheme: var\(--material-backdrop\);/,
    )
  })

  it('and spells each declared backdrop out as a literal scheme — a built app flips light-dark() only on a literal', () => {
    // 2026-10-23: the production minifier rewrites light-dark() as
    // `var(--lightningcss-light, A) var(--lightningcss-dark, B)` and sets those
    // switches only beside a literal `color-scheme`; through the variable alone, a
    // slab on a declared light stage drew the dark theme's pairs in a built app
    // (the development server serves light-dark() natively and was never wrong)
    const primitive = read('components/experience/GlassSurface.vue')
    for (const backdrop of MATERIAL_BACKDROPS) {
      expect(primitive).toMatch(
        new RegExp(`\\[data-material-backdrop='${backdrop}'\\] \\.glass-surface \\{\\s*color-scheme: ${backdrop};\\s*\\}`),
      )
    }
  })

  it('nothing else sets color-scheme — the theme and the primitive are its only owners', () => {
    const owners = sourceFiles().filter((file) => /(^|[\s;{])color-scheme\s*:/.test(read(file)))
    expect(owners.sort()).toEqual(['components/experience/GlassSurface.vue', 'styles/tokens.css'])
  })

  it('every stage that hosts glass declares its backdrop', () => {
    for (const file of Object.keys(STAGES)) {
      expect(read(file), file).toMatch(/:data-material-backdrop="/)
    }
    // Only the login wallpaper can be dark. The two galleries stay light.
    expect(read('views/LoginView.vue')).toContain("gallery.value === 'login' && appStore.isDark ? 'dark' : 'light'")
    // the shell: its content is its backdrop, and its content follows the theme
    expect(read('layouts/AppLayout.vue')).toContain(`appStore.isDark ? 'dark' : 'light'`)
  })

  /**
   * The Clear ranks' ink flip — gated off tier C since Phase B5.3, shared by
   * the hero since the sign-in room became a daylight room (2026-10-21).
   */
  const INK_FLIP_CHROME = `html:not([data-glass-tier='dense']) [data-material-backdrop='light'] [data-material='chrome'] .glass-material`
  const INK_FLIP_HERO = `html:not([data-glass-tier='dense']) [data-material-backdrop='light'] [data-material='hero'] .glass-material`
  const INK_FLIP = `${INK_FLIP_CHROME},\n${INK_FLIP_HERO}`

  it('L-A: the light backdrop moves the shipped ink flip — values unchanged, the two Clear ranks only', () => {
    const ink = block(glass, INK_FLIP)
    const declared = Object.fromEntries(
      [...ink.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]),
    )
    expect(declared).toEqual(LIGHT_INK)
    // the Regular toolbar (and the link popover) keep their dusk labels on
    // their own dense body whatever the backdrop
    expect(glass).not.toMatch(/\[data-material-backdrop='light'\] \[data-material='floating'\] \.glass-material/)
  })

  // ---- Phase B5.3: the light-backdrop optics (decision L-A) -----------------

  /** Every rule whose selector names the light backdrop, as [selector, body]. */
  const lightRules = () =>
    [...glass.matchAll(/(?:^|\n)([^{}\n]*\[data-material-backdrop='light'\][^{}\n]*)\{([^}]*)\}/g)].map(
      (m) => [m[1]!.trim(), m[2]!] as const,
    )
  const dialsOf = (body: string) =>
    Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]!.trim()]))

  it('B5.3: exactly the measured light-backdrop optics ride on the declaration', () => {
    const optics = Object.fromEntries(
      lightRules()
        // optics only: the token remaps and the control skins on the slab are
        // checked on their own below
        .filter(([selector]) => !/\.glass-(material|check)/.test(selector) && selector !== `[data-material-backdrop='light']`)
        .map(([selector, body]) => [selector, dialsOf(body)]),
    )
    expect(optics).toEqual({
      // a clear slab on paper reads by a darker edge — only while it transmits
      [`html:not([data-glass-tier='dense']) [data-material-backdrop='light'] [data-material='chrome']`]: {
        '--glass-rim-polarity': '1',
      },
      // the daylight sign-in room (2026-10-21): the hero reads like the dock
      // beside it — ink rims, and the Clear density instead of its stage smoke
      [`html:not([data-glass-tier='dense']) [data-material-backdrop='light'] [data-material='hero']`]: {
        '--glass-density': 'var(--material-density-clear)',
        '--glass-rim-polarity': '1',
      },
      // the Regular body rises to dark smoke under its dusk labels
      [`[data-material-backdrop='light'] [data-material='floating']`]: {
        '--glass-density': 'var(--material-density-regular-light)',
      },
      // tier C over a bright page starts from a higher floor
      [`html[data-glass-tier='dense'] [data-material-backdrop='light']`]: {
        '--material-density-dense-floor': 'var(--material-density-dense-floor-light)',
      },
    })
  })

  it('B5.3: the measured values — the dock keeps .16, the toolbar rises, the dense floor rises', () => {
    const value = (name: string) => resolveToken(tokens, `var(${name})`)
    // the Clear dock's density is untouched by the light backdrop: its labels
    // are ink, and the scroll edge — not smoke — is what it needed
    expect(lightRules().some(([selector, body]) => selector.includes(`'chrome'`) && /--glass-density/.test(body))).toBe(false)
    expect(value('--material-density-clear')).toBe('0.16')
    // the Regular body over white paper: denser than over a dark page, short of opaque
    const regularLight = parseFloat(value('--material-density-regular-light'))
    expect(regularLight).toBe(0.86)
    expect(regularLight).toBeGreaterThan(parseFloat(value('--material-density-regular')))
    // tier C keeps rank order on a bright page: chrome < floating, both short of opaque
    const floor = parseFloat(value('--material-density-dense-floor-light'))
    expect(floor).toBeGreaterThan(parseFloat(value('--material-density-dense-floor')))
    const dense = (density: number) => floor + (1 - floor) * density
    expect(dense(0.16)).toBeLessThan(dense(regularLight))
    expect(dense(regularLight)).toBeLessThan(1)
  })

  it('B5.3: the rim ink is derived in OKLCH, and nothing per-frame rides on a backdrop', () => {
    expect(tokens).toMatch(/--material-rim-ink:\s*oklch\(0\.22 0\.018 275\);/)
    // no backdrop rule *sets* per-frame state (a control skin may read the
    // light, as every skin does — its moving reflection)
    for (const [selector, body] of lightRules()) {
      expect(body, selector).not.toMatch(/--glass-(light-|proximity|press|focus)[\w-]*\s*:/)
    }
  })

  // ---- The daylight sign-in room (2026-10-21) -------------------------------

  /** Every rule of glass.css as [selector, body], comments stripped, whitespace collapsed. */
  const cssRules = () =>
    [...glass.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(
      (m) => [m[1]!.trim().replace(/\s+/g, ' '), m[2]!] as const,
    )

  /** The hero's own rules under a light backdrop — not the ink flip it shares with the dock. */
  const heroLightRules = () =>
    cssRules().filter(
      ([selector]) =>
        selector.includes(`[data-material-backdrop='light'] [data-material='hero']`) &&
        !selector.includes(`[data-material='chrome']`),
    )
  const heroRule = (selector: string) => heroLightRules().find(([s]) => s === selector)?.[1] ?? ''

  it('daylight: the hero keeps rank on a light stage — the dock’s density, never below it, and only while it transmits', () => {
    const value = (name: string) => resolveToken(tokens, `var(${name})`)
    const optics = heroRule(`html:not([data-glass-tier='dense']) [data-material-backdrop='light'] [data-material='hero']`)
    expect(dialsOf(optics)).toEqual({
      '--glass-density': 'var(--material-density-clear)',
      '--glass-rim-polarity': '1',
    })
    // equal to the chrome rank's: adaptation moves the scale, never the order
    expect(parseFloat(value('--material-density-clear'))).toBeLessThanOrEqual(
      parseFloat(value('--material-density-clear-stage')),
    )
    // every hero rule on a light backdrop is gated off tier C, where the slab is
    // smoke and its dusk palette and skins are the legible ones
    expect(heroLightRules().length).toBeGreaterThan(4)
    for (const [selector] of heroLightRules()) {
      expect(selector).toMatch(/^html:not\(\[data-glass-tier='dense'\]\) /)
    }
  })

  it('daylight: the hero’s remap and skins invent no colour — every value comes from a token', () => {
    for (const [selector, body] of heroLightRules()) {
      expect(body, selector).not.toMatch(/rgba?\(|#[0-9a-f]{3,8}\b|oklch\(/i)
    }
    const remap = dialsOf(heroRule(INK_FLIP_HERO))
    // the brand takes the daylight ladder's ink step, the error line its danger twin
    expect(remap['--color-primary']).toBe('var(--landing-accent-ink)')
    expect(remap['--color-danger']).toBe('var(--material-danger-ink)')
    // the ring in the rim ink, like the dock's: the brand ink step read 2.8–3.0 : 1
    // at some stage shapes, the rim ink ≥ 7.2 at all (2026-10-23)
    expect(remap['--color-focus-ring']).toBe('var(--material-rim-ink)')
    // .49 / .173 until 2026-10-23: measured bare behind the line it read 3.1–4.4 : 1
    // across stage shapes; this step reads ≥ 4.6 at the deepest backdrop it crosses
    // (an upright tablet, the "forgot password" hint open above the line)
    expect(tokens).toMatch(/--material-danger-ink:\s*oklch\(0\.375 0\.13 27\.3\);/)
  })

  it('B5.3: the primitive reads the rim polarity with an inert default — exactly its shipped rims at 0', () => {
    const primitive = read('components/experience/GlassSurface.vue')
    // the three rim layers each fade their light rim by (1 − polarity) …
    expect(primitive.match(/\(1 - var\(--glass-rim-polarity, 0\)\)/g)).toHaveLength(4)
    // … and draw the ink rim at polarity × alpha, transparent at the default 0
    expect(primitive.match(/var\(--material-rim-ink\) calc\([^;]*var\(--glass-rim-polarity, 0\)/g)).toHaveLength(3)
    // the specular top lip is never part of the flip
    expect(primitive).toContain('inset 0 1px 0 light-dark(rgba(255, 255, 255, 0.5), rgba(216, 210, 255, 0.32))')
    // no call site may set the polarity — the preset layer owns it
    for (const file of Object.keys(SURFACES)) {
      expect(read(file), file).not.toContain('--glass-rim-polarity')
    }
  })

  it('B5.3: tier A refracts in one pass over a light backdrop, three channels over a dark one', () => {
    const primitive = read('components/experience/GlassSurface.vue')
    expect(primitive).toMatch(
      /html\[data-glass-tier='refract'\] \.glass-surface \{\s*backdrop-filter: var\(--filter-id\) /,
    )
    expect(primitive).toMatch(
      /html\[data-glass-tier='refract'\] \[data-material-backdrop='light'\] \.glass-surface \{\s*backdrop-filter: var\(--filter-id-mono\) /,
    )
    const filters = [...primitive.matchAll(/<filter\s[\s\S]*?<\/filter>/g)].map((m) => m[0])
    expect(filters).toHaveLength(2)
    const mono = filters.find((filter) => filter.includes(':id="monoFilterId"')) ?? ''
    expect(mono.match(/<feDisplacementMap/g)).toHaveLength(1)
    expect(mono).not.toContain('feColorMatrix')
    // both share the one map and the recipe's own output diffusion
    expect(mono).toContain(':href="displacementMap"')
    expect(mono).toContain(':stdDeviation="displace"')
    const chain = filters.find((filter) => filter.includes(':id="filterId"')) ?? ''
    expect(chain.match(/<feDisplacementMap/g)).toHaveLength(3)
  })

  it('the Regular rank refracts in one pass over every backdrop — the split turns text into colour', () => {
    // 2026-10-23: under the note toolbar a white heading came through the
    // three-channel split as orange, yellow and violet smears (chroma p99 50
    // against 22 in one pass); the Clear ranks keep their dispersion
    const primitive = read('components/experience/GlassSurface.vue')
    expect(primitive).toMatch(
      /html\[data-glass-tier='refract'\] \.glass-surface\[data-material='floating'\] \{\s*backdrop-filter: var\(--filter-id-mono\) /,
    )
    expect(primitive).not.toMatch(/\[data-material='(chrome|hero)'\] \{\s*backdrop-filter: var\(--filter-id-mono\)/)
  })

  // ---- Smoke: the brand as a fill, and the keyboard ring (2026-10-23) -------

  /** The body of the bare `.glass-material` rule — the dusk palette, comments stripped. */
  const dusk = () => cssRules().find(([selector]) => selector === '.glass-material')?.[1] ?? ''

  it('smoke: a brand fill under a white label takes the anchor’s steps, not the text steps', () => {
    // the pinned dusk steps are brand text; as a fill they read 4.0–4.4 : 1
    expect(dialsOf(dusk())).toMatchObject({
      '--color-primary': '#7b86e8',
      '--on-glass-brand-fill': 'var(--landing-accent)',
      '--on-glass-brand-fill-hover': 'var(--landing-accent)',
      '--on-glass-brand-fill-active': 'var(--landing-accent-ink)',
    })
    // every on-glass brand button paints from the fill steps, never from --color-primary*
    const button = cssRules().filter(([selector]) =>
      selector.startsWith('.glass-material.glass-material .app-button.variant-solid.tone-primary'),
    )
    expect(button).toHaveLength(3)
    for (const [selector, body] of button) {
      expect(body, selector).toMatch(/var\(--on-glass-brand-fill(-hover|-active)?\)/)
      expect(body, selector).not.toMatch(/var\(--color-primary/)
    }
    // a clear slab over a bright room keeps its own ladder — its button is unchanged
    expect(dialsOf(heroRule(INK_FLIP_HERO))).toMatchObject({
      '--on-glass-brand-fill': 'var(--color-primary)',
      '--on-glass-brand-fill-hover': 'var(--color-primary-hover)',
      '--on-glass-brand-fill-active': 'var(--color-primary-active)',
    })
  })

  it('smoke: the keyboard ring is declared on the slab — a root-resolved ring was the page’s brand', () => {
    // the brand ladder's light step on smoke; the rim ink on both clear slabs over
    // a bright room — the dock (the brand anchor measured 1.6–2.3 : 1 there, the
    // rim ink ≥ 5.9) and the sign-in slab (its brand ink 2.8–3.0 at some shapes,
    // the rim ink ≥ 7.2)
    expect(dialsOf(dusk())['--color-focus-ring']).toBe('var(--landing-accent-soft)')
    const chromeRing = cssRules().find(([selector]) => selector === INK_FLIP_CHROME)?.[1] ?? ''
    expect(dialsOf(chromeRing)).toEqual({ '--color-focus-ring': 'var(--material-rim-ink)' })
    expect(dialsOf(heroRule(INK_FLIP_HERO))['--color-focus-ring']).toBe('var(--material-rim-ink)')
  })

  // ---- Phase B5.1: the app dock's authored geometry ------------------------

  /*
   * The dock's height is authored, not measured: nothing in the shell reads
   * layout to find out how much room the bar needs. These assertions pin the
   * arithmetic (`components.md` §7 — the primitive's own inset always
   * participates) and the 44px touch floor.
   */
  it('the app dock height is derived from the item, the row and the primitive inset', () => {
    const declaration = (name: string) =>
      tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].replace(/\s+/g, ' ').trim() ?? ''

    expect(declaration('--app-dock-height')).toBe(
      'calc( var(--app-dock-item) + 2 * var(--space-2) + 2 * var(--material-inset) )',
    )
    expect(declaration('--app-dock-space')).toBe(
      'calc( var(--app-dock-height) + var(--app-dock-gutter) + env(safe-area-inset-bottom, 0px) )',
    )

    const px = (name: string) => {
      const raw = tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? ''
      return raw.endsWith('rem') ? parseFloat(raw) * 16 : parseFloat(raw)
    }
    // 48 + 2x8 + 2x8 = 80px
    expect(px('--app-dock-item') + 2 * px('--space-2') + 2 * px('--material-inset')).toBe(80)
  })

  it('the dock item clears the 44px touch floor', () => {
    expect(parseFloat(tokens.match(/--app-dock-item:\s*([^;]+);/)?.[1] ?? '0')).toBeGreaterThanOrEqual(44)
  })

  it('the shell reserves exactly the dock space on its scroll container', () => {
    const layout = read('layouts/AppLayout.vue')
    expect(layout).toContain('padding-bottom: var(--app-dock-space);')
    expect(layout).toContain('scroll-padding-bottom: var(--app-dock-space);')
  })

  it('the app dock declares no optics of its own — still the chrome recipe', () => {
    const layout = read('layouts/AppLayout.vue')
    expect(layout).toMatch(/<GlassDock[\s\S]*?layout="stacked"/)
    // no dial, no preset, no material attribute at the host
    expect(declaredDials(layout)).toEqual({})
    expect(layout).not.toMatch(/\smaterial="/)
    // and no tinted rectangle behind the bar (`navigation.md` §7)
    expect(layout).not.toMatch(/\.app-dock(-anchor)?\s*\{[^}]*(background|box-shadow|border):/)
  })

  it('the stacked presentation moves layout only, never optics', () => {
    const dock = read('components/experience/GlassDock.vue')
    const stacked = [...dock.matchAll(/\.dock--stacked[^{]*\{([^}]*)\}/g)]
      .map((match) => match[1])
      .join('\n')

    expect(stacked.length).toBeGreaterThan(0)
    expect(stacked).not.toMatch(/--glass-|--material-(density|tint|depth|fresnel|edge|inner)/)
    expect(stacked).not.toMatch(/backdrop-filter|filter:/)
    // the concentric item radius is still the token, not a stacked override
    expect(stacked).not.toMatch(/border-radius/)
  })

  it('the private bright-room override is gone from LoginView', () => {
    const login = read('views/LoginView.vue')
    expect(login).not.toContain('is-on-light')
    expect(login).not.toMatch(/--on-glass-[\w-]+:/)
    expect(login).not.toMatch(/rgba\(33, 28, 68/)
  })
})
