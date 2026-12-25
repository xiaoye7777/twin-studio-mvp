<script setup lang="ts">
/** 三维视口：画布、左侧编辑快捷栏、顶部固定视角、接收拖进来的模型、放置面板和预览的提示、右键菜单。 */
import { ElMessage } from 'element-plus'
import { Expand, BoxSelect, MousePointer2, Move, Rotate3d, Scaling, Spline, SquareDashed, Ruler } from 'lucide-vue-next'
import { computed, inject, ref } from 'vue'
import { ASSET_DRAG_MIME, readAssetDrag } from '@/library/assetDrag'
import { useShell } from '@/studio/shell'
import { SessionKey } from '@/studio/context'
import type { DrawingTool } from '@/studio/session/ViewportDrawing'
import type { EditorTool } from '@/studio/EditorSession'
import ViewportMenu from './ViewportMenu.vue'

const shell = useShell()
const canvas = ref<HTMLCanvasElement>()
const sessionRef = inject(SessionKey)!
const dropping = ref(false)
defineExpose({ canvas })

const session = computed(() => sessionRef.value)
const ui = computed(() => sessionRef.value?.ui ?? null)
const nodeCount = computed(() => sessionRef.value?.doc.value.nodes.length ?? 0)
const editing = computed(() => ui.value?.mode === 'edit')
const tools: Array<{ id: EditorTool; icon: unknown; label: string; key: string }> = [
  { id: 'select', icon: MousePointer2, label: '选择', key: 'Q' },
  { id: 'marquee', icon: BoxSelect, label: '框选', key: 'Shift + 拖动' },
  { id: 'translate', icon: Move, label: '移动', key: 'W' },
  { id: 'rotate', icon: Rotate3d, label: '旋转', key: 'E' },
  { id: 'scale', icon: Scaling, label: '等比缩放', key: 'R' },
]
const drawingTools = [
  { id: 'flow', icon: Spline, label: '绘制能流线' },
  { id: 'area', icon: SquareDashed, label: '绘制区域' },
  { id: 'distance', icon: Ruler, label: '测距' },
] as const satisfies ReadonlyArray<{ id: DrawingTool; icon: unknown; label: string }>
const placingGroup = computed(() => (ui.value?.placing ? session.value?.node(ui.value.placing) : null))

const qualityLabel = computed(() => {
  const stats = ui.value?.stats
  if (!stats) return ''
  const names = { low: '流畅', medium: '均衡', high: '高清' } as const
  return `${stats.setting === 'auto' ? '自动 · ' : ''}${names[stats.quality]}`
})

function triangles(count: number): string {
  return count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${(count / 1e3).toFixed(0)}K` : String(count)
}

function onDragOver(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes(ASSET_DRAG_MIME) || !editing.value) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dropping.value = true
}

function onDrop(event: DragEvent): void {
  event.preventDefault()
  dropping.value = false
  const current = session.value
  const payload = readAssetDrag(event.dataTransfer)
  if (!current?.ui.ready || payload?.type !== 'asset' || !editing.value) return
  try {
    if (current.drawingActive) current.setTool('select')
    current.nodes.addModel(
      payload.assetId,
      payload.name,
      current.engine.pointAt(event.clientX, event.clientY),
      payload.scale,
      payload.filename,
    )
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '放置模型失败')
  }
}
</script>

<template>
  <div
    class="viewport"
    :class="{
      'is-dropping': dropping,
      'is-placing': !!ui?.placing || session?.drawingActive || ui?.tool === 'marquee' || !!ui?.marquee,
    }"
    data-testid="viewport"
    @dragover="onDragOver"
    @dragleave="dropping = false"
    @drop="onDrop"
  >
    <canvas ref="canvas" class="viewport__canvas" data-testid="viewport-canvas" aria-label="三维场景" tabindex="-1" />

    <template v-if="session && ui?.ready">
      <div
        v-if="editing && ui.marquee"
        class="viewport__marquee"
        data-testid="marquee"
        :style="{
          left: ui.marquee.left + 'px',
          top: ui.marquee.top + 'px',
          width: ui.marquee.width + 'px',
          height: ui.marquee.height + 'px',
        }"
      />
      <div v-if="editing && ui.tool === 'marquee' && !ui.placing" class="viewport__hint s-float" role="status">
        拖动框选 · Ctrl / ⌘ 追加 · Esc 退出
      </div>
      <!-- 编辑快捷栏 -->
      <div v-if="editing" class="viewport__tools s-float" data-testid="viewport-tools">
        <button
          v-for="tool in tools"
          :key="tool.id"
          class="s-icon-btn"
          :class="{ 'is-active': ui.tool === tool.id }"
          :title="`${tool.label}（${tool.key}）`"
          :aria-label="tool.label"
          :aria-pressed="ui.tool === tool.id"
          :data-testid="`tool-${tool.id}`"
          @click="session.setTool(tool.id === 'marquee' && ui.tool === tool.id ? 'select' : tool.id)"
        >
          <component :is="tool.icon" :size="15" />
        </button>
        <button
          v-for="tool in drawingTools"
          :key="tool.id"
          class="s-icon-btn"
          :class="{ 'is-active': ui.tool === tool.id }"
          :aria-pressed="ui.tool === tool.id"
          :title="tool.label"
          :aria-label="tool.label"
          :data-testid="`tool-${tool.id}`"
          @click="session.setTool(ui.tool === tool.id ? 'select' : tool.id)"
        >
          <component :is="tool.icon" :size="15" />
        </button>
      </div>

      <button
        v-if="editing && ui.measurementCount"
        class="viewport__clear-rulers s-float s-btn"
        data-testid="clear-rulers"
        @click="session.drawing.clearMeasurements()"
      >
        清除测距标记（{{ ui.measurementCount }}）
      </button>

      <!-- 固定视角 -->
      <div class="viewport__views s-float" data-testid="viewport-views">
        <button
          class="viewport__view"
          title="透视（0）"
          data-testid="view-perspective"
          @click="session.viewFrom('perspective')"
        >
          透视
        </button>
        <button class="viewport__view" title="顶视图（7）" data-testid="view-top" @click="session.viewFrom('top')">
          顶
        </button>
        <button class="viewport__view" title="前视图（1）" data-testid="view-front" @click="session.viewFrom('front')">
          前
        </button>
        <button class="viewport__view" title="右视图（3）" data-testid="view-right" @click="session.viewFrom('right')">
          右
        </button>
        <span class="viewport__sep" />
        <button class="s-icon-btn" title="全景" data-testid="view-all" @click="session.engine.fitAll()">
          <Expand :size="14" />
        </button>
      </div>

      <div v-if="!editing" class="viewport__badge s-float">
        <span class="s-dot" />预览模式 ·
        {{ ui.previewEventName ? `通知大屏：${ui.previewEventName}` : '点击对象查看数据' }} ·
        <span class="s-kbd">Esc</span> 退出
      </div>
      <div v-if="editing && session.drawingActive" class="viewport__hint s-float" role="status">
        <span v-if="ui.tool === 'distance'">总距离 {{ ui.distance.toFixed(2) }} 米 · </span>

        {{
          ui.drawingError ||
          (ui.drawingPoints
            ? '已取 ' + ui.drawingPoints + ' 点'
            : ui.tool === 'area'
              ? '沿地面选取至少三个顶点'
              : '单击起点')
        }}
        · 单击加点 · 双击或回车完成 · Esc 取消
      </div>
      <div v-if="placingGroup" class="viewport__hint s-float" data-testid="placing-hint">
        往「{{ placingGroup.name }}」添加面板：在场景里单击放置 · <span class="s-kbd">Esc</span> 或右键结束
      </div>

      <button
        type="button"
        class="viewport__stats"
        data-testid="viewport-stats"
        title="打开性能体检"
        @click="shell.dialog = 'performance'"
      >
        <span>{{ nodeCount }} 个对象</span>
        <span>{{ triangles(ui.stats.triangles) }} 三角面</span>
        <span :class="{ 'is-low': ui.stats.fps < 30 }">{{ ui.stats.fps }} FPS</span>
        <span>{{ qualityLabel }}</span>
      </button>

      <ViewportMenu />
    </template>

    <div v-if="ui && !ui.ready" role="status" class="viewport__overlay">
      <template v-if="ui.error">
        <strong>场景无法打开</strong>
        <span>{{ ui.error }}</span>
      </template>
      <template v-else><span class="viewport__spinner" />正在加载场景…</template>
    </div>
    <div v-if="ui?.warnings.length" role="status" class="viewport__warning">{{ ui.warnings.join('；') }}</div>
  </div>
</template>

<style scoped>
.viewport {
  position: relative;
  min-height: 0;
  flex: 1;
  overflow: hidden;
  background: var(--s-canvas);
}
.viewport.is-dropping::after {
  position: absolute;
  inset: 8px;
  border: 1.5px dashed var(--s-accent-line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--s-accent) 6%, transparent);
  pointer-events: none;
  content: '';
}
.viewport__canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
}
.viewport.is-placing .viewport__canvas {
  cursor: crosshair;
}
.viewport__marquee {
  position: absolute;
  box-sizing: border-box;
  pointer-events: none;
  border: 1px solid var(--s-accent);
  background: color-mix(in srgb, var(--s-accent) 16%, transparent);
}
.viewport__tools {
  position: absolute;
  top: 10px;
  left: 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
}
.viewport__views {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 3px;
}
.viewport__sep {
  width: 1px;
  height: 16px;
  margin: 0 3px;
  background: var(--s-line-2);
}
.viewport__view {
  height: 26px;
  min-width: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--s-fg-2);
  font-size: 11.5px;
  cursor: pointer;
}
.viewport__view:hover {
  background: var(--s-hover);
  color: var(--s-fg);
}
.viewport__clear-rulers {
  position: absolute;
  right: 10px;
  bottom: 10px;
}
.viewport__badge {
  position: absolute;
  top: 12px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  color: var(--s-fg-2);
  transform: translateX(-50%);
}
.viewport__badge .s-dot {
  color: var(--s-ok);
}
.viewport__hint {
  position: absolute;
  bottom: 14px;
  pointer-events: none;
  left: 50%;
  padding: 7px 14px;
  color: var(--s-fg);
  font-size: 12px;
  transform: translateX(-50%);
  white-space: nowrap;
}
.viewport__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: var(--s-canvas);
  color: var(--s-fg-2);
}
.viewport__overlay strong {
  color: var(--s-danger);
  font-size: 14px;
}

.viewport__spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--s-line-2);
  border-top-color: var(--s-accent);
  border-radius: 50%;
  animation: viewport-spin 0.9s linear infinite;
}
@keyframes viewport-spin {
  to {
    transform: rotate(360deg);
  }
}
.viewport__stats {
  position: absolute;
  bottom: 10px;
  left: 10px;
  display: flex;
  gap: 10px;
  padding: 4px 9px;
  border-radius: 5px;
  background: var(--s-float);
  color: var(--s-fg-2);
  font-family: var(--s-mono);
  font-size: 10.5px;
  border: 0;
  cursor: pointer;
}
.viewport__stats .is-low {
  color: var(--s-warn);
}
.viewport__warning {
  position: absolute;
  bottom: 38px;
  left: 10px;
  max-width: 420px;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(69, 26, 3, 0.86);
  color: #fde68a;
  font-size: 12px;
}
</style>
