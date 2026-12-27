<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ChatMessage } from './types'

defineProps<{ message: ChatMessage; retryable: boolean; editable: boolean }>()
defineEmits<{ retry: []; edit: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="message.issue" class="reply-issue">
    <div role="status">{{ t(message.issue) }}</div>
    <div class="actions">
      <button v-if="retryable" type="button" @click="$emit('retry')">{{ t('common.retry') }}</button>
      <button v-if="editable" type="button" @click="$emit('edit')">{{ t('companion.edit') }}</button>
      <details v-if="message.requestId">
        <summary>{{ t('companion.trace', { n: message.attempt }) }}</summary>
        <code>{{ message.requestId }}/{{ message.attempt }}</code>
      </details>
    </div>
  </div>
</template>

<style scoped>
.reply-issue {
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin-top: var(--space-1);
}
button, summary {
  cursor: pointer;
  padding-block: var(--space-1);
}
button {
  background: transparent;
  border: 0;
  padding-inline: 0;
  font: inherit;
  color: var(--color-primary);
  font-weight: 600;
}
details {
  font-size: var(--text-xs);
  min-width: 0;
}
code { user-select: all; }
</style>
