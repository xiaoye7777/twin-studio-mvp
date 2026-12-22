<script setup lang="ts">
import { ChevronDown, MousePointerClick, Plus, Trash2 } from 'lucide-vue-next'
import { computed } from 'vue'
import {
  animationPlayModeLabels,
  animationPlayModes,
  type AnimationPlayMode,
  interactionActionLabels,
  interactionActionTypes,
  interactionTriggerLabels,
  interactionTriggers,
  type InteractionAction,
  type SceneInteraction,
  type SceneNodeV2,
  targetForNode,
  newId,
  targetNodeId,
  twinBindingTargetKey,
} from '@twin-studio/core'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiSection from '@/components/ui/UiSection.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiText from '@/components/ui/UiText.vue'
import { applyCabinetPreset } from '@/studio/cabinetPreset'
import { useSession } from '@/studio/context'

const props = defineProps<{ nodes: SceneNodeV2[] }>()
const session = useSession()
const node = computed(() => (props.nodes.length === 1 ? props.nodes[0]! : null))
const source = computed(() => session.selectedTarget)
const items = computed(() => {
  if (!source.value) return []
  const key = twinBindingTargetKey(source.value)
  return (session.doc.value.interactions ?? []).filter(item => twinBindingTargetKey(item.source) === key)
})
const partName = computed(() => {
  const part = session.selectedPartTarget
  if (!part) return ''
  const object = session.sync.partObject(part.instanceId, part.assetNodeId)
  return object?.userData.name || object?.name || part.assetNodeId
})
const doc = computed(() => session.doc.value)
const sceneOptions = computed(() =>
  doc.value.nodes.map(candidate => ({
    value: candidate.id,
    label:
      candidate.id !== node.value?.id
        ? candidate.name
        : session.ui.selectedPart
          ? `整个模型（${candidate.name}）`
          : `自身（${candidate.name}）`,
  })),
)
const targetOptions = computed(() =>
  session.ui.selectedPart
    ? [{ value: '', label: `自身（${partName.value}）` }, ...sceneOptions.value]
    : sceneOptions.value,
)
/** Actions that act on an object and so may point at another one. */
const targetable = new Set([
  'select',
  'focus',
  'show',
  'hide',
  'toggle',
  'highlight',
  'play-animation',
  'stop-animation',
])

function clipsOf(nodeId: string): string[] {
  void session.ui.syncRevision
  return session.sync.clipsOf(nodeId)
}
function defaultClip(nodeId: string): string {
  const clips = clipsOf(nodeId)
  return clips[1] ?? clips[0] ?? 'none'
}

function addInteraction(): void {
  const current = source.value
  if (!current) return
  session.edit('添加交互', draft => {
    ;(draft.interactions ??= []).push({
      id: newId('interaction'),
      enabled: true,
      source: current,
      trigger: 'click',
      action: { type: 'emit-event', eventName: 'device-click' },
    })
  })
}

function updateInteraction(id: string, change: (rule: SceneInteraction) => void): void {
  session.edit('修改交互', draft => {
    const rule = draft.interactions?.find(item => item.id === id)
    if (rule) change(rule)
  })
}

function removeInteraction(id: string): void {
  session.edit('删除交互', draft => {
    draft.interactions = draft.interactions?.filter(rule => rule.id !== id)
  })
}

function setTrigger(item: SceneInteraction, trigger: SceneInteraction['trigger']): void {
  updateInteraction(item.id, target => {
    target.trigger = trigger
    // Temporary highlight only makes sense while hovering.
    if (target.action.type === 'highlight' && trigger !== 'hover-enter') target.action = { type: 'focus' }
  })
}

function setAction(item: SceneInteraction, type: InteractionAction['type']): void {
  const action: InteractionAction =
    type === 'emit-event'
      ? { type, eventName: 'device-click' }
      : type === 'fly-to-bookmark'
        ? { type, bookmarkId: doc.value.bookmarks[0]?.id ?? 'none' }
        : type === 'play-animation'
          ? { type, clip: defaultClip(targetNodeId(item.source)), mode: 'toggle' }
          : { type }
  updateInteraction(item.id, target => {
    if ((type === 'play-animation' || type === 'stop-animation') && item.source.type === 'asset-node')
      action.target = { type: 'asset-instance', instanceId: item.source.instanceId }
    target.action = action
    if (type === 'highlight') target.trigger = 'hover-enter'
  })
}

function setTarget(item: SceneInteraction, nodeId: string): void {
  const targetNode = session.node(nodeId)
  updateInteraction(item.id, target => {
    if (!targetNode || (!session.ui.selectedPart && nodeId === node.value?.id)) delete target.action.target
    else target.action.target = targetForNode(targetNode)
    if (target.action.type === 'play-animation') target.action.clip = defaultClip(nodeId || targetNodeId(item.source))
    if (target.action.type === 'stop-animation') delete target.action.clip
  })
}

function targetValue(item: SceneInteraction): string {
  if (item.action.target) return targetNodeId(item.action.target)
  if (item.action.type === 'play-animation' || item.action.type === 'stop-animation') return targetNodeId(item.source)
  return item.source.type === 'asset-node' ? '' : targetNodeId(item.source)
}

function actionTargetId(item: SceneInteraction): string {
  return targetNodeId(item.action.target ?? item.source)
}
</script>

<template>
  <div v-if="node" data-testid="node-interactions">
    <UiSection title="交互" :count="items.length">
      <template #actions>
        <button
          v-if="
            !session.ui.selectedPart && clipsOf(node.id).includes('Doors_Open') && clipsOf(node.id).includes('Explode')
          "
          class="s-btn s-btn--sm"
          @click="session.edit('应用储能柜预设', draft => applyCabinetPreset(draft, node!.id))"
        >
          应用储能柜预设
        </button>
        <button class="s-btn s-btn--sm" data-testid="add-interaction" @click="addInteraction()">
          <Plus :size="12" />添加
        </button>
      </template>
      <div v-if="!items.length" class="s-empty">
        <MousePointerClick :size="20" />
        <span>为对象设置点击、悬停时的反应</span>
        <span class="s-hint">「通知大屏」会向数据大屏发送事件，大屏据此切换面板、弹窗等</span>
      </div>
      <div v-for="item in items" :key="item.id" class="ix">
        <div class="ix__line">
          <UiSelect
            aria-label="触发事件"
            :model-value="item.trigger"
            @update:model-value="setTrigger(item, $event as SceneInteraction['trigger'])"
          >
            <el-option
              v-for="trigger in interactionTriggers"
              :key="trigger"
              :value="trigger"
              :label="interactionTriggerLabels[trigger]"
            />
          </UiSelect>
          <span class="ix__arrow">→</span>
          <UiSelect
            aria-label="响应动作"
            :model-value="item.action.type"
            @update:model-value="setAction(item, $event as InteractionAction['type'])"
          >
            <el-option
              v-for="type in interactionActionTypes"
              :key="type"
              :value="type"
              :disabled="type === 'fly-to-bookmark' && !doc.bookmarks.length"
              :label="interactionActionLabels[type]"
            />
          </UiSelect>
          <UiSwitch
            aria-label="启用交互"
            :model-value="item.enabled"
            @update:model-value="updateInteraction(item.id, t => void (t.enabled = $event))"
          />
          <button class="s-icon-btn" title="删除" @click="removeInteraction(item.id)">
            <Trash2 :size="12" />
          </button>
        </div>
        <div v-if="item.action.type === 'emit-event'" class="ix__param">
          <span>事件名</span>
          <UiText
            :model-value="item.action.eventName"
            mono
            @commit="
              updateInteraction(
                item.id,
                t =>
                  t.action.type === 'emit-event' &&
                  /^[a-z][a-z0-9._:-]{0,63}$/i.test($event) &&
                  (t.action.eventName = $event),
              )
            "
          />
        </div>
        <div v-else-if="item.action.type === 'fly-to-bookmark'" class="ix__param">
          <span>镜头</span>
          <UiSelect
            aria-label="镜头"
            :model-value="item.action.bookmarkId"
            @update:model-value="
              updateInteraction(item.id, t => t.action.type === 'fly-to-bookmark' && (t.action.bookmarkId = $event))
            "
          >
            <el-option v-if="!doc.bookmarks.length" value="none" label="（请先在镜头栏添加镜头）" />
            <el-option
              v-for="bookmark in doc.bookmarks"
              :key="bookmark.id"
              :value="bookmark.id"
              :label="bookmark.name"
            />
          </UiSelect>
        </div>
        <template v-else-if="item.action.type === 'play-animation'">
          <div class="ix__param">
            <span>片段</span>
            <UiSelect
              :model-value="item.action.clip"
              data-testid="interaction-clip"
              @update:model-value="
                updateInteraction(item.id, t => t.action.type === 'play-animation' && (t.action.clip = $event))
              "
            >
              <el-option
                v-if="!clipsOf(actionTargetId(item)).length"
                :value="item.action.clip"
                label="（这个对象没有动画片段）"
              />
              <el-option v-for="clip in clipsOf(actionTargetId(item))" :key="clip" :value="clip" :label="clip" />
            </UiSelect>
          </div>
          <div class="ix__param">
            <span>方式</span>
            <UiSelect
              :model-value="item.action.mode"
              data-testid="interaction-mode"
              @update:model-value="
                updateInteraction(
                  item.id,
                  t => t.action.type === 'play-animation' && (t.action.mode = $event as AnimationPlayMode),
                )
              "
            >
              <el-option
                v-for="mode in animationPlayModes"
                :key="mode"
                :value="mode"
                :label="animationPlayModeLabels[mode]"
              />
            </UiSelect>
          </div>
        </template>
        <div v-if="targetable.has(item.action.type)" class="ix__param">
          <span>作用于</span>
          <el-select-v2
            show-arrow
            class="s-select"
            aria-label="作用于"
            filterable
            :options="['play-animation', 'stop-animation'].includes(item.action.type) ? sceneOptions : targetOptions"
            :model-value="targetValue(item)"
            :empty-values="[undefined, null]"
            :suffix-icon="ChevronDown"
            :item-height="30"
            :persistent="false"
            placement="bottom-start"
            :fallback-placements="['top-start']"
            :offset="9"
            popper-class="s-select-popup"
            @update:model-value="setTarget(item, $event)"
          />
        </div>
      </div>
      <p v-if="items.length" class="ix__note s-hint">交互在「预览」模式和数据大屏中生效。</p>
    </UiSection>
  </div>
  <div v-else class="s-empty">
    <MousePointerClick :size="20" />
    <span>选择单个对象以编辑交互</span>
  </div>
</template>

<style scoped>
.ix {
  margin: 0 8px 6px;
  padding: 8px;
  border: 1px solid var(--s-line);
  border-radius: 6px;
  background: var(--s-panel-2);
}
.ix__line {
  display: grid;
  grid-template-columns: 1fr auto 1.2fr auto auto;
  align-items: center;
  gap: 5px;
}
.ix__arrow {
  color: var(--s-fg-3);
}
.ix__param {
  display: grid;
  grid-template-columns: 48px 1fr;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  color: var(--s-fg-2);
  font-size: 11px;
}
.ix__note {
  margin: 0;
  padding: 0 12px 6px;
}
</style>
