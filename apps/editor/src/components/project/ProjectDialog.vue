<script setup lang="ts">
/** 新建场景和编辑场景信息共用的对话框：标题、描述。 */
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  modelValue: boolean
  title: string
  confirmText: string
  /** 打开时填进输入框的内容。 */
  initial?: { name: string; description: string } | null
  busy?: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  submit: [value: { name: string; description: string }]
}>()
const name = ref('')
const description = ref('')
const attempted = ref(false)
const error = computed(() =>
  attempted.value && (name.value.trim().length < 2 || name.value.trim().length > 40) ? '标题为 2–40 个字符' : '',
)

watch(
  () => props.modelValue,
  open => {
    if (!open) return
    name.value = props.initial?.name ?? ''
    description.value = props.initial?.description ?? ''
    attempted.value = false
  },
)

function submit(): void {
  if (props.busy) return
  const text = name.value.trim()
  attempted.value = true
  if (error.value) return
  emit('submit', { name: text, description: description.value.trim() })
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="420px"
    align-center
    append-to-body
    class="studio-dialog"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <label class="field">
      <span>标题</span>
      <input
        v-model="name"
        :aria-invalid="!!error"
        class="s-input"
        maxlength="40"
        placeholder="例如：深圳储能产业园"
        autofocus
        data-testid="project-name-input"
        @keydown.enter.prevent="submit"
      />
      <small v-if="error" class="field__error">{{ error }}</small>
    </label>
    <label class="field">
      <span>描述 <small>选填</small></span>
      <textarea
        v-model="description"
        class="s-textarea"
        rows="3"
        maxlength="200"
        placeholder="简要描述这个场景的用途"
        data-testid="project-description-input"
      />
    </label>
    <template #footer>
      <button class="s-btn" @click="emit('update:modelValue', false)">取消</button>
      <button class="s-btn s-btn--primary" :disabled="busy" data-testid="project-create" @click="submit">
        {{ confirmText }}
      </button>
    </template>
  </el-dialog>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--s-fg-2);
  font-size: 12px;
  font-weight: 550;
}
.field small {
  font-weight: 400;
}
.field span small {
  margin-left: 4px;
  color: var(--s-fg-3);
}
.field :is(input, textarea) {
  font-weight: 400;
}
.field + .field {
  margin-top: 16px;
}
.field .s-input {
  height: 35px;
  font-size: 13px;
}
.field .s-textarea {
  font-size: 13px;
  resize: vertical;
}
.field__error {
  color: var(--s-danger);
}
</style>
