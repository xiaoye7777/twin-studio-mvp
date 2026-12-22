<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { Box, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import FileDropZone from '@/components/ui/FileDropZone.vue'
import { useAssetStore } from '@/stores/assets'

interface Entry {
  id: number
  file: File
  title: string
  pending: boolean
  invalid: boolean
  message: string
  thumbnail: Blob | null
  preview: string
}

const emit = defineEmits<{ close: [] }>()
const store = useAssetStore()
const entries = ref<Entry[]>([])
const busy = ref(false)
const error = ref('')
let nextId = 0
let mounted = true
const ready = computed(
  () => entries.value.length && entries.value.every(e => !e.pending && !e.invalid && e.title.trim()),
)

function remove(row: Entry): void {
  if (row.preview) URL.revokeObjectURL(row.preview)
  entries.value = entries.value.filter(item => item.id !== row.id)
}

onBeforeUnmount(() => {
  mounted = false
  for (const entry of entries.value) if (entry.preview) URL.revokeObjectURL(entry.preview)
})

async function prepare(row: Entry): Promise<void> {
  const exists = () => mounted && entries.value.some(e => e.id === row.id)
  try {
    if (!/\.glb$/i.test(row.file.name)) throw new Error('请选择 .glb 模型文件')
    if (row.file.size > 128 * 1024 ** 2) throw new Error('模型不能超过 128 MiB')
    const bytes = new DataView(await row.file.slice(0, 12).arrayBuffer())
    if (
      bytes.byteLength !== 12 ||
      bytes.getUint32(0, true) !== 0x46546c67 ||
      bytes.getUint32(4, true) !== 2 ||
      bytes.getUint32(8, true) !== row.file.size
    )
      throw new Error('文件不是有效的 GLB 2.0 模型')
    const { modelThumbnail } = await import('@/library/modelThumbnail')
    const thumbnail = await modelThumbnail(async () => (exists() ? row.file : null)).catch(() => null)
    if (!exists()) return
    row.thumbnail = thumbnail
    if (thumbnail) row.preview = URL.createObjectURL(thumbnail)
    else row.message = '无法生成预览，可继续上传'
  } catch (cause) {
    row.invalid = true
    row.message = cause instanceof Error ? cause.message : '文件读取失败'
  } finally {
    row.pending = false
  }
}

function select(files: File[]): void {
  for (const file of files) {
    const row = reactive<Entry>({
      id: nextId++,
      file,
      title: file.name.replace(/\.glb$/i, '').slice(0, 100),
      pending: true,
      invalid: false,
      message: '',
      thumbnail: null,
      preview: '',
    })
    entries.value.push(row)
    void prepare(row)
  }
  error.value = ''
}

async function upload(): Promise<void> {
  if (!ready.value || busy.value) return
  busy.value = true
  let uploaded = false
  error.value = ''
  try {
    for (const row of [...entries.value]) {
      const result = await store.upload(row.file, row.title.trim(), row.thumbnail)
      uploaded = true
      if (!result.isNew) ElMessage.info(`相同模型已存在：${result.asset.title}`)
      remove(row)
    }
    emit('close')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '上传失败，请重试'
  } finally {
    if (uploaded) void store.refresh().catch(() => ElMessage.warning('资源库刷新失败，已上传的模型已保留'))
    busy.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="上传模型"
    width="520px"
    align-center
    append-to-body
    class="studio-dialog"
    :show-close="!busy"
    :close-on-press-escape="!busy"
    :close-on-click-modal="!busy"
    @close="emit('close')"
  >
    <FileDropZone
      accept=".glb"
      label="选择 GLB 文件"
      hint="支持拖入多个模型，单个最大 128 MiB"
      multiple
      :disabled="busy"
      testid="upload-input"
      @select="select"
    />
    <div v-if="entries.length" class="files">
      <p class="queue-title">
        待上传模型 <span>{{ entries.length }}</span>
      </p>
      <div v-for="row in entries" :key="row.id" class="file">
        <div class="preview"><img v-if="row.preview" :src="row.preview" alt="模型预览" /><Box v-else :size="24" /></div>
        <div class="details">
          <small :title="row.file.name">{{ row.file.name }}</small>
          <label>标题<input v-model="row.title" class="s-input" maxlength="100" :disabled="busy" /></label>
          <span v-if="row.pending || row.message" :class="row.invalid ? 'error' : 's-hint'">{{
            row.pending ? '正在生成缩略图…' : row.message
          }}</span>
        </div>
        <button class="s-icon-btn" title="移除文件" :disabled="busy" @click="remove(row)"><X :size="14" /></button>
      </div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button class="s-btn" :disabled="busy" @click="emit('close')">取消</button>
      <button class="s-btn s-btn--primary" :disabled="!ready || busy" @click="upload">
        {{ busy ? '上传中…' : '确认上传' }}
      </button>
    </template>
  </el-dialog>
</template>

<style scoped>
.files {
  margin-top: 20px;
}
.queue-title {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--s-fg);
}
.queue-title span {
  margin-inline-start: 4px;
  color: var(--s-fg-3);
  font-variant-numeric: tabular-nums;
}
.file {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding: 12px;
  background: var(--s-panel-2);
  border: 1px solid var(--s-line);
  border-radius: 9px;
}
.preview {
  flex: none;
  width: clamp(44px, 10vw, 66px);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  background: var(--s-panel);
  border-radius: 7px;
  color: var(--s-fg-3);
}
.preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.details {
  min-width: 0;
  flex: 1;
}
.details small {
  display: block;
  color: var(--s-fg-2);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.details label {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 5px;
  font-size: 12px;
  white-space: nowrap;
}
.error {
  color: var(--s-danger);
}
</style>
