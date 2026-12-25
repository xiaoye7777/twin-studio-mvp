<script setup lang="ts">
import { useShell } from '@/studio/shell'

const shell = useShell()
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
const shortcuts = [
  ['Q / W / E / R', '选择 / 移动 / 旋转 / 等比缩放'],
  [mod + '+A', '全选未锁定的顶层对象'],
  ['Shift / ' + mod + ' + 单击', '多选或取消选中'],
  ['Shift + 拖动', '框选（加 ' + mod + ' 追加）'],
  ['Shift + 单击', '场景树连续选择'],
  ['Alt + 单击', '直接选中组内对象'],
  ['方向键 / PageUp、PageDown', '水平微调 / 升降（Shift ×10）'],
  ['F', '聚焦选中对象或部件'],
  ['0 / 7 / 1 / 3', '透视 / 顶 / 前 / 右视图'],
  ['P / Esc', '进入 / 退出预览'],
  [mod + '+S', '保存场景'],
  [mod + '+Z / ' + mod + '+Shift+Z', '撤销 / 重做'],
  [mod + '+C / V / D', '复制 / 粘贴 / 创建副本'],
  [mod + '+G / ' + mod + '+Shift+G', '组合 / 取消组合'],
  ['H / End / Delete', '切换显隐 / 放到地面 / 删除对象'],
  ['Enter / Backspace / Esc', '完成绘制 / 撤销取点 / 取消绘制'],
]
</script>
<template>
  <el-dialog
    :model-value="true"
    title="快捷键"
    width="440px"
    class="studio-dialog"
    append-to-body
    @close="shell.dialog = null"
  >
    <dl>
      <div v-for="[keys, action] in shortcuts" :key="keys">
        <dt>{{ action }}</dt>
        <dd>
          <kbd>{{ keys }}</kbd>
        </dd>
      </div>
    </dl>
  </el-dialog>
</template>
<style scoped>
dl {
  margin: 0;
  max-height: 65vh;
  overflow: auto;
}
dl div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 0;
  border-bottom: 1px solid var(--s-line);
}
dd {
  margin: 0;
}
kbd {
  color: var(--s-fg-2);
  font-family: var(--s-mono);
}
</style>
