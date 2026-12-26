<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { useAppStore } from '@/stores/app'
import type { XiaotuanColor } from '@/api/modules/preferences'
import { xiaotuanImages } from './xiaotuan'

const props = defineProps<{
  size: number
  color?: XiaotuanColor
  streaming?: boolean
  hasText?: boolean
}>()

const appStore = useAppStore()
const color = computed(() => props.color ?? appStore.xiaotuanColor)
const failed = ref(new Set<string>())
const image = computed(() => {
  const urls = xiaotuanImages[color.value] ?? xiaotuanImages.pink
  return urls.find((url) => !failed.value.has(url))
})

function onImageError(event: Event) {
  const url = (event.currentTarget as HTMLImageElement).getAttribute('src')
  if (url) failed.value.add(url)
}

const state = computed(() => {
  if (!props.streaming) return 'idle'
  return props.hasText ? 'speaking' : 'thinking'
})
</script>

<template>
  <span
    class="xiaotuan"
    :data-color="color"
    :data-state="state"
    :style="{ width: size + 'px', height: size + 'px' }"
    aria-hidden="true"
  >
    <img
      v-if="image"
      :key="image"
      :src="image"
      draggable="false"
      alt=""
      referrerpolicy="no-referrer"
      @error="onImageError"
    />
    <AppIcon v-else name="sparkles" :size="Math.round(size * 0.52)" />
  </span>
</template>

<style scoped>
.xiaotuan {
  display: inline-grid;
  place-items: center;
  flex: none;
  color: var(--color-primary);
  background: var(--color-primary-soft);
  border-radius: var(--radius-full);
}

.xiaotuan:has(img) {
  background: transparent;
}

img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
