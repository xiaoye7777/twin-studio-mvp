<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { qualityLabels, type PrimitiveShape, type QualitySetting } from '@twin-studio/core'
import UiDropdown from '@/components/ui/UiDropdown.vue'
import type { MenuSections } from '@/components/ui/menu'
import { useSession } from '@/studio/context'
import { useShell } from '@/studio/shell'

const emit = defineEmits<{ save: [] }>()
const router = useRouter()
const session = useSession()
const shell = useShell()
const ui = session.ui
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
const fileMenu = computed<MenuSections>(() => [
  [
    {
      label: '保存',
      shortcut: mod + 'S',
      disabled: ['saved', 'saving'].includes(ui.saveState),
      action: () => emit('save'),
    },
  ],
  [{ label: '返回场景列表', action: () => void router.push('/scenes') }],
])
const editMenu = computed<MenuSections>(() => {
  const nodes = session.selectedNodes
  const whole = nodes.length > 0 && !ui.selectedPart
  const movable = whole && nodes.some(node => node.kind !== 'panel')
  return [
    [
      {
        label: `撤销 ${ui.undoLabel}`.trim(),
        shortcut: mod + 'Z',
        disabled: !ui.canUndo,
        action: () => session.undo(),
      },
      {
        label: `重做 ${ui.redoLabel}`.trim(),
        shortcut: mod + '⇧Z',
        disabled: !ui.canRedo,
        action: () => session.redo(),
      },
    ],
    [
      { label: '复制', shortcut: mod + 'C', disabled: !whole, action: () => session.nodes.copySelection() },
      { label: '粘贴', shortcut: mod + 'V', disabled: !ui.hasClipboard, action: () => session.nodes.paste() },
      { label: '创建副本', shortcut: mod + 'D', disabled: !whole, action: () => session.nodes.duplicateSelection() },
      {
        label: '阵列复制…',
        disabled: !whole || !session.transformIds.length,
        action: () => {
          shell.dialog = 'array'
        },
      },
      { label: '删除', shortcut: 'Del', disabled: !whole, action: () => session.nodes.deleteSelection() },
    ],
    [
      { label: '组合', shortcut: mod + 'G', disabled: !movable, action: () => session.nodes.groupSelection() },
      {
        label: '取消组合',
        shortcut: mod + '⇧G',
        disabled: !whole || !nodes.some(node => node.kind === 'group'),
        action: () => session.nodes.ungroupSelection(),
      },
      { label: '放到地面', shortcut: 'End', disabled: !movable, action: () => session.nodes.dropToGround() },
      {
        label: '全选',
        shortcut: mod + 'A',
        disabled: session.drawingActive || !!ui.placing,
        action: () => session.selectAll(),
      },
      { label: '框选', shortcut: 'Shift + 拖动', action: () => session.setTool('marquee') },
    ],
  ]
})
const shapes: [PrimitiveShape, string][] = [
  ['box', '立方体'],
  ['plane', '平面'],
  ['cylinder', '圆柱'],
  ['sphere', '球体'],
  ['cone', '圆锥'],
]
const addMenu: MenuSections = [
  [
    {
      label: '模型（资源库）',
      action: () => {
        shell.dockOpen = true
      },
    },
  ],
  shapes.map(([shape, label]) => ({ label, action: () => session.nodes.addPrimitive(shape, label) })),
  [
    { label: '能流线（绘制）', action: () => session.setTool('flow') },
    { label: '区域（绘制）', action: () => session.setTool('area') },
    { label: '标签组', action: () => session.panels.addGroup() },
    { label: '空分组', action: () => session.nodes.addGroup() },
  ],
]
const qualities: QualitySetting[] = ['auto', 'low', 'medium', 'high']
const currentQuality = computed(() => ui.stats.setting)
const viewMenu = computed<MenuSections>(() => {
  const helpers = session.doc.value.settings.helpers
  return [
    [
      {
        label: '网格',
        checked: helpers.grid,
        checkbox: true,
        action: () => session.updateSettings(s => void (s.helpers.grid = !s.helpers.grid), '网格'),
      },
      {
        label: session.doc.value.settings.ground.enabled ? '删除默认地面' : '恢复默认地面',
        action: () => session.toggleGround(),
      },
      {
        label: '坐标轴',
        checked: helpers.axes,
        checkbox: true,
        action: () => session.updateSettings(s => void (s.helpers.axes = !s.helpers.axes), '坐标轴'),
      },
      {
        label: '底部面板（资源）',
        checked: shell.dockOpen,
        checkbox: true,
        action: () => {
          shell.dockOpen = !shell.dockOpen
        },
      },
    ],
    [
      {
        label: '聚焦选中',
        shortcut: 'F',
        disabled: !session.selection.value.length,
        action: () => void session.focusSelection(),
      },
      { label: '透视', shortcut: '0', action: () => void session.viewFrom('perspective') },
      { label: '顶视图', shortcut: '7', action: () => void session.viewFrom('top') },
      { label: '前视图', shortcut: '1', action: () => void session.viewFrom('front') },
      { label: '右视图', shortcut: '3', action: () => void session.viewFrom('right') },
      { label: '设当前视角为初始视角', action: () => session.cameras.setOpeningView() },
    ],
    qualities.map(value => ({
      label: '画质：' + qualityLabels[value],
      checked: currentQuality.value === value,
      action: () => session.setQuality(value),
    })),
    [
      {
        label: '性能体检…',
        action: () => {
          shell.dialog = 'performance'
        },
      },
      {
        label: '快捷键',
        shortcut: '?',
        action: () => {
          shell.dialog = 'shortcuts'
        },
      },
    ],
  ]
})
const menus = computed(() => [
  { id: 'file', label: '文件', sections: fileMenu.value },
  { id: 'edit', label: '编辑', sections: editMenu.value },
  { id: 'add', label: '添加', sections: addMenu },
  {
    id: 'view',
    label: '视图',
    sections: viewMenu.value,
  },
])
</script>
<template>
  <nav class="studio-menus" aria-label="编辑器菜单">
    <UiDropdown v-for="menu in menus" :key="menu.id" :sections="menu.sections" :width="230">
      <template #default="{ open, toggle }">
        <button
          type="button"
          class="drop-menu"
          :class="{ 'is-open': open }"
          aria-haspopup="menu"
          :aria-expanded="open"
          :data-testid="'menu-' + menu.id"
          @click="toggle"
        >
          {{ menu.label }}
        </button>
      </template>
    </UiDropdown>
  </nav>
</template>
<style scoped>
.studio-menus {
  display: flex;
  flex-shrink: 0;
  gap: 1px;
  padding-left: 6px;
  border-left: 1px solid var(--s-line);
}
.drop-menu {
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--s-radius-sm);
  background: transparent;
  color: var(--s-fg-2);
  font-size: 12px;
  cursor: pointer;
}
.drop-menu:hover,
.drop-menu.is-open {
  background: var(--s-hover);
  color: var(--s-fg);
}
</style>
