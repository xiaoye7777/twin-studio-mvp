<script setup lang="ts">
import { computed } from 'vue'
import { type ModelNodeV2 } from '@twin-studio/core'
import UiRow from '@/components/ui/UiRow.vue'
import UiSection from '@/components/ui/UiSection.vue'
import UiSlider from '@/components/ui/UiSlider.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import { useSession } from '@/studio/context'

const props = defineProps<{ node: ModelNodeV2 }>()
const session = useSession()
// Clip and part lists exist once the model has loaded; syncRevision ticks when it has.
const clips = computed(() => {
  void session.ui.syncRevision
  return session.sync.clipsOf(props.node.id)
})
const animation = computed(() => props.node.model.animation)
const clipValue = computed(() => (animation.value === undefined ? '__default' : (animation.value.clip ?? '__none')))

function update(recipe: (model: ModelNodeV2['model']) => void, key?: string): void {
  session.edit(
    '动画设置',
    draft => {
      const node = draft.nodes.find(n => n.id === props.node.id)
      if (node?.kind === 'model') recipe(node.model)
    },
    { coalesceKey: key && `${props.node.id}:${key}` },
  )
}

function setClip(value: string): void {
  update(model => {
    if (value === '__default') delete model.animation
    else
      model.animation = {
        clip: value === '__none' ? null : value,
        speed: model.animation?.speed ?? 1,
        loop: model.animation?.loop ?? true,
      }
  })
}

function setAnimation(patch: Partial<NonNullable<ModelNodeV2['model']['animation']>>, key?: string): void {
  update(model => {
    model.animation = {
      clip: model.animation?.clip ?? clips.value[0] ?? null,
      speed: 1,
      loop: true,
      ...model.animation,
      ...patch,
    }
  }, key)
}
</script>

<template>
  <UiSection v-if="clips.length" title="动画" data-testid="model-animation">
    <UiRow label="动画片段">
      <select
        class="s-select"
        :value="clipValue"
        data-testid="animation-clip"
        @change="setClip(($event.target as HTMLSelectElement).value)"
      >
        <option value="__default">自动（{{ clips[0] }}）</option>
        <option value="__none">不播放</option>
        <option v-for="clip in clips" :key="clip" :value="clip">{{ clip }}</option>
      </select>
    </UiRow>
    <UiRow label="播放速度">
      <UiSlider
        :model-value="animation?.speed ?? 1"
        :min="0"
        :max="3"
        :step="0.05"
        @update="setAnimation({ speed: $event }, 'speed')"
        @commit="session.commit()"
      />
    </UiRow>
    <UiRow label="循环">
      <UiSwitch :model-value="animation?.loop ?? true" @update:model-value="setAnimation({ loop: $event })" />
    </UiRow>
  </UiSection>
</template>
