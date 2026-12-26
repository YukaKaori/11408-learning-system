import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MATERIAL_PRESETS } from '../materials'
import {
  MATERIAL_BUDGET,
  MATERIAL_CONCURRENCY_CEILING,
  MATERIAL_FORK_COUNT,
  MATERIAL_SURFACES,
} from './materialSurfaces'

/**
 * Material guard (Phase 16 Step 5 · extended by Phase 17.2 P0).
 *
 * The Optical Glass Design System allows exactly **one** material and exactly
 * **one** refracting primitive (`GlassSurface`). Phase 15 held the displacement
 * budget at 2 (login card + dock); Phase 16 raised it to **3** for the Notes
 * selection toolbar — and no further.
 *
 * Phase 17.2 P0 (`docs/liquid-material-migration.md`) found the original guard
 * rationed the *good* material while being blind to the *bad* one: a legacy
 * glassmorphism family (`--glass-bg/border/blur/highlight` + `backdrop-filter:
 * blur()`) had wider reach than the optical system. This file therefore now
 * guards four things:
 *
 *   1. the displacement budget (3 surfaces, unchanged),
 *   2. `backdrop-filter` — only the primitive may carry it (the scene veil,
 *      its one environmental exception, was retired in Phase B3),
 *   3. the legacy token family — nobody may reference it,
 *   4. the on-glass facet vocabulary — only `glass.css` may author it.
 *
 * Guards 2–4 carry a MIGRATING allow-list alongside their permanent owners.
 * Those entries are the migration's progress meter: each is asserted *exactly*,
 * so a file that gets migrated fails this test until it is also delisted, and a
 * migration that stalls half-done is a red build rather than an invisible state.
 * When a MIGRATING map reaches `{}` that half of the material is fully retired.
 */
const SRC = fileURLToPath(new URL('../../..', import.meta.url))

/**
 * Files allowed to instantiate the primitive, and why.
 *
 * Phase B5 corrected what this list *is*. Its entries are the **fork count**
 * — the files that own a mount of the primitive — not the budget. The budget is
 * counted in logical surfaces (recipe × host × role) and rose to six with the
 * note editor's link suggestions (2026-10-21): `GlassDock` is one file mounted
 * in two hosts, and on the landing it mounts the primitive a second time for
 * its selection lens — none of which this assertion can see.
 * `materialSurfaces.ts` is the instrument for that, and the two are
 * cross-checked below. The landing galleries (ProductPresentation,
 * SponsorPanel) deliberately carry no glass and must stay that way.
 */
const ALLOWED = {
  'components/experience/StudyGlass.vue': 'shared rail, companion and exam controls',
  'components/experience/GlassDock.vue': 'the persistent landing dock',
  'views/LoginView.vue': 'the sign-in card',
  'features/notes/editor/NoteSelectionToolbar.vue': 'Phase 16 transient AI toolbar',
  'features/notes/editor/WikiLinkSuggestions.vue': 'the transient `[[` link popover (2026-10-21)',
} as const

/**
 * Guard 2 — the only file that may carry `backdrop-filter`.
 *
 * Until Phase B3 `GlassScene` was listed here too: its `.scene-veil` was a
 * full-screen white frosted scrim the pointer spotlight cut a hole into, kept as
 * a reclassified environmental exception. B3 (decision V,
 * `docs/liquid-material-global-reassessment.md` §10.4) retired it — the welcome
 * hero is now the Login environment's wallpaper under the shared atmosphere, and
 * environment layers never carry `backdrop-filter` (`environment.md` §5). This
 * guard is tightened, never loosened: a second owner is a material regression.
 */
const BACKDROP_OWNERS = {
  'components/experience/GlassSurface.vue': 'the refracting primitive (tiers A and B)',
} as const

/**
 * Guard 2, migrating — EMPTY since Phase C. `AppCard` and the Element Plus
 * dialog/drawer surface were the last two; both are solid now. A new entry here
 * is a material regression, not a to-do.
 */
const BACKDROP_MIGRATING: Record<string, string> = {}

/** The legacy glassmorphism family retired by Phase 17.2 P0. */
const LEGACY_TOKENS = /(?<![\w-])--glass-(?:bg|border|blur|highlight)(?![\w-])/

/**
 * Guard 3, migrating — EMPTY since Phase C. The census found six consumers;
 * `glass.css` went in Phase B (the `--on-glass-border` rename) and the other
 * five in Phase C. The definitions themselves are gone from `tokens.css`, so
 * this guard is now an absolute zero with no exemption for any file.
 */
const LEGACY_MIGRATING: Record<string, string> = {}

/**
 * Guard 4 — the on-glass facet vocabulary: a cool up-left rim paired with a warm
 * down-right rim (`inset ±1px ±1px 0 rgba(…)`), the chromatic-dispersion cue
 * that makes a control read as a facet cut from the same slab. Authored in one
 * place so a fourth "glass-looking" surface cannot be hand-rolled by copy-paste.
 */
const FACET_RIM = /inset\s+-?1px\s+-?1px\s+0\s+rgba\(/
const FACET_OWNER = 'styles/glass.css'

/**
 * Guard 4, migrating — EMPTY since the daylight rebuild of the landing rooms
 * (2026-09-30). `SponsorPanel` was the last entry: it reproduced the facet rim
 * inline on its dark channel tiles. The room is a light, solid page now and
 * carries no facet at all, so the vocabulary has exactly one author. A new
 * entry here is a material regression, not a to-do.
 */
const FACET_MIGRATING: Record<string, string> = {}

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules' && entry !== '__tests__') sourceFiles(full, found)
    } else if (entry.endsWith('.vue') || entry.endsWith('.ts') || entry.endsWith('.css')) {
      found.push(full)
    }
  }
  return found
}

function relative(path: string): string {
  return path.slice(SRC.length).replace(/\\/g, '/')
}

describe('optical glass budget', () => {
  const files = sourceFiles(SRC)
  const matching = (pattern: RegExp, skip: (path: string) => boolean = () => false) =>
    files
      .filter((file) => !skip(relative(file)))
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map(relative)
      .sort()

  it('only the allow-listed surfaces instantiate GlassSurface', () => {
    const mounting = matching(/<GlassSurface[\s>]/, (path) => path.endsWith('GlassSurface.vue'))

    expect(mounting).toEqual(Object.keys(ALLOWED).sort())
    // The fork count, not the budget — see the ALLOWED docblock and Phase B5.
    expect(mounting).toHaveLength(MATERIAL_FORK_COUNT)
  })

  it('the authenticated feature tree mounts the primitive only in the note editor’s two transient surfaces', () => {
    // The other recipes are chrome (the dock) and the unauthenticated sign-in
    // card. Phase 17.2 P0 restated this: it asserts where the *primitive* is
    // mounted, and says nothing about the app's glass-looking surfaces — those
    // are covered by the three guards below. Since 2026-10-21 the editor holds
    // two summoned surfaces, the toolbar and the link popover, never at once.
    const inFeatures = Object.keys(ALLOWED).filter((path) => path.startsWith('features/'))
    expect(inFeatures.sort()).toEqual([
      'features/notes/editor/NoteSelectionToolbar.vue',
      'features/notes/editor/WikiLinkSuggestions.vue',
    ])
    // ...and they share a host that never shows both: the toolbar is
    // suppressed while the popover is open.
    const editor = readFileSync(join(SRC, 'features/notes/editor/NoteEditor.vue'), 'utf8')
    expect(editor).toContain('const toolbarSuppressed = computed(() => !focusWithin.value || popupOpen.value)')
  })

  it('nobody re-implements the refraction chain outside GlassSurface', () => {
    const forks = matching(/feDisplacementMap|backdrop-filter:\s*url\(/, (path) =>
      path.endsWith('GlassSurface.vue'),
    )

    expect(forks).toEqual([])
  })

  it('backdrop-filter exists only in the primitive', () => {
    const owners = Object.keys(BACKDROP_OWNERS)
    const users = matching(/backdrop-filter:/)

    expect(users).toEqual([...owners, ...Object.keys(BACKDROP_MIGRATING)].sort())
  })

  it('nothing references the retired glassmorphism token family', () => {
    // No exemption for tokens.css: the definitions are gone too, so a match
    // anywhere — consumer or definition — is the material coming back.
    const users = matching(LEGACY_TOKENS)

    expect(users).toEqual(Object.keys(LEGACY_MIGRATING).sort())
  })

  it('AppCard has no glass variant to fall back on', () => {
    const variants = readFileSync(join(SRC, 'components/types.ts'), 'utf8').match(
      /export type CardVariant = ([^\n]+)/,
    )

    expect(variants?.[1]).not.toContain('glass')
  })

  it('only glass.css authors the on-glass facet vocabulary', () => {
    const authors = matching(FACET_RIM)

    expect(authors).toEqual([FACET_OWNER, ...Object.keys(FACET_MIGRATING)].sort())
  })

  it('the entrance is played by the slab, never by the element around it', () => {
    // Measured 2026-10-21: an opacity/transform animation on the element
    // *around* a GlassSurface makes that element a backdrop root — and with a
    // `both` fill it stays one after the settle — so the slab refracts an empty
    // backdrop and the page shows through its smoke uncut. On the slab itself
    // the same animation is harmless (the sign-in card renders pixel-identical
    // with either fill).
    const surfaces: Record<string, [wrapper: string, slab: string]> = {
      'features/notes/editor/NoteSelectionToolbar.vue': ['.selection-toolbar', '.toolbar-slab'],
      'features/notes/editor/WikiLinkSuggestions.vue': ['.wiki-suggestions', '.suggestions-slab'],
    }
    const rule = (source: string, selector: string) =>
      source.match(new RegExp(`\\n${selector.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? ''
    for (const [file, [wrapper, slab]] of Object.entries(surfaces)) {
      const source = readFileSync(join(SRC, file), 'utf8')
      expect(rule(source, wrapper), `${file} ${wrapper}`).not.toBe('')
      expect(rule(source, wrapper), `${file} ${wrapper}`).not.toMatch(/animation:/)
      expect(rule(source, slab), `${file} ${slab}`).toMatch(/animation:[^;]*\bbackwards;/)
    }
  })
})

/**
 * The surface registry (Phase B5) — the budget's missing instrument.
 *
 * Every assertion here reads `materialSurfaces.ts` against the source tree, so
 * the table cannot drift from the code: a surface added to the app without a
 * registry entry fails the fork/preset cross-checks, and an entry whose host
 * stopped mounting it fails immediately.
 */
describe('the material surface registry', () => {
  it('counts nine logical surfaces including the three study controls', () => {
    expect(MATERIAL_SURFACES).toHaveLength(MATERIAL_BUDGET)
    expect(MATERIAL_BUDGET).toBe(9)
    expect(new Set(MATERIAL_SURFACES.map((surface) => surface.id)).size).toBe(MATERIAL_BUDGET)
  })

  it('is one instance per (recipe, host, role)', () => {
    const keys = MATERIAL_SURFACES.map(
      (surface) => `${surface.recipe}@${surface.host}#${surface.role}`,
    )
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('the dock is one recipe in two hosts — two instances, one implementation', () => {
    const docks = MATERIAL_SURFACES.filter(
      (surface) =>
        surface.recipe === 'components/experience/GlassDock.vue' && surface.role === 'slab',
    )
    expect(docks.map((surface) => surface.host).sort()).toEqual([
      'layouts/AppLayout.vue',
      'views/LoginView.vue',
    ])
    // ...and nobody forked it: the second host is a mount, not a second file.
    expect(new Set(docks.map((surface) => surface.recipe)).size).toBe(1)
  })

  it('A1: the lens is the dock recipe’s second role, on the landing only', () => {
    const lenses = MATERIAL_SURFACES.filter((surface) => surface.role === 'lens')
    expect(lenses.map((surface) => `${surface.recipe}@${surface.host}`)).toEqual([
      'components/experience/GlassDock.vue@views/LoginView.vue',
    ])
    // the shell's dock keeps the light: it never asks for the lens
    expect(readFileSync(join(SRC, 'layouts/AppLayout.vue'), 'utf8')).not.toMatch(
      /<GlassDock[^>]*\slens[\s>]/,
    )
    // the recipe mounts the lens primitive only behind the prop
    const dock = readFileSync(join(SRC, 'components/experience/GlassDock.vue'), 'utf8')
    expect(dock).toMatch(
      /<div v-if="lens" class="dock-lens-track"[^>]*>\s*(<!--[\s\S]*?-->\s*)?<GlassSurface/,
    )
    expect(MATERIAL_CONCURRENCY_CEILING).toBe(3)
  })

  it('the fork count stays below the budget, and every recipe is allow-listed', () => {
    const recipes = [...new Set(MATERIAL_SURFACES.map((surface) => surface.recipe))].sort()
    expect(recipes).toEqual(Object.keys(ALLOWED).sort())
    expect(recipes).toHaveLength(MATERIAL_FORK_COUNT)
    expect(MATERIAL_FORK_COUNT).toBeLessThanOrEqual(MATERIAL_BUDGET)
  })

  it('every host actually mounts the surface it is registered for', () => {
    for (const surface of MATERIAL_SURFACES) {
      expect(readFileSync(join(SRC, surface.host), 'utf8'), surface.id).toMatch(surface.mount)
    }
  })

  it('every surface declares a rank that exists', () => {
    for (const surface of MATERIAL_SURFACES) {
      expect(MATERIAL_PRESETS, surface.id).toContain(surface.preset)
    }
  })

  it('the app dock is mounted once, behind a media gate, never hidden with CSS', () => {
    const layout = readFileSync(join(SRC, 'layouts/AppLayout.vue'), 'utf8')
    // exactly one mount of the recipe in the shell
    expect(layout.match(/<GlassDock[\s>]/g)).toHaveLength(1)
    // a mounted-time media query decides whether it exists at all, so desktop
    // carries no filter chain and no ResizeObserver for a hidden bar
    expect(layout).toContain('<GlassDock')
    expect(layout).toMatch(/v-if="isCompact"/)
    expect(layout).toMatch(/window\.matchMedia\(COMPACT_QUERY\)/)
    // ...and the gate is not a `display: none` on the dock or its anchor
    expect(layout).not.toMatch(/\.app-dock(-anchor)?\s*\{[^}]*display:\s*none/)
  })

  it('mounts only one navigation surface and never offers AI during an exam', () => {
    const source = (path: string) => readFileSync(join(SRC, path), 'utf8')
    const layout = source('layouts/AppLayout.vue')
    expect(layout).toMatch(/<aside v-if="!isCompact"[^>]*>\s*<StudyGlass kind="rail"/)
    expect(layout).toContain("route.name !== 'ai-tutor'")
    expect(layout).toContain('v-if="auth.user && companionVisible"')
    expect(layout).toContain(':key="auth.user.id"')
    expect(source('features/ai-tutor/XiaotuanWindow.vue').match(/<StudyGlass\b/g)).toHaveLength(1)
    expect(source('features/papers/PaperExamView.vue')).not.toContain('XiaotuanWindow')
    expect(source('views/LoginView.vue')).not.toMatch(/StudyGlass|XiaotuanWindow/)
  })

  it('no stage-wide travelling light lives in the shell', () => {
    // Usage, not prose: the layout's docblock explains *why* there is no
    // spotlight here, and saying so must not trip the guard. An import or a
    // call is what would actually put a light in `layouts/`.
    const USES_LIGHT = /(?:from '[^']*(?:useGlassSpotlight|useRefractionField|RefractionField)[^']*'|useGlassSpotlight\(|useRefractionField\(|<RefractionField)/
    const inLayouts = sourceFiles(join(SRC, 'layouts'))
      .filter((file) => USES_LIGHT.test(readFileSync(file, 'utf8')))
      .map(relative)

    expect(inLayouts).toEqual([])
  })
})
