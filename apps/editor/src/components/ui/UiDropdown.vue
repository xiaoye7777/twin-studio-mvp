<script setup lang="ts">
import { ref } from 'vue'
import type { MenuSections } from './menu'
import UiMenu from './UiMenu.vue'

/**
 * A button that opens a menu below it. The trigger is the default slot; it receives `open` (for an
 * active style) and `toggle`.
 *
 *   <UiDropdown :sections="items" align="end">
 *     <template #default="{ toggle }"><button @click="toggle">更多</button></template>
 *   </UiDropdown>
 */
withDefaults(defineProps<{ sections: MenuSections; align?: 'start' | 'end'; width?: number; testid?: string }>(), {
  align: 'start',
  width: 200,
  testid: undefined,
})
const root = ref<HTMLElement>()
const open = ref(false)
function toggle(): void {
  open.value = !open.value
}
</script>

<template>
  <span ref="root" class="ui-dropdown">
    <slot :open="open" :toggle="toggle" />
    <el-popover
      v-if="open"
      virtual-triggering
      :virtual-ref="root"
      :visible="open"
      :width="width"
      :placement="align === 'end' ? 'bottom-end' : 'bottom-start'"
      :fallback-placements="[align === 'end' ? 'top-end' : 'top-start']"
      :offset="9"
      show-arrow
      popper-class="s-select-popup s-menu-popup"
    >
      <UiMenu :sections="sections" :testid="testid" :anchor="root" @close="open = false" />
    </el-popover>
  </span>
</template>

<style scoped>
.ui-dropdown {
  display: inline-flex;
}
</style>
