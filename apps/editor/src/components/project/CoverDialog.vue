<script setup lang="ts">
import { ElMessage } from 'element-plus'
import FileDropZone from '@/components/ui/FileDropZone.vue'
import { onBeforeUnmount, ref } from 'vue'
import type { ProjectInfo } from '@/api/adapter'
import { useProjectStore } from '@/stores/project'

const props = defineProps<{ project: ProjectInfo }>()
const emit = defineEmits<{ close: [] }>()
const store = useProjectStore()
const image = ref<Blob | null>(null)
const preview = ref('')
const error = ref('')
const preparing = ref(false)
const saving = ref(false)
let generation = 0

function clearPreview(): void {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = ''
  image.value = null
}

onBeforeUnmount(() => {
  generation++
  clearPreview()
})

/** 预览和上传使用同一张与卡片比例一致的 JPEG。 */
async function prepareCover(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('无法读取这张图片，请重新选择。')
  })
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法生成封面预览。')
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height)
    const w = canvas.width / scale
    const h = canvas.height / scale
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, (bitmap.width - w) / 2, (bitmap.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
  }
  const result = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86))
  if (!result || result.size > 1024 ** 2) throw new Error('图片处理失败，请换一张图片重试。')
  return result
}

async function select([file]: File[]): Promise<void> {
  if (!file) return
  const request = ++generation
  clearPreview()
  error.value = ''
  preparing.value = true
  try {
    const cover = await prepareCover(file)
    if (request !== generation) return
    preview.value = URL.createObjectURL(cover)
    image.value = cover
  } catch (cause) {
    if (request === generation) error.value = cause instanceof Error ? cause.message : '无法读取图片。'
  } finally {
    if (request === generation) preparing.value = false
  }
}

async function save(): Promise<void> {
  if (!image.value || saving.value) return
  saving.value = true
  error.value = ''
  try {
    await store.replaceCover(props.project.id, image.value)
    ElMessage.success('项目卡片封面已更新')
    emit('close')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '上传失败，请重试。'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="更改封面"
    width="480px"
    align-center
    append-to-body
    class="studio-dialog"
    :show-close="!saving"
    :close-on-click-modal="!saving"
    :close-on-press-escape="!saving"
    @close="emit('close')"
  >
    <p class="cover-caption">
      <strong>{{ project.name }}</strong
      ><span>16:9</span>
    </p>
    <FileDropZone
      accept="image/jpeg,image/png,image/webp"
      :label="preparing ? '正在生成预览…' : preview || project.coverUrl ? '替换图片' : '选择封面图片'"
      hint="拖入 JPG、PNG 或 WebP 图片"
      :preview="preview || project.coverUrl || undefined"
      :alt="project.name + '的封面预览'"
      input-label="选择封面图片"
      :disabled="saving"
      @select="select"
    />
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <template #footer>
      <button class="s-btn" :disabled="saving" @click="emit('close')">取消</button>
      <button class="s-btn s-btn--primary" :disabled="!image || saving" @click="save">
        {{ saving ? '正在上传…' : '保存封面' }}
      </button>
    </template>
  </el-dialog>
</template>

<style scoped>
.cover-caption {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin: 0 0 12px;
  color: var(--s-fg-2);
}
.cover-caption span {
  flex: none;
  font: 12px var(--s-mono);
}
.error {
  margin-top: 12px;
  color: var(--s-danger);
}
</style>
