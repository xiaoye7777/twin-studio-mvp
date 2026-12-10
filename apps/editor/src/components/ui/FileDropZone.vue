<script setup lang="ts">
import { Upload } from 'lucide-vue-next'
import { ref } from 'vue'

const props = defineProps<{
  accept: string
  label: string
  hint: string
  multiple?: boolean
  disabled?: boolean
  preview?: string
  alt?: string
  inputLabel?: string
  testid?: string
}>()
const emit = defineEmits<{ select: [files: File[]] }>()
const input = ref<HTMLInputElement>()
const over = ref(false)

function pick(event: Event): void {
  const field = event.target as HTMLInputElement
  if (field.files?.length && !props.disabled) emit('select', Array.from(field.files))
  field.value = ''
}

function drop(event: DragEvent): void {
  over.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length && !props.disabled) emit('select', props.multiple ? files : files.slice(0, 1))
}
</script>

<template>
  <button
    class="drop-zone"
    :class="{ 'is-over': over && !disabled, 'has-preview': preview }"
    type="button"
    :disabled="disabled"
    @click="input?.click()"
    @dragover.prevent="over = true"
    @dragleave="over = false"
    @drop.prevent="drop"
  >
    <img v-if="preview" :src="preview" :alt="alt ?? ''" />
    <span class="drop-zone__icon"><Upload :size="21" aria-hidden="true" /></span>
    <span class="drop-zone__copy"
      ><strong>{{ label }}</strong
      ><small>{{ hint }}</small></span
    >
  </button>
  <input
    ref="input"
    type="file"
    hidden
    :accept="accept"
    :multiple="multiple"
    :disabled="disabled"
    :aria-label="inputLabel ?? label"
    :data-testid="testid"
    @change="pick"
  />
</template>

<style scoped>
.drop-zone {
  position: relative;
  isolation: isolate;
  display: flex;
  width: 100%;
  min-height: 156px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  overflow: hidden;
  background: color-mix(in srgb, var(--s-accent-soft) 28%, var(--s-panel));
  border: 1px dashed var(--s-accent-line);
  border-radius: 11px;
  color: var(--s-fg);
  cursor: pointer;
}
.drop-zone > * {
  pointer-events: none;
}
.drop-zone:is(:hover, .is-over):enabled {
  background: var(--s-accent-soft);
  border-color: var(--s-accent);
}
.drop-zone:focus-visible,
.drop-zone.is-over {
  outline: 2px solid var(--s-accent);
  outline-offset: 2px;
}
.drop-zone:disabled {
  cursor: progress;
}
.drop-zone__icon {
  display: grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border: 1px solid var(--s-accent-line);
  border-radius: 12px;
  background: var(--s-panel);
  color: var(--s-accent-2);
}
.drop-zone__copy {
  display: grid;
  gap: 4px;
}
.drop-zone strong {
  font-size: 14px;
  font-weight: 600;
}
.drop-zone small {
  font-size: 12px;
  color: var(--s-fg-2);
}
.drop-zone.has-preview {
  aspect-ratio: 16 / 9;
  min-height: 0;
  flex-direction: row;
  justify-content: start;
  align-items: end;
  border-style: solid;
  text-align: start;
  color: white;
}
.has-preview img,
.has-preview::before {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -2;
}
.has-preview::before {
  content: '';
  z-index: -1;
  background: linear-gradient(transparent 36%, rgb(10 18 26 / 0.86));
}
.has-preview small {
  color: white;
}
</style>
