import { applyCabinetPreset, isCabinetFile } from '../cabinetPreset'
import { Box3, Matrix4, Vector3 } from 'three'
import {
  canParent,
  copyInteractions,
  copyEffects,
  type EffectInstance,
  type SceneInteraction,
  targetNodeId,
  duplicateNodes,
  groupNodes,
  identityTransform,
  newId,
  nodeById,
  plain,
  primitiveDefaults,
  type PrimitiveShape,
  removeNodes,
  reparentNodes,
  type SceneNodeV2,
  type SceneTransform,
  descendants,
  nameAllocator,
  topmost,
  transformOf,
  ungroupNodes,
  uniqueName,
  worldMatrixOf,
} from '@twin-studio/core'
import type { EditorSession } from '../EditorSession'

/**
 * 场景里的对象：添加模型和分组、改属性、显隐、锁定、删除、复制粘贴、组合、调整层级、放到地面。
 * 所有操作都通过 session.edit() 成为一步可撤销的修改。
 */
export class NodeEditing {
  /** 复制的节点，以及它们的中心（「粘贴到这里」要用）。 */
  private clipboard: {
    nodes: SceneNodeV2[]
    effects: EffectInstance[]
    interactions: SceneInteraction[]
    center: Vector3 | null
  } | null = null
  private readonly collapsedScales = new Map<string, SceneTransform['scale']>()

  constructor(private readonly session: EditorSession) {}

  /** 新对象放进当前选中的分组（如果选中的是分组）。 */
  private insertionParent(): string | null {
    const selected = this.session.selectedNodes
    return selected.length === 1 && selected[0]!.kind === 'group' ? selected[0]!.id : null
  }

  /** 把模型放到世界坐标 at；没给就放在相机看着的地面上。 */
  addModel(assetId: string, name: string, at?: Vector3 | null, scale = 1, filename?: string): string {
    const id = newId('instance')
    const place = at?.clone() ?? this.session.engine.rig.controls.getTarget(new Vector3()).setY(0)
    const parentId = this.insertionParent()
    this.session.edit('添加模型', draft => {
      const world = new Matrix4().makeTranslation(place.x, place.y, place.z)
      const transform = transformOf(worldMatrixOf(draft, parentId).invert().multiply(world))
      const node: SceneNodeV2 = {
        id,
        parentId,
        name: uniqueName(draft, name),
        kind: 'model',
        visible: true,
        locked: false,
        transform: { ...transform, scale: [scale, scale, scale] },
        model: { assetId },
      }
      draft.nodes.push(node)
      if (isCabinetFile(filename)) applyCabinetPreset(draft, id)
    })
    this.session.select([id])
    return id
  }

  addPrimitive(shape: PrimitiveShape, label: string): void {
    const id = newId('node')
    const parentId = this.insertionParent()
    const position = this.session.engine.rig.controls.getTarget(new Vector3()).setY(0)
    this.session.edit(`添加${label}`, draft => {
      const world = new Matrix4().makeTranslation(position)
      draft.nodes.push({
        id,
        parentId,
        kind: 'primitive',
        name: uniqueName(draft, label),
        visible: true,
        locked: false,
        transform: transformOf(worldMatrixOf(draft, parentId).invert().multiply(world)),
        primitive: { ...primitiveDefaults[shape] },
      })
    })
    this.session.select([id])
  }

  addGroup(): void {
    const id = newId('group')
    const parentId = this.insertionParent()
    this.session.edit('新建分组', draft => {
      draft.nodes.push({
        id,
        parentId,
        name: uniqueName(draft, '分组'),
        kind: 'group',
        visible: true,
        locked: false,
        transform: identityTransform(),
      })
    })
    this.session.select([id])
  }

  rename(id: string, name: string): void {
    const text = name.trim()
    if (!text) return
    this.session.edit('重命名', draft => {
      const node = nodeById(draft, id)
      if (node) node.name = text
    })
  }

  setVisible(ids: readonly string[], visible: boolean): void {
    this.session.edit(visible ? '显示' : '隐藏', draft => {
      const selected = new Set(ids)
      for (const node of draft.nodes) if (selected.has(node.id)) node.visible = visible
    })
  }

  setLocked(ids: readonly string[], locked: boolean): void {
    this.session.edit(locked ? '锁定' : '解锁', draft => {
      const selected = new Set(ids)
      for (const node of draft.nodes) if (selected.has(node.id)) node.locked = locked
    })
    this.session.refreshSelectionVisuals()
  }

  toggleVisibilityOfSelection(): void {
    const nodes = this.session.selectedNodes
    if (nodes.length)
      this.setVisible(
        nodes.map(node => node.id),
        !nodes.every(node => node.visible),
      )
  }

  /** 缩到零后仍能在当前编辑器中按原比例放大。旧文档三个轴全零时从等边比例开始。 */
  scaleBasis(node: SceneNodeV2): SceneTransform['scale'] {
    const scale = node.transform.scale
    return scale.some(value => value !== 0) ? scale : (this.collapsedScales.get(node.id) ?? [1, 1, 1])
  }

  /** 连续拖动数值合并成一步撤销。 */
  setTransformValue(id: string, key: keyof SceneTransform, axis: number, value: number): void {
    this.session.edit(
      '修改变换',
      draft => {
        const node = nodeById(draft, id)
        if (!node) return
        if (key === 'scale' && this.session.ui.lockScaleRatio) {
          const basis = this.scaleBasis(node)
          const previous = basis[axis]
          if (!previous) return
          const scale = new Vector3(...basis).multiplyScalar(value / previous).toArray()
          if (!scale.every(Number.isFinite)) return
          if (value === 0) this.collapsedScales.set(id, [...basis])
          scale[axis] = value
          node.transform.scale = scale
        } else {
          node.transform[key][axis] = value
        }
      },
      { coalesceKey: `transform:${id}:${key}:${axis}` },
    )
  }

  deleteSelection(): void {
    const ids = this.session.selection.value
    if (!ids.length) return
    this.session.edit(`删除 ${ids.length} 个对象`, draft => void removeNodes(draft, ids))
    this.session.clearSelection()
  }

  duplicateSelection(): void {
    const ids = this.session.selection.value
    if (!ids.length) return
    let created: string[] = []
    this.session.edit('复制', draft => void (created = duplicateNodes(draft, ids, [2, 0, 2])))
    this.session.select(created)
  }

  copySelection(): void {
    const doc = this.session.doc.value
    const ids = topmost(doc, this.session.selection.value)
    if (!ids.length) return
    const included = descendants(doc, ids)
    const bounds = new Box3()
    for (const id of ids) {
      const object = this.session.sync.objectFor(id)
      if (object) bounds.expandByObject(object, true)
    }
    this.clipboard = {
      nodes: plain(doc.nodes.filter(node => included.has(node.id))),
      effects: plain((doc.effects ?? []).filter(effect => included.has(targetNodeId(effect.target)))),
      interactions: plain((doc.interactions ?? []).filter(rule => included.has(targetNodeId(rule.source)))),
      center: bounds.isEmpty() ? null : bounds.getCenter(new Vector3()),
    }
    this.session.ui.hasClipboard = true
  }

  /** 粘贴到原来的旁边，或以场景里的一个点为中心（右键 → 粘贴到这里）。设备绑定不跟着复制。 */
  paste(at?: Vector3 | null): void {
    const clip = this.clipboard
    if (!clip) return
    const remap = new Map(clip.nodes.map(node => [node.id, newId(node.kind === 'model' ? 'instance' : 'node')]))
    const roots: string[] = []
    const snapshot = this.session.doc.value
    const allocate = nameAllocator(snapshot)
    this.session.edit('粘贴', draft => {
      const parentOf = (original: SceneNodeV2) =>
        original.parentId && !remap.has(original.parentId) && nodeById(snapshot, original.parentId)
          ? original.parentId
          : null
      const top = clip.nodes.filter(node => !node.parentId || !remap.has(node.parentId))
      const world = (node: SceneNodeV2) =>
        new Vector3(...node.transform.position).applyMatrix4(worldMatrixOf(snapshot, parentOf(node)))
      const center =
        clip.center ?? top.reduce((sum, node) => sum.add(world(node)), new Vector3()).divideScalar(top.length || 1)
      const shift = at ? new Vector3(at.x - center.x, 0, at.z - center.z) : new Vector3(3, 0, 3)
      for (const original of clip.nodes) {
        const node = plain(original)
        node.id = remap.get(original.id)!
        const parentInClip = original.parentId ? remap.get(original.parentId) : undefined
        node.parentId = parentInClip ?? parentOf(original)
        // 面板的标签组已经被删掉时，这个面板没有地方放。
        const parentKind = node.parentId ? (nodeById(snapshot, node.parentId)?.kind ?? 'group') : null
        if (!parentInClip && !canParent(parentKind, node.kind)) continue
        if (!parentInClip) {
          node.name = allocate(node.name)
          const target = world(original).add(shift).applyMatrix4(worldMatrixOf(snapshot, node.parentId).invert())
          node.transform.position = [target.x, target.y, target.z]
          roots.push(node.id)
        }
        if (node.kind === 'panel' && node.panel.targetNodeId)
          node.panel.targetNodeId = remap.get(node.panel.targetNodeId) ?? node.panel.targetNodeId
        draft.nodes.push(node)
      }
      if (clip.effects.length) (draft.effects ??= []).push(...copyEffects(clip.effects, remap))
      if (clip.interactions.length) (draft.interactions ??= []).push(...copyInteractions(clip.interactions, remap))
    })
    this.session.select(roots)
  }

  groupSelection(): void {
    let group: string | null = null
    this.session.edit('组合', draft => void (group = groupNodes(draft, this.session.selection.value)))
    if (group) this.session.select([group])
  }

  ungroupSelection(): void {
    const groups = this.session.selectedNodes.filter(node => node.kind === 'group').map(node => node.id)
    if (!groups.length) return
    let freed: string[] = []
    this.session.edit('取消组合', draft => void (freed = ungroupNodes(draft, groups)))
    this.session.select(freed)
  }

  /** 把节点移到另一个父节点下，或另一个节点前面；世界坐标不变。 */
  reparent(ids: readonly string[], parentId: string | null, beforeId?: string): void {
    this.session.edit('调整层级', draft => reparentNodes(draft, ids, parentId, beforeId))
  }

  /** 只量有几何边界的对象，空组和未挂载的模型不能参与边界运算。 */
  private selectionBounds() {
    return this.session.transformIds.flatMap(id => {
      const object = this.session.sync.objectFor(id)
      if (!object) return []
      object.updateWorldMatrix(true, false)
      const box = new Box3().setFromObject(object, true)
      return box.isEmpty() ? [] : [{ id, box }]
    })
  }

  align(axis: 0 | 2, edge: 'min' | 'center' | 'max'): void {
    const entries = this.selectionBounds()
    if (entries.length < 2) return
    const values = entries.map(({ box }) =>
      edge === 'center' ? (box.min.getComponent(axis) + box.max.getComponent(axis)) / 2 : box[edge].getComponent(axis),
    )
    const goal =
      edge === 'min'
        ? values.reduce((a, b) => Math.min(a, b))
        : edge === 'max'
          ? values.reduce((a, b) => Math.max(a, b))
          : values.reduce((a, b) => a + b, 0) / values.length
    this.shiftWorld(
      '对齐',
      entries.map(item => item.id),
      values.map(value => goal - value),
      axis,
    )
  }

  distribute(axis: 0 | 2): void {
    const entries = this.selectionBounds()
      .map(({ id, box }) => ({
        id,
        center: (box.min.getComponent(axis) + box.max.getComponent(axis)) / 2,
      }))
      .sort((a, b) => a.center - b.center)
    if (entries.length < 3) return
    const first = entries[0]!.center
    const step = (entries.at(-1)!.center - first) / (entries.length - 1)
    this.shiftWorld(
      '均匀分布',
      entries.map(item => item.id),
      entries.map((item, i) => first + i * step - item.center),
      axis,
    )
  }

  dropToGround(): void {
    const entries = this.selectionBounds().filter(({ id }) => this.session.node(id)?.kind !== 'panel')
    this.shiftWorld(
      '放到地面',
      entries.map(item => item.id),
      entries.map(item => -item.box.min.y),
      1,
    )
  }

  arrayDuplicate(count: number, spacing: [number, number, number]): void {
    const ids = this.session.transformIds
    if (!ids.length || !Number.isInteger(count) || count < 1 || count > 200 || !spacing.every(Number.isFinite)) return
    let created: string[] = []
    this.session.edit(`阵列 ${count} 份`, draft => {
      created = duplicateNodes(draft, ids, spacing, count)
    })
    if (created.length) this.session.select([...ids, ...created])
  }

  nudge(direction: 'up' | 'down' | 'left' | 'right' | 'raise' | 'lower', coarse = false): void {
    const ids = this.session.transformIds
    if (!ids.length) return
    const step = coarse ? 1 : 0.1
    if (direction === 'raise' || direction === 'lower') {
      return this.shiftWorld(
        '微调位置',
        ids,
        ids.map(() => (direction === 'raise' ? step : -step)),
        1,
        'nudge',
      )
    }
    // The camera's forward on the ground, snapped to the nearest world axis.
    const forward = this.session.engine.camera.getWorldDirection(new Vector3()).setY(0)
    const alongX = Math.abs(forward.x) > Math.abs(forward.z)
    const sign = Math.sign(alongX ? forward.x : forward.z) || 1
    let axis: 0 | 2
    let amount: number
    if (direction === 'up' || direction === 'down') {
      axis = alongX ? 0 : 2
      amount = (direction === 'up' ? step : -step) * sign
    } else {
      // Right of forward: (x, z) → (-z, x).
      axis = alongX ? 2 : 0
      amount = (direction === 'right' ? step : -step) * (alongX ? sign : -sign)
    }
    this.shiftWorld(
      '微调位置',
      ids,
      ids.map(() => amount),
      axis,
      'nudge',
    )
  }

  /** 只把世界位移换算到父空间。保留原旋转和带符号的缩放，避免分解镜像矩阵。 */
  private shiftWorld(
    label: string,
    ids: readonly string[],
    offsets: readonly number[],
    axis: 0 | 1 | 2,
    coalesce?: string,
  ): void {
    if (!ids.length) return
    const doc = this.session.doc.value
    const indices = new Map(doc.nodes.map((node, index) => [node.id, index]))
    this.session.edit(
      label,
      draft => {
        ids.forEach((id, i) => {
          const offset = offsets[i] ?? 0
          if (!Number.isFinite(offset) || Math.abs(offset) < 1e-6) return
          const node = draft.nodes[indices.get(id)!]
          if (!node) return
          const parent = worldMatrixOf(doc, node.parentId)
          if (parent.determinant() === 0) return
          const delta = new Vector3().setComponent(axis, offset).applyMatrix4(parent.invert().setPosition(0, 0, 0))
          node.transform.position = new Vector3(...node.transform.position).add(delta).toArray()
        })
      },
      coalesce ? { coalesceKey: `${coalesce}:${ids.join(',')}` } : {},
    )
  }
}
