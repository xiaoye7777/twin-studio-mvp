<script setup lang="ts">
import { reactive, ref } from 'vue'
import UiNumber from '@/components/ui/UiNumber.vue'
import UiRow from '@/components/ui/UiRow.vue'
import { useSession } from '@/studio/context'
import { useShell } from '@/studio/shell'

const session = useSession()
const shell = useShell()
const count = ref(4)
const spacing = reactive<[number, number, number]>([5, 0, 0])

function apply(): void {
  session.nodes.arrayDuplicate(Math.round(count.value), spacing)
  shell.dialog = null
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="阵列复制"
    width="400px"
    align-center
    append-to-body
    class="studio-dialog"
    @close="shell.dialog = null"
  >
    <UiRow label="复制份数">
      <UiNumber
        :model-value="count"
        :min="1"
        :max="200"
        :step="1"
        :precision="0"
        data-testid="array-count"
        @update="count = Math.round($event)"
      />
    </UiRow>
    <UiRow v-for="(axis, index) in ['X', 'Y', 'Z']" :key="axis" :label="'间距 ' + axis">
      <UiNumber :model-value="spacing[index]!" :step="0.5" unit="m" @update="spacing[index] = $event" />
    </UiRow>
    <p class="s-note s-hint">间距以各自父级坐标为准。保留原件，副本不继承设备绑定。</p>
    <template #footer>
      <button class="s-btn" @click="shell.dialog = null">取消</button>
      <button class="s-btn s-btn--primary" data-testid="array-confirm" @click="apply">复制 {{ count }} 份</button>
    </template>
  </el-dialog>
</template>
