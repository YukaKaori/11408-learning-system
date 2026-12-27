<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import type { MaterialPreset } from './materials'
import { createDisplacementMapCache, createSettledMeasure, POINTER_MAP } from './displacementMap'

/**
 * Liquid-glass surface ported from React Bits' <GlassSurface />.
 *
 * A per-instance SVG displacement filter (fed by a generated data-URI map)
 * refracts whatever sits behind the element via `backdrop-filter: url(#…)`.
 *
 * The material is delivered in three engine tiers (Phase B1, `materials.md`
 * §8), decided once at boot by `styles/materialTier.ts` and written onto
 * `<html>` as `data-glass-tier`. This component never probes capability; the
 * CSS cascade below obeys the root attribute:
 *
 *   refract  the full optical path — the SVG chain applied as a backdrop filter
 *   diffuse  the same slab minus refraction — `blur()` diffusion carries what
 *            the bent edge used to; every other layer paints unchanged. This is
 *            also the base (no attribute) so the pre-hydration state is legible.
 *   dense    no backdrop-filter, or reduced transparency / more contrast — the
 *            body rises toward opaque from a floor, keeping rank order; rims,
 *            depth and light layers stay.
 *
 * It also obeys the stage's declared backdrop (Phase B4, `environment.md` E5):
 * the slab's `color-scheme` is `--material-backdrop`, so its `light-dark()`
 * pairs answer to how bright the scene behind it is, never to the app theme.
 *
 * The surface is a *living* optical object: on top of the refraction it
 * carries three CSS-driven lighting layers (inner glow, edge glow, and a
 * light-tracking sheen) steered entirely by custom properties, so a stage
 * composable (useGlassSpotlight) — or any future page — can bring it near a
 * light source without touching this component:
 *
 *   --glass-inner-glow      base opacity of the permanent inner glow
 *   --glass-edge-glow       base opacity of the permanent edge highlight
 *   --glass-proximity       0..1 nearby-light factor: lifts both glows and
 *                           thins the frost (background clarity)
 *   --glass-light-x/y       card-local light position (px) for the sheen
 *   --glass-light-radius    light radius (px)
 *   --glass-light-strength  0..1 presence of the travelling light
 *
 * Phase 9 adds the *thick optical slab* vocabulary — three more layers, all
 * fully gated by custom properties that default to 0/transparent, so every
 * surface that doesn't opt in renders exactly as before:
 *
 *   --glass-depth           0..1 presence of the depth layer (front rim,
 *                           inner back rim, back-face reflection, internal
 *                           scattering) — the "thick glass" cues
 *   --glass-density         0..1 smoked neutral-density tint strength; the
 *                           optical replacement for frost-driven legibility
 *   --glass-tint            color of the ND body (default: near-black smoke)
 *   --glass-fresnel         0..1 presence of the directional Fresnel ring
 *   --glass-light-angle     angle (deg, 0 = light above) aiming the Fresnel
 *                           arc; without it the ring rests as a top highlight
 *   --glass-flow-opacity    presence of the surfaceFlow layer (default .6)
 *   --glass-radius          the slab's corner radius, set by its preset from
 *                           `--material-radius-*` (Phase B1); the optional
 *                           `borderRadius` prop overrides it
 *   --glass-rim-polarity    0..1 — light rims (0, the default) or ink rims (1):
 *                           a clear slab on a bright page reads by a darker
 *                           edge. Set by glass.css from the stage's declared
 *                           backdrop and the rank (Phase B5.3), never at a
 *                           call site; the specular lip stays light either way
 *
 * Over a declared light backdrop, tier A refracts through a second, one-pass
 * filter — the bend without the per-channel split (Phase B5.3, see the style
 * block). Both filters share the one map; only the referenced one runs.
 *
 * The optional `surfaceFlow` prop renders a slow travelling highlight and
 * faint internal caustics (20–40s loops, transform/opacity only).
 *
 * All lighting reacts through gradient/opacity only — the SVG displacement
 * chain is never regenerated per frame. The map is rebuilt only when the
 * *settled* size changes (`displacementMap.ts`): the first observation lands
 * immediately, later ones coalesce over a trailing window, and pointer
 * movement never reaches it.
 *
 * `class`/`style` from the caller fall through to the root element.
 */
type Channel = 'R' | 'G' | 'B'

const props = withDefaults(
  defineProps<{
    /**
     * Which named slab this is. REQUIRED — there is no anonymous glass: the
     * preset carries density, tint, depth, fresnel, the two glow strengths and
     * the radius from `glass.css`, so surfaces never hand-type optical dials.
     * See `materials.ts` and `docs/liquid-material-system.md`.
     */
    material: MaterialPreset
    /** Width in px (number) or any CSS length (string). */
    width?: number | string
    /** Height in px (number) or any CSS length (string). */
    height?: number | string
    /**
     * Corner radius override, px. Omit it: the preset's `--glass-radius`
     * (from `--material-radius-*`) is the recipe's radius.
     */
    borderRadius?: number
    /** Border width factor for the displacement map edge. */
    borderWidth?: number
    /** Brightness percentage of the displacement map core. */
    brightness?: number
    /** Opacity of the displacement map core. */
    opacity?: number
    /** Blur of the displacement map core, px. */
    blur?: number
    /** Output blur (feGaussianBlur stdDeviation). */
    displace?: number
    /** Background frost opacity (0-1). */
    backgroundOpacity?: number
    /** Backdrop saturation factor. */
    saturation?: number
    /** Main displacement scale. */
    distortionScale?: number
    redOffset?: number
    greenOffset?: number
    blueOffset?: number
    xChannel?: Channel
    yChannel?: Channel
    /** Blend mode between the two gradient plates of the map. */
    mixBlendMode?: string
    /**
     * Living-surface mode: a slow travelling highlight + faint internal
     * caustics (20–40s, transform/opacity only — the displacement filter is
     * never touched). Off by default; reduced motion freezes it globally.
     */
    surfaceFlow?: boolean
    /** Clear navigation glass retains image detail and bends only at its rim. */
    clear?: boolean
    /** Add a small, masked moving sample under the local highlight. */
    localRefraction?: boolean
  }>(),
  {
    width: 200,
    height: 80,
    borderRadius: undefined,
    borderWidth: 0.07,
    brightness: 50,
    opacity: 0.93,
    blur: 11,
    displace: 0,
    backgroundOpacity: 0,
    saturation: 1,
    distortionScale: -180,
    redOffset: 0,
    greenOffset: 10,
    blueOffset: 20,
    xChannel: 'R',
    yChannel: 'G',
    mixBlendMode: 'difference',
    surfaceFlow: false,
    clear: false,
    localRefraction: false,
  },
)

/** Radius used by the map when neither the prop nor the preset has landed yet. */
const DEFAULT_RADIUS = 20

const uniqueId = useId().replace(/:/g, '-')
const filterId = `glass-filter-${uniqueId}`
/** The same refraction in one pass, for a bright backdrop (Phase B5.3 — see the style block). */
const monoFilterId = `glass-filter-mono-${uniqueId}`
const redGradId = `red-grad-${uniqueId}`
const blueGradId = `blue-grad-${uniqueId}`

const containerRef = ref<HTMLElement | null>(null)
// Settled size of the surface; the displacement map is regenerated from it.
const measured = ref({ width: 400, height: 200 })
// The preset's radius, read from the cascade once the element exists.
const presetRadius = ref(DEFAULT_RADIUS)

const radiusPx = computed(() => props.borderRadius ?? presetRadius.value)

const buildMap = createDisplacementMapCache()

const displacementMap = computed(() =>
  buildMap({
    roundedEdge: props.clear,
    width: measured.value.width,
    height: measured.value.height,
    borderRadius: radiusPx.value,
    borderWidth: props.borderWidth,
    brightness: props.brightness,
    opacity: props.opacity,
    blur: props.blur,
    mixBlendMode: props.mixBlendMode,
    redGradId,
    blueGradId,
  }),
)

const containerStyle = computed(() => ({
  width: typeof props.width === 'number' ? `${props.width}px` : props.width,
  height: typeof props.height === 'number' ? `${props.height}px` : props.height,
  borderRadius:
    props.borderRadius != null ? `${props.borderRadius}px` : `var(--glass-radius, ${DEFAULT_RADIUS}px)`,
  '--glass-frost': String(props.backgroundOpacity),
  '--glass-saturation': String(props.saturation),
  '--filter-id': `url(#${filterId})`,
  '--filter-id-mono': `url(#${monoFilterId})`,
}))

let resizeObserver: ResizeObserver | null = null

// Only settled geometry reaches the map. Reading the preset radius here (and
// not per frame) keeps it a mount/resize-time value like the size itself.
const settle = createSettledMeasure((size) => {
  measured.value = size
  if (props.borderRadius == null && containerRef.value) {
    const declared = parseFloat(getComputedStyle(containerRef.value).getPropertyValue('--glass-radius'))
    if (Number.isFinite(declared) && declared > 0) presetRadius.value = declared
  }
})

onMounted(() => {
  if (containerRef.value) {
    resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) settle.observe(rect.width, rect.height)
    })
    resizeObserver.observe(containerRef.value)
  }
})

onBeforeUnmount(() => {
  settle.cancel()
  resizeObserver?.disconnect()
})

// Stage composables (useGlassSpotlight) need the root element to measure
// proximity and write card-local lighting variables.
defineExpose({ element: containerRef })
</script>

<template>
  <div
    ref="containerRef"
    class="glass-surface"
    :class="{ 'glass-surface--clear': clear, 'glass-surface--local': localRefraction }"
    :data-material="material"
    :style="containerStyle"
  >
    <svg class="glass-surface__filter" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <filter
          :id="filterId"
          color-interpolation-filters="sRGB"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
        >
          <!-- Clear navigation reuses this filter for the moving highlight.
               It takes a single sample with no colour split or softening. -->
          <feImage
            :href="localRefraction ? POINTER_MAP : displacementMap"
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="map"
          />

          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            :scale="localRefraction ? -6 : distortionScale + redOffset"
            :xChannelSelector="xChannel"
            :yChannelSelector="yChannel"
            result="firstPass"
          />
          <template v-if="!localRefraction">
            <feColorMatrix
              in="firstPass"
              type="matrix"
              values="1 0 0 0 0
                      0 0 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0"
              result="red"
            />

            <feDisplacementMap
              in="SourceGraphic"
              in2="map"
              :scale="distortionScale + greenOffset"
              :xChannelSelector="xChannel"
              :yChannelSelector="yChannel"
              result="dispGreen"
            />
            <feColorMatrix
              in="dispGreen"
              type="matrix"
              values="0 0 0 0 0
                      0 1 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0"
              result="green"
            />

            <feDisplacementMap
              in="SourceGraphic"
              in2="map"
              :scale="distortionScale + blueOffset"
              :xChannelSelector="xChannel"
              :yChannelSelector="yChannel"
              result="dispBlue"
            />
            <feColorMatrix
              in="dispBlue"
              type="matrix"
              values="0 0 0 0 0
                      0 0 0 0 0
                      0 0 1 0 0
                      0 0 0 1 0"
              result="blue"
            />

            <feBlend in="red" in2="green" mode="screen" result="rg" />
            <feBlend in="rg" in2="blue" mode="screen" result="output" />
            <feGaussianBlur in="output" :stdDeviation="displace" />
          </template>
        </filter>

        <!-- One pass at the middle channel's scale: the bend without the split. -->
        <filter
          :id="monoFilterId"
          color-interpolation-filters="sRGB"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
        >
          <feImage
            :href="displacementMap"
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="map"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            :scale="distortionScale + greenOffset"
            :xChannelSelector="xChannel"
            :yChannelSelector="yChannel"
            result="output"
          />
          <feGaussianBlur v-if="displace > 0" in="output" :stdDeviation="displace" />
        </filter>
      </defs>
    </svg>

    <template v-if="localRefraction">
      <div class="glass-surface__refraction" aria-hidden="true"></div>
      <div class="glass-surface__lens" aria-hidden="true"></div>
    </template>
    <div class="glass-surface__light" aria-hidden="true"></div>
    <div class="glass-surface__depth" aria-hidden="true"></div>
    <div class="glass-surface__fresnel" aria-hidden="true"></div>
    <div v-if="surfaceFlow" class="glass-surface__flow" aria-hidden="true"></div>

    <div class="glass-surface__content">
      <slot />
    </div>
  </div>
</template>

<style scoped>
/*
 * The slab, tier B `diffuse` by default — the same layers as tier A minus the
 * refraction chain, so a browser that renders no SVG backdrop filter (and the
 * pre-hydration state before the root attribute exists) still shows the
 * material: the frost-free body, the preset's ND density and tint, the double
 * rim, the back-face reflection, the Fresnel arc and the light layers. The
 * diffusion carries what the bent edge used to.
 *
 * Nearby light thins the frost slightly (background clarity rises); the
 * factor is deliberately small — felt, not seen — and capped where on-glass
 * text still clears the brightest petals behind it.
 */
.glass-surface {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  /* The declared backdrop (Phase B4): every light-dark() pair in this slab —
     and, natively, the preset tint — resolves against the stage's
     declaration, not the theme. Undeclared, the token follows the theme
     (tokens.css). A production build needs the literal schemes below. */
  color-scheme: var(--material-backdrop);
  background: light-dark(
    hsl(0 0% 100% / calc(var(--glass-frost, 0) * (1 - var(--glass-proximity, 0) * 0.1))),
    hsl(0 0% 0% / calc(var(--glass-frost, 0) * (1 - var(--glass-proximity, 0) * 0.1)))
  );
  backdrop-filter: blur(var(--material-diffusion)) saturate(var(--glass-saturation, 1));
  box-shadow:
    0 0 2px 1px light-dark(color-mix(in oklch, black, transparent 85%), color-mix(in oklch, white, transparent 65%))
      inset,
    0 0 10px 4px light-dark(color-mix(in oklch, black, transparent 90%), color-mix(in oklch, white, transparent 85%))
      inset,
    0px 4px 16px rgba(17, 17, 26, 0.05),
    0px 8px 24px rgba(17, 17, 26, 0.05),
    0px 16px 56px rgba(17, 17, 26, 0.05),
    0px 4px 16px rgba(17, 17, 26, 0.05) inset,
    0px 8px 24px rgba(17, 17, 26, 0.05) inset,
    0px 16px 56px rgba(17, 17, 26, 0.05) inset;
  /* --glass-press / --glass-focus are registered in glass.css so they tween. */
  --glass-press: 0;
  --glass-focus: 0;
  transition:
    opacity 0.26s ease-out,
    --glass-press var(--duration-fast) var(--ease-out),
    --glass-focus var(--duration-base) var(--ease-out);
}

/*
 * The declaration, spelled out (2026-10-23). The production build's CSS
 * minifier (Lightning CSS, under Vite) rewrites every light-dark() pair as
 * `var(--lightningcss-light, A) var(--lightningcss-dark, B)` and flips that
 * switch only where it reads a literal `color-scheme`. `var(--material-backdrop)`
 * flipped nothing, so in the dark theme a slab on a light stage — the sign-in
 * slab, the landing dock and its lens — drew the theme's dark pairs, a black
 * frost and violet rims, where the source asks for the light ones (on a 320px
 * phone the sign-in title read 5.4 : 1 against 7.0 in the light theme; 6.9
 * with this). The development server serves light-dark() natively and was
 * never wrong. Each declared value written out here gives the minifier its
 * switch; natively it is what the variable holds.
 *
 * Still the theme's in a production build: a pair stored in a root token (the
 * `--material-tint-*` smokes), which the fallback resolves where it is
 * declared — a few levels of near-black apart at the Clear densities.
 */
[data-material-backdrop='light'] .glass-surface {
  color-scheme: light;
}

[data-material-backdrop='dark'] .glass-surface {
  color-scheme: dark;
}

/*
 * Press and focus illumination (Phase B2, `interaction.md` §4–5). Pure CSS
 * state: a press anywhere on the slab brightens its rim (the material
 * acknowledging contact — it works on touch, it needs no geometry); keyboard
 * focus lifts the light-facing edge, additive to the focus ring, never
 * instead of it. Both are opacity-only through the rim layers below.
 */
.glass-surface:has(:active) {
  --glass-press: 1;
}

.glass-surface:has(:focus-visible) {
  --glass-focus: 1;
}

/* Tier A `refract` — the per-instance SVG chain replaces the diffusion. */
html[data-glass-tier='refract'] .glass-surface {
  backdrop-filter: var(--filter-id) saturate(var(--glass-saturation, 1));
}

/*
 * Tier A on a bright backdrop (Phase B5.3) — the same bend in one pass. Over a
 * dark scene the three-channel split is the whisper `materials.md` §4 asks for;
 * over a white page, wherever a displaced channel reaches past the captured
 * backdrop (the viewport's edge, the slab's own bounds) the missing channels
 * leave a saturated line along the rim — loud aberration, which reads as a
 * rendering fault. The declaration says which case this is; nothing samples.
 */
html[data-glass-tier='refract'] [data-material-backdrop='light'] .glass-surface {
  backdrop-filter: var(--filter-id-mono) saturate(var(--glass-saturation, 1));
}

/*
 * The Regular rank refracts in one pass over every backdrop (2026-10-23). It
 * floats over arbitrary content, and that content is text: the split turns
 * the thin, high-contrast strokes of a line it crosses into three coloured
 * copies. Over the dark theme's page a white heading under the note toolbar
 * came through as orange, yellow and violet smears — chroma p99 50, against
 * 22 in one pass, which leaves a neutral haze. The dispersion whisper belongs
 * to the Clear slabs, whose backdrops are designed or dissolved before they
 * reach the glass (the app dock measured the same in one pass or three).
 */
html[data-glass-tier='refract'] .glass-surface[data-material='floating'] {
  backdrop-filter: var(--filter-id-mono) saturate(var(--glass-saturation, 1));
}

/* Clear navigation keeps sharp detail even without SVG support. High-contrast
   and reduced-transparency modes keep the opaque, unfiltered dense tier. */
html:not([data-glass-tier='dense']) .glass-surface.glass-surface--clear[data-material] {
  backdrop-filter: none;
}

/* Keep the full pane and moving sample on sibling layers so both see the
   wallpaper. The selection lens only needs the stationary sample. */
.glass-surface__refraction,
.glass-surface__lens {
  display: none;
  pointer-events: none;
  position: absolute;
  inset: 0;
  border-radius: inherit;
}

html[data-glass-tier='refract'] .glass-surface.glass-surface--clear:not(.glass-surface--local)[data-material],
html[data-glass-tier='refract'] .glass-surface__refraction {
  backdrop-filter: var(--filter-id-mono) saturate(var(--glass-saturation, 1));
}

html[data-glass-tier='refract'] .glass-surface__refraction {
  display: block;
}

@media (hover: hover) and (pointer: fine) and (min-width: 641px) and (prefers-reduced-motion: no-preference) {
  html[data-glass-tier='refract'] .glass-surface__lens {
    display: block;
    transform: translate(calc(var(--dock-light-x) - 50%), calc(var(--dock-light-y) - 50%));
  }

  /* Fade the extra bend away before the edge of the moving sample. */
  .glass-surface__lens::before {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: 208px;
    height: 112px;
    transform: translate(-50%, -50%);
    backdrop-filter: var(--filter-id);
    mask-image: radial-gradient(ellipse closest-side, black 12%, transparent 100%);
    opacity: calc(0.72 * var(--dock-light-strength, 0));
  }
}

/*
 * Tier C `dense` — no backdrop work at all. The body rises toward opaque from
 * a floor, in rank order (chrome < hero < floating), by smoke rather than by
 * whitening; every rim, depth and light layer below still paints. Reduced
 * transparency and increased contrast land here too (`materialTier.ts`).
 */
html[data-glass-tier='dense'] .glass-surface {
  background: color-mix(
    in srgb,
    var(--glass-tint, rgb(10 12 18))
      calc(
        (
            var(--material-density-dense-floor) +
              (1 - var(--material-density-dense-floor)) * var(--glass-density, 0)
          ) *
          100%
      ),
    transparent
  );
  backdrop-filter: none;
}

/*
 * Optical lighting — three layers driven purely by CSS custom properties
 * (see the script docblock for the contract). No transitions here: when a
 * spotlight composable steers the variables it interpolates per frame
 * already, and a transition would fight it. Discrete consumers can wrap the
 * variables themselves.
 *
 * Inner glow — the sheet permanently gathers light: a soft top light and a
 * faint answering bloom from below. Proximity breathes more light into it.
 */
.glass-surface::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  background:
    radial-gradient(
      140% 90% at 50% -14%,
      light-dark(rgba(255, 255, 255, 0.17), rgba(255, 255, 255, 0.11)),
      transparent 58%
    ),
    radial-gradient(
      130% 110% at 50% 120%,
      light-dark(rgba(255, 255, 255, 0.09), rgba(168, 158, 255, 0.07)),
      transparent 60%
    );
  opacity: calc(var(--glass-inner-glow, 0.55) + var(--glass-proximity, 0) * 0.3);
}

/* Edge glow — the physical rim of the sheet catching light. Nearby light
   makes the bevel read brighter, like tilting real glass toward a lamp.
   Rim polarity (Phase B5.3): with `--glass-rim-polarity` at 1 (a clear slab on
   a bright page, set by glass.css) the 1px ring is drawn in ink instead of
   light — still the edge that strengthens under a press — while the specular
   top lip and the inner glow stay light. At the default 0 the ink layer is
   transparent and the ring is exactly its shipped value. */
.glass-surface::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  box-shadow:
    inset 0 0 0 1px
      color-mix(
        in srgb,
        light-dark(rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.2))
          calc((1 - var(--glass-rim-polarity, 0)) * 100%),
        transparent
      ),
    inset 0 0 0 1px
      color-mix(in oklch, var(--material-rim-ink) calc(var(--glass-rim-polarity, 0) * 18%), transparent),
    inset 0 1px 0 light-dark(rgba(255, 255, 255, 0.5), rgba(216, 210, 255, 0.32)),
    inset 0 0 22px -8px light-dark(rgba(255, 255, 255, 0.5), rgba(190, 182, 255, 0.34));
  opacity: calc(
    var(--glass-edge-glow, 0.5) + var(--glass-proximity, 0) * 0.4 + var(--glass-press, 0) * 0.3
  );
}

/* Light-tracking sheen — a whisper of the travelling light glancing across
   the glass face. Dormant (opacity 0) until a composable feeds strength. */
.glass-surface__light {
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  background: radial-gradient(
    circle calc(var(--glass-light-radius, 360px) * 1.1) at var(--glass-light-x, 50%)
      var(--glass-light-y, 50%),
    light-dark(rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0.1)) 0%,
    light-dark(rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.04)) 38%,
    transparent 72%
  );
  opacity: calc(var(--glass-light-strength, 0) * (0.2 + var(--glass-proximity, 0) * 0.8));
  will-change: opacity;
}

/*
 * Depth layer — the thick-slab cues (Phase 9). Every alpha is produced by
 * color-mix() against the gating variables, so with the defaults
 * (--glass-depth: 0, --glass-density: 0) this layer paints nothing at all.
 *
 * The element itself carries the smoked neutral-density body (legibility by
 * optical density, not white frost — reads thicker toward the base), the
 * back-face reflection (light re-emerging from the slab's rear surface) and
 * the sharp front rim.
 */
.glass-surface__depth {
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  background:
    radial-gradient(
      120% 60% at 50% 110%,
      color-mix(
        in srgb,
        light-dark(#ffffff, #beb6ff) calc(var(--glass-depth, 0) * 11%),
        transparent
      ),
      transparent 64%
    ),
    linear-gradient(
      to bottom,
      color-mix(
        in srgb,
        var(--glass-tint, rgb(10 12 18)) calc(var(--glass-density, 0) * 74%),
        transparent
      ),
      color-mix(
        in srgb,
        var(--glass-tint, rgb(10 12 18)) calc(var(--glass-density, 0) * 100%),
        transparent
      )
    );
  /* The front rim; drawn in ink instead of light as the rim polarity rises
     (Phase B5.3 — see the edge glow). */
  box-shadow:
    inset 0 0 0 1px
      color-mix(
        in srgb,
        light-dark(#ffffff, #e7e3ff) calc(var(--glass-depth, 0) * 34% * (1 - var(--glass-rim-polarity, 0))),
        transparent
      ),
    inset 0 0 0 1px
      color-mix(
        in oklch,
        var(--material-rim-ink) calc(var(--glass-depth, 0) * var(--glass-rim-polarity, 0) * 16%),
        transparent
      );
}

/* Inner (back) rim — a second contour a few px inside the front edge, biased
   1px downward: the far edge of a thick slab seen through its own body. This
   double edge is the strongest single "heavy glass" cue. On a bright page it
   is the darker contour (rim polarity, Phase B5.3). */
.glass-surface__depth::before {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: inherit;
  transform: translateY(1px);
  box-shadow:
    inset 0 0 0 1px
      color-mix(
        in srgb,
        light-dark(#ffffff, #d8d2ff) calc(var(--glass-depth, 0) * 13% * (1 - var(--glass-rim-polarity, 0))),
        transparent
      ),
    inset 0 -1px 0
      color-mix(
        in srgb,
        light-dark(#ffffff, #d8d2ff) calc(var(--glass-depth, 0) * 8% * (1 - var(--glass-rim-polarity, 0))),
        transparent
      ),
    inset 0 0 0 1px
      color-mix(
        in oklch,
        var(--material-rim-ink) calc(var(--glass-depth, 0) * var(--glass-rim-polarity, 0) * 7%),
        transparent
      );
}

/* Internal scattering — light entering the slab diffuses inside the body.
   Dormant until the travelling light is both present and near. */
.glass-surface__depth::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(
    circle calc(var(--glass-light-radius, 360px) * 1.5) at var(--glass-light-x, 50%)
      var(--glass-light-y, 50%),
    light-dark(rgba(255, 255, 255, 0.16), rgba(214, 206, 255, 0.12)),
    transparent 78%
  );
  opacity: calc(var(--glass-depth, 0) * var(--glass-light-strength, 0) * var(--glass-proximity, 0));
}

/*
 * Directional Fresnel ring — a conic arc masked to the slab's rim; only the
 * edge facing the light brightens, like a lens catching a lamp. The angle is
 * driven by --glass-light-angle (0deg = light above); undriven it rests as a
 * gentle top highlight. Gated fully off by --glass-fresnel: 0 (default).
 */
.glass-surface__fresnel {
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  padding: 1.5px;
  background: conic-gradient(
    from calc(var(--glass-light-angle, 0deg) - 100deg),
    transparent 0deg,
    light-dark(rgba(255, 255, 255, 0.55), rgba(234, 230, 255, 0.45)) 100deg,
    transparent 200deg
  );
  mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  mask-composite: exclude;
  opacity: calc(
    var(--glass-fresnel, 0) *
      (0.55 + var(--glass-proximity, 0) * 0.45 + var(--glass-focus, 0) * 0.4 + var(--glass-press, 0) * 0.2)
  );
}

/* Without mask-composite the conic would flood the whole face — hide the
   ring entirely rather than degrade badly. */
@supports not (mask-composite: exclude) {
  .glass-surface__fresnel {
    display: none;
  }
}

/* Study controls float above neutral paper. A broad, low-energy reflection
   follows the pointer inside the control, never across the document. */
html:not([data-glass-tier='dense']) .study-glass:not([data-study='rail']) {
  --study-edge: light-dark(white, color-mix(in oklch, white 32%, transparent));
  --study-body: color-mix(in oklch, var(--color-surface) 79%, transparent);
  background:
    linear-gradient(133deg, color-mix(in oklch, var(--study-edge) 38%, transparent), transparent 42%),
    var(--study-body);
  box-shadow:
    inset 0 1px 1px var(--study-edge),
    inset 0 -1px 1px color-mix(in oklch, var(--color-primary) 14%, transparent),
    0 0 0 1px color-mix(in oklch, var(--color-text) 7%, transparent),
    0 10px 32px -12px color-mix(in oklch, var(--landing-ink) 22%, transparent);
}

html:not([data-glass-tier='dense']) .study-glass .glass-surface__depth {
  display: none;
}

html:not([data-glass-tier='dense']) .study-glass:not([data-study='rail'])::after {
  opacity: 1;
  box-shadow:
    inset 1px 0 0 color-mix(in oklch, var(--study-edge) 75%, transparent),
    inset -1px -1px 0 color-mix(in oklch, var(--study-edge) 38%, transparent);
}

html:not([data-glass-tier='dense']) .study-glass:not([data-study='rail'])::before {
  opacity: 1;
  background:
    radial-gradient(ellipse 320px 155px at var(--dock-light-x, 50%) var(--dock-light-y, 50%),
      color-mix(in oklch, var(--study-edge) calc(var(--dock-light-strength, 0) * 52%), transparent),
      transparent),
    linear-gradient(155deg, var(--color-primary-soft), transparent 28%, transparent 70%, var(--color-info-soft));
}

.study-glass .glass-surface__content {
  padding: 0;
  display: block;
}

.study-glass[data-study='rail'] {
  --dock-light-x: 50%;
  --dock-light-y: 50%;
  --dock-light-strength: 0;
}

.study-glass[data-study='rail'] .glass-surface__content {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}

html:not([data-glass-tier='dense']) .study-glass[data-study='rail'] .glass-surface__light {
  background:
    radial-gradient(ellipse 110px 78px at var(--dock-light-x) var(--dock-light-y),
      color-mix(in srgb, white 16%, transparent), transparent),
    radial-gradient(ellipse 2px 148px at 0 var(--dock-light-y),
      color-mix(in srgb, white 66%, transparent), transparent),
    radial-gradient(ellipse 2px 106px at 100% var(--dock-light-y),
      color-mix(in srgb, white 22%, transparent), transparent);
  opacity: var(--dock-light-strength);
}

html[data-glass-tier='dense'] .glass-surface.study-glass {
  background: var(--color-surface);
  box-shadow: inset 0 0 0 1px var(--color-border-strong);
}

html[data-glass-tier='dense'] .study-glass .glass-surface__depth,
html[data-glass-tier='dense'] .study-glass .glass-surface__fresnel,
html[data-glass-tier='dense'] .study-glass::before,
html[data-glass-tier='dense'] .study-glass::after {
  display: none;
}

/* The sign-in card keeps its own frost. Navigation transmits the scene. */
html:not([data-glass-tier='dense']) .arc-navigation .glass-surface,
html:not([data-glass-tier='dense']) .login-stage .glass-surface {
  --arc-reflection: light-dark(white, var(--landing-ink));
  --arc-rim: light-dark(rgb(255 255 255 / 86%), rgb(255 255 255 / 42%));
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--arc-reflection) calc(var(--glass-frost) * 135%), transparent),
    color-mix(in srgb, var(--arc-reflection) calc(var(--glass-frost) * 76%), transparent) 66%,
    color-mix(in srgb, var(--arc-reflection) calc(var(--glass-frost) * 104%), transparent)
  );
  box-shadow:
    0 2px 6px color-mix(in srgb, var(--landing-ink) 4%, transparent),
    0 16px 46px -16px color-mix(in srgb, var(--landing-ink) 23%, transparent);
}

html:not([data-glass-tier='dense']) .arc-navigation .glass-surface__depth,
html:not([data-glass-tier='dense']) .login-stage .glass-surface__depth {
  display: none;
}

html:not([data-glass-tier='dense']) .arc-navigation .glass-surface::before,
html:not([data-glass-tier='dense']) .login-stage .glass-surface::before {
  background:
    radial-gradient(105% 42% at 6% -5%, rgb(255 255 255 / 24%), transparent 70%),
    radial-gradient(76% 36% at 95% 116%, rgb(255 255 255 / 22%), transparent);
  box-shadow: inset 0 0 12px -5px var(--arc-rim);
}

/* A narrow reflection catches the outside edge without whitening the face. */
html:not([data-glass-tier='dense']) .glass-surface.glass-surface--clear[data-material]::before {
  background:
    radial-gradient(85% 15px at 18% 0, rgb(255 255 255 / 26%), transparent),
    radial-gradient(65% 12px at 86% 100%, rgb(255 255 255 / 18%), transparent);
  box-shadow:
    inset 0 1px 2px var(--arc-rim),
    inset 0 -2px 3px color-mix(in srgb, var(--landing-ink) 14%, transparent);
  opacity: 0.8;
}

/* The moving lens already sees the bar's reflections. Catch light only
   at the two lips so the middle stays clear, even while it scales up. */
html:not([data-glass-tier='dense']) .glass-surface.glass-surface--clear.dock-lens::before {
  background:
    radial-gradient(46% 3px at 26% 0, rgb(255 255 255 / 64%), transparent),
    radial-gradient(38% 2px at 76% 100%, rgb(255 255 255 / 42%), transparent);
  box-shadow: none;
}

html:not([data-glass-tier='dense']) .arc-navigation .glass-surface::after,
html:not([data-glass-tier='dense']) .login-stage .glass-surface::after {
  box-shadow: inset 0 0 0 1px var(--arc-rim);
  opacity: 1;
}

@supports (mask-composite: exclude) {
  html:not([data-glass-tier='dense']) .arc-navigation .glass-surface::after,
  html:not([data-glass-tier='dense']) .login-stage .glass-surface::after {
    padding: 1px;
    box-shadow: none;
    background: linear-gradient(
      145deg,
      var(--arc-rim),
      color-mix(in srgb, var(--arc-rim) 36%, transparent) 46%,
      color-mix(in srgb, var(--arc-rim) 18%, transparent) 68%,
      var(--arc-rim)
    );
    mask: linear-gradient(white 0 0) content-box, linear-gradient(white 0 0);
    mask-composite: exclude;
  }
}

html:not([data-glass-tier='dense']) .arc-navigation .glass-surface__fresnel,
html:not([data-glass-tier='dense']) .login-stage .glass-surface__fresnel {
  padding: 1px;
  opacity: calc(0.28 + var(--glass-proximity, 0) * 0.64 + var(--glass-focus, 0) * 0.08);
}

/*
 * Forced colours (Windows High Contrast). The system palette replaces every
 * colour and drops box-shadows and gradient images, so the slab would keep
 * only its refraction and a body of 10 % Canvas — forced text over whatever
 * the glass bends, and no edge at all. The tier resolver already puts the
 * material in tier C here (`materialTier.ts`); this is the rest of that state:
 * an opaque system body, a real 1px edge in the system's text colour (the rim
 * the shadows were drawing), and none of the optical layers.
 */
@media (forced-colors: active) {
  .glass-surface,
  html[data-glass-tier] .glass-surface {
    border: var(--border-width-sm) solid CanvasText;
    background: Canvas;
    backdrop-filter: none;
  }

  .glass-surface::before,
  .glass-surface::after,
  .glass-surface__light,
  .glass-surface__depth,
  .glass-surface__fresnel,
  .glass-surface__flow {
    display: none;
  }
}

/*
 * Surface flow (surfaceFlow prop) — the slab is alive: a slow travelling
 * highlight band and two faint caustic pools, 20–40s transform/opacity
 * loops on the compositor. Never touches the displacement filter. The
 * global reduced-motion override freezes both keyframes.
 */
.glass-surface__flow {
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  pointer-events: none;
  overflow: hidden;
  opacity: var(--glass-flow-opacity, 0.6);
  transition: opacity 900ms var(--ease-out);
}

/*
 * Withdrawn over a declared light backdrop: a band of ≤10 % white crossing a
 * bright scene moves no channel by more than 7/255 (measured on the landing
 * dock, 2026-10-21) — nothing anyone sees — while every frame of it re-runs
 * the refraction of any slab standing over it (the landing dock's lens): the
 * daylight login stage drew 2.5× the frame time at rest with it. Over a dark
 * scene the light reads, and the loop stays.
 */
[data-material-backdrop='light'] .glass-surface__flow {
  display: none;
}

.glass-surface__flow::before {
  content: '';
  position: absolute;
  top: -60%;
  bottom: -60%;
  left: -40%;
  width: 55%;
  background: linear-gradient(
    to right,
    transparent,
    light-dark(rgba(255, 255, 255, 0.1), rgba(255, 255, 255, 0.07)) 50%,
    transparent
  );
  animation: app-glass-flow 34s var(--ease-in-out) infinite alternate;
}

.glass-surface__flow::after {
  content: '';
  position: absolute;
  inset: -30%;
  background:
    radial-gradient(
      38% 30% at 30% 34%,
      light-dark(rgba(255, 255, 255, 0.08), rgba(196, 188, 255, 0.07)),
      transparent 70%
    ),
    radial-gradient(
      30% 26% at 72% 68%,
      light-dark(rgba(255, 214, 236, 0.06), rgba(255, 214, 236, 0.05)),
      transparent 70%
    );
  animation: app-glass-caustics 26s var(--ease-in-out) infinite alternate;
}

.glass-surface__filter {
  width: 100%;
  height: 100%;
  pointer-events: none;
  position: absolute;
  inset: 0;
  opacity: 0;
  z-index: -1;
}

/* The primitive's own inset — `--material-inset` — is part of every nested
   radius derivation (`components.md` §7). */
.glass-surface__content {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--material-inset);
  border-radius: inherit;
  position: relative;
  z-index: 1;
}

.glass-surface:focus-visible {
  outline: var(--border-width-md) solid var(--color-focus-ring);
  outline-offset: 2px;
}
</style>
