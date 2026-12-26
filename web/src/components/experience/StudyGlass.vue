<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDockLight } from '@/composables/useDockLight'
import GlassSurface from './GlassSurface.vue'
import { NAVIGATION_OPTICS } from './materials'

// Navigation uses the dock's clear optics. Floating controls cross text
// and keep a denser, stationary pane.
const props = defineProps<{ kind: 'rail' | 'companion' | 'exam' }>()
const floatingOptics = {
  borderWidth: 0.045,
  distortionScale: -18,
  displace: 12,
  saturation: 1.14,
  greenOffset: 0,
  blueOffset: 0,
}
const pane = ref<InstanceType<typeof GlassSurface> | null>(null)
if (props.kind !== 'exam') useDockLight(computed(() => pane.value?.element ?? null))
</script>

<template>
  <GlassSurface
    ref="pane"
    material="chrome"
    class="study-glass"
    :data-study="kind"
    width="100%"
    height="100%"
    v-bind="kind === 'rail' ? NAVIGATION_OPTICS : floatingOptics"
  >
    <slot />
  </GlassSurface>
</template>
