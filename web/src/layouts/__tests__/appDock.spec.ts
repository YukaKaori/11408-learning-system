import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NAVIGATION_LENS, NAVIGATION_OPTICS } from '../../components/experience/materials'
import en from '../../locales/en-US'
import zh from '../../locales/zh-CN'

/**
 * The app dock (Phase B5.1) — the shell's contract with the bar.
 *
 * A source-level guard, like every other guard in this project: the vitest
 * setup has no Vue SFC plugin and `@vue/test-utils` is not a dependency (see
 * `components/__tests__/appInputEvents.spec.ts`), so the assertions read the
 * source the way the material guards do. What they defend is the set of
 * promises B5.1 made and the next phase must not quietly break:
 *
 *   - one recipe, two hosts — no second dock implementation
 *   - five destinations plus More, in the agreed order — the 11408 practice
 *     loop (Today, 考纲, 练习, 错题本, AI 导师) — with notes, cards, the
 *     calendar and analytics left to the drawer
 *   - More summons the existing solid drawer, announces itself to assistive
 *     technology, and gets focus back when the drawer closes
 *   - the mobile header carries no branding any more
 *   - the bar stays translucent and never gains an opaque rectangle behind it
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))
const read = (path: string) => readFileSync(`${SRC}/${path}`, 'utf8')

const LAYOUT = 'layouts/AppLayout.vue'
const HEADER = 'layouts/AppHeader.vue'
const DOCK = 'components/experience/GlassDock.vue'

/** The agreed bar order. Notes, cards, Calendar and Analytics are deliberately absent. */
const DESTINATIONS = ['today', 'syllabus', 'practice', 'mistakes', 'aiTutor'] as const

describe('the app dock', () => {
  const layout = read(LAYOUT)
  const dock = read(DOCK)

  it('carries the five agreed destinations in order, then More', () => {
    const routes = [...layout.matchAll(/\{ key: '([\w-]+)', icon: '[\w-]+', path: '([\w/-]+)' \}/g)]

    expect(routes.map((match) => match[1])).toEqual([...DESTINATIONS])
    expect(routes.map((match) => match[2])).toEqual([
      '/today',
      '/syllabus',
      '/practice',
      '/mistakes',
      '/ai-tutor',
    ])
    expect(layout).toContain("const MORE_KEY = 'more'")
  })

  it('leaves notes, cards, mock exams, the plan and Analytics to the drawer', () => {
    for (const path of ['/notes', '/flashcards', '/sittings', '/plan', '/analytics']) {
      expect(layout).not.toContain(`path: '${path}'`)
      // ...which still lists them, through the sidebar it hosts
      expect(read('layouts/AppSidebar.vue')).toContain(`to: '${path}'`)
    }
    // The calendar is the plan's concrete schedule: reached through 规划, and
    // still marked as that section while it is open.
    expect(layout).not.toContain(`path: '/calendar'`)
    expect(read('layouts/AppSidebar.vue')).toContain(`also: ['/calendar']`)
  })

  it('marks a section from its route, and marks nothing on a route it does not carry', () => {
    // a detail route still marks its section; an unlisted route marks nothing,
    // so the indicator is absent rather than wrong (`navigation.md` §4)
    expect(layout).toMatch(/'syllabus-node':\s*'syllabus'/)
    expect(layout).toMatch(/'practice-session':\s*'practice'/)
    expect(layout).toMatch(/MARKED_BY_ROUTE\[String\(route\.name \?\? ''\)\] \?\? null/)
    for (const orphan of ['calendar', 'analytics', 'settings', 'profile', 'design-system']) {
      expect(layout).not.toMatch(new RegExp(`'?${orphan}'?:\\s*'`))
    }
  })

  it('navigates from the host — the bar never touches the router', () => {
    expect(dock).not.toMatch(/useRouter|useRoute|RouterLink|router\.push/)
    expect(layout).toContain('router.push(target.path)')
  })

  it('More summons the existing drawer and announces itself', () => {
    expect(layout).toMatch(/haspopup: 'dialog' as const/)
    expect(layout).toMatch(/expanded: mobileNavOpen\.value/)
    expect(dock).toContain(':aria-haspopup="item.haspopup"')
    expect(dock).toContain(
      `:aria-expanded="item.haspopup ? (item.expanded ? 'true' : 'false') : undefined"`,
    )
    // the drawer itself stays solid — two glass surfaces a summon apart are one
    // badly-cut sheet (`components.md` §7)
    expect(layout).toMatch(/<AppDrawer[\s\S]*?class="sidebar-drawer"/)
    expect(read('components/AppDrawer.vue')).not.toMatch(/GlassSurface|backdrop-filter/)
  })

  it('returns focus to More when the drawer closes', () => {
    expect(layout).toMatch(/summonedFrom/)
    expect(layout).toMatch(/watch\(mobileNavOpen/)
    expect(layout).toContain('dockRef.value?.focusItem(MORE_KEY)')
    // the header's own summons must NOT be re-focused onto the dock
    expect(layout).toMatch(/if \(from !== 'dock'\) return/)
  })

  it('keeps the hamburger as a second door to the same panel', () => {
    expect(read(HEADER)).toContain(':aria-label="t(\'nav.menu\')"')
    expect(layout).toContain(`@toggle-nav="openNav('header')"`)
  })

  it('the mobile header carries no branding any more', () => {
    const header = read(HEADER)
    expect(header).not.toMatch(/brand-mark|brand-name/)
    expect(header).not.toContain("t('app.name')")
  })

  it('names the bar and marks the current item for assistive technology', () => {
    expect(layout).toContain(`:label="t('nav.dock.label')"`)
    expect(layout).toContain(`:current-title="t('nav.dock.current')"`)
    expect(dock).toContain(':aria-label="props.label"')
    expect(dock).toContain(`:aria-current="item.key === props.active ? 'page' : undefined"`)
    expect(dock).toMatch(/<nav\b/)
  })

  it('keeps the focus ring the primitive and the recipe already had', () => {
    expect(dock).toMatch(
      /\.dock-item:focus-visible \{[^}]*outline: var\(--border-width-md\) solid var\(--color-focus-ring\)/,
    )
  })

  it('preserves the B2 indicator exactly — one composable, no template binding', () => {
    expect(dock.match(/useNavIndicator\(/g)).toHaveLength(1)
    expect(dock).toContain('--nav-indicator-w')
    expect(dock).toContain('--nav-indicator-ready')
    // placement comes from the composable's own reduced-motion path; the bar
    // must not add a second motion rule for the light
    expect(dock).not.toMatch(/\.dock-indicator \{[^}]*transition:[^}]*transform/)
  })

  it('keeps the original clear navigation and lens transmission without a full-pane blur', () => {
    expect(dock).toContain('material="chrome"')
    expect(dock).toContain('v-bind="NAVIGATION_OPTICS"')
    expect(NAVIGATION_OPTICS.localRefraction).toBe(true)
    expect(dock).not.toContain('surface-flow')
    expect(dock).toContain('v-bind="NAVIGATION_LENS"')
    expect(NAVIGATION_OPTICS.backgroundOpacity).toBe(0.05)
    expect(NAVIGATION_LENS.backgroundOpacity).toBe(0)
    for (const optics of [NAVIGATION_OPTICS, NAVIGATION_LENS]) {
      expect(optics.clear).toBe(true)
      expect(optics.yChannel).toBe('B')
      expect(optics.displace).toBeLessThanOrEqual(0.5)
    }
    const pane = read('components/experience/GlassSurface.vue')
    expect(pane).not.toContain('glass-surface__frost')
    expect(pane).toMatch(/\.glass-surface--clear\[data-material\] \{\s*backdrop-filter: none;/)
    expect(pane).toMatch(/\.glass-surface__refraction \{\s*backdrop-filter: var\(--filter-id-mono\) saturate/)
    expect(pane).toMatch(/\.glass-surface__lens::before \{[^}]*backdrop-filter: var\(--filter-id\);/)
    expect(layout).not.toMatch(/\.app-dock(-anchor)?\s*\{[^}]*background/)
    expect(layout).not.toMatch(/backdrop-filter/)
  })

  it('leaves the moving selection clear over the already refracted navigation', () => {
    expect(NAVIGATION_LENS).toMatchObject({
      backgroundOpacity: 0,
      opacity: 1,
      saturation: 1,
      displace: 0,
    })
    const skin = read('styles/glass.css')
    expect(skin).toMatch(/\.dock-lens,[^{]*\.rail-indicator,[^{]*\.dock-indicator \{\s*background: transparent;/)
    const surface = read('components/experience/GlassSurface.vue')
    expect(surface).toMatch(/:id="monoFilterId"[\s\S]*?<feGaussianBlur v-if="displace > 0"/)
  })

  it('keeps the rail and both docks on the same optics and confines the moving pill to the rail', () => {
    const rail = read('components/experience/StudyGlass.vue')
    const sidebar = read('layouts/AppSidebar.vue')
    expect(rail).toContain("kind === 'rail' ? NAVIGATION_OPTICS")
    expect(layout.match(/\barc-navigation\b/g)).toHaveLength(2)
    expect(layout).toContain('<AppSidebar rail :pending-path="pending?.path" />')
    expect(sidebar).toContain('v-if="rail" class="rail-indicator" aria-hidden="true"')
    expect(sidebar).toMatch(/\.rail-indicator \{[^}]*pointer-events: none/)
    expect(sidebar).toMatch(/useNavIndicator\(sidebar, \{\s*vertical: true/)
  })

  it('lets taps through the empty gutters beside the bar', () => {
    expect(layout).toMatch(/\.app-dock-anchor \{[^}]*pointer-events: none/)
    expect(layout).toMatch(/\.app-dock \{[^}]*pointer-events: auto/)
  })

  it('both locales carry the dock wording, short by design', () => {
    for (const [name, messages] of [
      ['en-US', en],
      ['zh-CN', zh],
    ] as const) {
      const bundle = (messages as { nav: { dock: Record<string, string> } }).nav.dock
      for (const key of [...DESTINATIONS, 'more', 'label', 'current']) {
        expect(bundle[key], `${name}.nav.dock.${key}`).toBeTruthy()
      }
    }
    expect(en.nav.dock.mistakes).toBe('Mistakes')
    expect(en.nav.dock.aiTutor).toBe('Xiaotuan')
    expect(zh.nav.dock.aiTutor).toBe('小团')
    // the tab label is shorter than the sidebar's, which is the whole point
    expect(en.nav.dock.mistakes.length).toBeLessThan(en.nav.mistakes.length)
    expect(en.nav.dock.aiTutor.length).toBeLessThan(en.nav.aiTutor.length)
  })

  it('opts the viewport into the safe area the dock sits above', () => {
    expect(readFileSync(`${SRC}/../index.html`, 'utf8')).toContain('viewport-fit=cover')
    expect(layout).toContain('env(safe-area-inset-bottom, 0px)')
  })
})
