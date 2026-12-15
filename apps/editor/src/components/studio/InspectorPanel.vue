<script setup lang="ts">
/** 右栏：选中对象时是属性和数据；选中标签组时是模板配置；什么都没选时是场景的环境和数据接口。 */
import { computed } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { nodeKindLabels, useSession } from '@/studio/context'
import { useShell } from '@/studio/shell'
import NodeInteractions from './inspector/NodeInteractions.vue'
import NodeEffects from './inspector/NodeEffects.vue'
import NodeData from './inspector/NodeData.vue'
import UiRow from '@/components/ui/UiRow.vue'
import NodeProperties from './inspector/NodeProperties.vue'
import PanelGroupInspector from './inspector/PanelGroupInspector.vue'
import SceneData from './inspector/SceneData.vue'
import SceneEnvironment from './inspector/SceneEnvironment.vue'

const session = useSession()
const shell = useShell()
const nodes = computed(() => session.selection.value.flatMap(id => session.node(id) ?? []))
const model = computed(() => (nodes.value.length === 1 && nodes.value[0]?.kind === 'model' ? nodes.value[0] : null))
const parts = computed(() => {
  void session.ui.syncRevision
  return model.value ? session.sync.partsOf(model.value.id) : []
})
const partOptions = computed(() => [
  { value: '', label: '整个模型' },
  ...parts.value.map(part => ({ value: part.id, label: part.name })),
])
const panelGroup = computed(() => {
  const node = nodes.value.length === 1 ? nodes.value[0]! : null
  return node?.kind === 'panel-group' ? node : null
})
const title = computed(() => {
  if (!nodes.value.length) return '场景'
  if (nodes.value.length > 1) return `已选 ${nodes.value.length} 个对象`
  return nodeKindLabels[nodes.value[0]!.kind] ?? '对象'
})
const nodeTabs = [
  { id: 'properties', label: '属性' },
  { id: 'data', label: '数据' },
  { id: 'effects', label: '特效' },
  { id: 'interactions', label: '交互' },
] as const
function selectTab(tab: (typeof nodeTabs)[number]['id']): void {
  shell.nodeTab = tab
  if (model.value && (tab === 'interactions' || tab === 'effects')) session.select([model.value.id])
}
const sceneTabs = [
  { id: 'environment', label: '环境' },
  { id: 'data', label: '数据' },
] as const
</script>

<template>
  <aside class="s-panel inspector" data-testid="inspector">
    <div class="s-panel-head">
      <span v-if="panelGroup" class="s-tab is-active">模板</span>
      <template v-else-if="nodes.length">
        <button
          v-for="tab in nodeTabs"
          :key="tab.id"
          class="s-tab"
          :class="{ 'is-active': shell.nodeTab === tab.id }"
          :data-testid="`inspector-tab-${tab.id}`"
          @click="selectTab(tab.id)"
        >
          {{ tab.label }}
        </button>
      </template>
      <template v-else>
        <button
          v-for="tab in sceneTabs"
          :key="tab.id"
          class="s-tab"
          :class="{ 'is-active': shell.sceneTab === tab.id }"
          :data-testid="`scene-tab-${tab.id}`"
          @click="shell.sceneTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </template>
      <button
        v-if="panelGroup || (nodes.length ? shell.nodeTab : shell.sceneTab) === 'data'"
        class="s-btn s-btn--sm inspector__manage"
        @click="shell.managingDeviceTypes = true"
      >
        管理设备类型
      </button>
      <span v-else class="inspector__title">{{ title }}</span>
    </div>
    <div class="s-scroll">
      <UiRow v-if="model && parts.length && ['properties', 'data'].includes(shell.nodeTab)" label="编辑目标">
        <el-select-v2
          class="s-select"
          aria-label="选择模型部件"
          :model-value="session.ui.selectedPart"
          :options="partOptions"
          :empty-values="[undefined, null]"
          :suffix-icon="ChevronDown"
          :item-height="30"
          placement="bottom-start"
          :fallback-placements="['top-start']"
          :offset="9"
          popper-class="s-select-popup"
          filterable
          :persistent="false"
          @update:model-value="session.selectPart(model.id, $event)"
        />
      </UiRow>
      <PanelGroupInspector v-if="panelGroup" :key="panelGroup.id" :node="panelGroup" />
      <template v-else-if="nodes.length">
        <NodeProperties v-if="shell.nodeTab === 'properties'" :nodes="nodes" />
        <NodeData v-else-if="shell.nodeTab === 'data'" :nodes="nodes" />
        <NodeEffects v-else-if="shell.nodeTab === 'effects'" :nodes="nodes" />
        <NodeInteractions v-else :nodes="nodes" />
      </template>
      <SceneEnvironment v-else-if="shell.sceneTab === 'environment'" />
      <SceneData v-else />
    </div>
  </aside>
</template>

<style scoped>
.inspector__manage {
  margin-left: auto;
}
.inspector__title {
  overflow: hidden;
  margin-left: auto;
  padding-right: 6px;
  color: var(--s-fg-3);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
