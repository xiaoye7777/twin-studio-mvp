<script setup lang="ts">
const props = defineProps<{ modelValue?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <el-select
    class="s-select"
    :model-value="props.modelValue"
    :empty-values="[undefined, null]"
    placeholder="请选择"
    placement="bottom-start"
    :fallback-placements="['top-start']"
    :offset="9"
    show-arrow
    popper-class="s-select-popup"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <slot />
  </el-select>
</template>
