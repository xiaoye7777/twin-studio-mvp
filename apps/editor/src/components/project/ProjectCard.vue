<script setup lang="ts">
import { Box, Image as ImageIcon, MoreHorizontal, PenLine, Trash2, Type } from 'lucide-vue-next'
import { computed } from 'vue'
import type { ProjectInfo } from '@/api/adapter'
import type { MenuSections } from '@/components/ui/menu'
import UiDropdown from '@/components/ui/UiDropdown.vue'

const props = defineProps<{ project: ProjectInfo }>()
const emit = defineEmits<{
  edit: [project: ProjectInfo]
  cover: [project: ProjectInfo]
  rename: [project: ProjectInfo]
  remove: [project: ProjectInfo]
}>()
const updated = computed(() =>
  new Date(props.project.updatedAt).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }),
)
const menu = computed<MenuSections>(() => [
  [
    { label: '编辑信息', icon: Type, action: () => emit('rename', props.project) },
    { label: '更改封面', icon: ImageIcon, action: () => emit('cover', props.project) },
  ],
  [{ label: '删除场景', icon: Trash2, danger: true, action: () => emit('remove', props.project) }],
])
</script>

<template>
  <article class="card" :data-testid="`project-card-${project.name}`">
    <button class="card__cover" :title="`编辑 ${project.name}`" @click="emit('edit', project)">
      <img v-if="project.coverUrl" loading="lazy" decoding="async" :src="project.coverUrl" alt="" />
      <span v-else class="card__placeholder"><Box :size="28" /></span>
      <span class="card__open"><PenLine :size="14" />进入编辑器</span>
    </button>
    <div class="card__body">
      <div class="card__text">
        <div class="card__title">
          <h3 :title="project.name">{{ project.name }}</h3>
          <span
            class="card__status"
            :class="{ 'is-published': project.publishStatus === 'published' }"
            data-testid="project-status"
          >
            {{ project.publishStatus === 'published' ? '已发布' : '未发布' }}
          </span>
        </div>
        <p v-if="project.description" class="card__description" :title="project.description">
          {{ project.description }}
        </p>
        <p>更新于 {{ updated }}</p>
      </div>
      <UiDropdown :sections="menu" align="end" :width="160">
        <template #default="{ toggle }">
          <button class="s-icon-btn" title="更多" @click="toggle"><MoreHorizontal :size="15" /></button>
        </template>
      </UiDropdown>
    </div>
  </article>
</template>

<style scoped>
.card {
  box-shadow: var(--s-card-shadow, none);
  overflow: hidden;
  border: 1px solid var(--s-line);
  border-radius: 10px;
  background: var(--s-wash), var(--s-panel);
}
.card__cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  padding: 0;
  border: 0;
  background: var(--s-panel-2);
  cursor: pointer;
}
.card__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.card__placeholder {
  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
  color: var(--s-fg-3);
}
.card__open {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  opacity: 0;
  transition: opacity 120ms ease;
}
.card__cover:hover .card__open {
  opacity: 1;
}
.card__body {
  box-shadow: inset 0 1px var(--s-card-divider, transparent);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 10px 14px;
}
.card__text {
  min-width: 0;
  flex: 1;
}
.card__title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.card__status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 17px;
  font-weight: 500;
  color: var(--s-fg-2);
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.card__status::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}
.card__status.is-published {
  color: var(--s-ok);
}
.card__text h3 {
  overflow: hidden;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card__text p {
  margin: 2px 0 0;
  color: var(--s-fg-3);
  font-size: 11.5px;
}
.card__text p.card__description {
  overflow: hidden;
  color: var(--s-fg-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
