<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getChatStatus } from '@/api/modules/ai'
import { useAsync } from '@/composables/useAsync'

const props = defineProps<{ busy: boolean }>()
const { t, locale } = useI18n()
const { data, loading, error, reload } = useAsync(getChatStatus)
watch(() => props.busy, busy => { if (!busy) void reload() })
</script>

<template>
  <details class="service">
    <summary>
      <span v-if="loading">{{ t('companion.checking') }}</span>
      <span v-else-if="error">{{ t(error.code === 190015 ? 'companion.exam' : 'companion.statusUnknown') }}</span>
      <span v-else-if="data">
        {{ t('companion.serverOnline') }} · {{ t(data.configured ? 'companion.configured' : 'companion.noModel') }}
      </span>
    </summary>
    <span v-if="data && !error && !loading">
      {{ data.lastSuccessAt
        ? t('companion.lastReply', { time: new Date(data.lastSuccessAt).toLocaleString(locale) })
        : t('companion.noSuccess') }}
    </span>
    <button type="button" :disabled="loading" @click="reload">{{ t('companion.checkAgain') }}</button>
  </details>
</template>

<style scoped>
.service {
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  padding-block: var(--space-1);
}
button {
  background: transparent;
  border: none;
  padding: var(--space-1) var(--space-2);
  color: var(--color-primary);
  font: inherit;
  cursor: pointer;
}
</style>
