<script setup lang="ts">
/** 新建场景和编辑场景信息共用的对话框：标题、描述。 */
import { computed, ref, watch } from 'vue'
import type { ProjectFields, PublishStatus } from '@/api/adapter'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const props = defineProps<{
  modelValue: boolean
  title: string
  confirmText: string
  /** 打开时填进输入框的内容。 */
  initial?: ProjectFields | null
  busy?: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  submit: [value: ProjectFields]
}>()
const name = ref('')
const description = ref('')
const publishStatus = ref<PublishStatus>('unpublished')
const statusOptions = [
  { value: 'unpublished', label: '未发布' },
  { value: 'published', label: '已发布' },
] as const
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
    publishStatus.value = props.initial?.publishStatus ?? 'unpublished'
    attempted.value = false
  },
)

function submit(): void {
  if (props.busy) return
  const text = name.value.trim()
  attempted.value = true
  if (error.value) return
  const fields: ProjectFields = { name: text, description: description.value.trim() }
  if (props.initial && publishStatus.value !== (props.initial.publishStatus ?? 'unpublished'))
    fields.publishStatus = publishStatus.value
  emit('submit', fields)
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
    <div v-if="initial" class="field field--status">
      <span>发布状态</span>
      <UiSegmented v-model="publishStatus" :options="statusOptions" aria-label="发布状态" />
    </div>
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
.field--status {
  flex-direction: row;
  align-items: center;
  gap: 20px;
}
.field--status :deep(.ui-seg) {
  max-width: 180px;
}
.field--status :deep(.ui-seg__item) {
  height: 26px;
  font-size: 12px;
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
