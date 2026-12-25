/*
 * 场景文档上的编辑操作（纯函数）：新建空文档、查找节点、删除（连带删掉引用它的绑定）、复制、
 * 组合 / 取消组合、调整父子关系（保持世界坐标不变）。
 * 写给 Immer 草稿用（会原地修改），也可以用在普通的拷贝上。
 */
import { createUuid } from '../domain/uuid'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import {
  canParent,
  createDefaultSceneSettingsV2,
  type SceneDocumentV2,
  type SceneNodeV2,
  type SceneTransform,
} from '../domain/scene'
import type { EffectInstance } from '../domain/effects'
import type { SceneInteraction } from '../domain/interactions'
import { targetNodeId, type TwinBindingTarget } from '../domain/twin'

type Doc = SceneDocumentV2
type Node = SceneNodeV2
type Transform = SceneTransform

export const identityTransform = (): Transform => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })

/** A detached deep copy of document data (works on Immer drafts, unlike structuredClone). */
export function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function newId(prefix: string): string {
  return `${prefix}_${createUuid()}`
}

export function createEmptyDocument(projectId: string, name: string): Doc {
  return {
    version: 2,
    projectId,
    metadata: { name, updatedAt: new Date().toISOString() },
    dataSources: [],
    settings: createDefaultSceneSettingsV2(),
    nodes: [],
    bindings: [],
    bookmarks: [],
  }
}

// ---------------------------------------------------------------- hierarchy

// Only immutable snapshots may share an index. Immer drafts can splice and reorder nodes.
const snapshots = new WeakMap<Node[], Map<string, Node>>()
function indexNodes(nodes: Node[]) {
  const cached = snapshots.get(nodes)
  if (cached) return cached
  const byId = new Map(nodes.map(node => [node.id, node]))
  if (Object.isFrozen(nodes)) snapshots.set(nodes, byId)
  return byId
}

export function nodeById(doc: Doc, id: string): Node | undefined {
  return Object.isFrozen(doc.nodes) ? indexNodes(doc.nodes).get(id) : doc.nodes.find(node => node.id === id)
}

export function childrenOf(doc: Doc, parentId: string | null): Node[] {
  return doc.nodes.filter(node => node.parentId === parentId)
}

/** Traverse all requested subtrees in one pass, including out-of-order children. */
export function descendants(doc: Doc, ids: readonly string[]): Set<string> {
  const children = new Map<string, string[]>()
  for (const node of doc.nodes) {
    if (!node.parentId) continue
    const list = children.get(node.parentId) ?? []
    list.push(node.id)
    children.set(node.parentId, list)
  }
  const result = new Set(ids)
  for (const id of result) for (const child of children.get(id) ?? []) result.add(child)
  return result
}

export function subtreeIds(doc: Doc, id: string): Set<string> {
  return descendants(doc, [id])
}

/** Ancestors from the root down to (excluding) the node. */
function ancestors(find: (id: string) => Node | undefined, id: string): string[] {
  const chain: string[] = []
  let current = find(id)?.parentId
  while (current) {
    chain.push(current)
    current = find(current)?.parentId
  }
  return chain.reverse()
}

export function ancestorIds(doc: Doc, id: string): string[] {
  return ancestors(key => nodeById(doc, key), id)
}

/** Drops ids whose ancestor is also in the list, so operations apply once per subtree. */
export function topmost(doc: Doc, ids: readonly string[]): string[] {
  if (ids.length < 2) return [...ids]
  return topmostIn(indexNodes(doc.nodes), ids)
}

function topmostIn(index: Map<string, Node>, ids: readonly string[]) {
  const set = new Set(ids)
  return [...set].filter(id => !ancestors(key => index.get(key), id).some(ancestor => set.has(ancestor)))
}

export function isLockedOrHidden(doc: Doc, id: string): { locked: boolean; hidden: boolean } {
  let locked = false
  let hidden = false
  for (const nodeId of [...ancestorIds(doc, id), id]) {
    const node = nodeById(doc, nodeId)
    if (node?.locked) locked = true
    if (node && !node.visible) hidden = true
  }
  return { locked, hidden }
}

// ---------------------------------------------------------------- transforms

export function matrixOf(transform: Transform): Matrix4 {
  return new Matrix4().compose(
    new Vector3(...transform.position),
    new Quaternion().setFromEuler(new Euler(...transform.rotation)),
    new Vector3(...transform.scale),
  )
}

export function transformOf(matrix: Matrix4): Transform {
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  matrix.decompose(position, quaternion, scale)
  const euler = new Euler().setFromQuaternion(quaternion)
  const round = (value: number) => Math.round(value * 1e5) / 1e5
  return {
    position: [round(position.x), round(position.y), round(position.z)],
    rotation: [round(euler.x), round(euler.y), round(euler.z)],
    scale: [round(scale.x), round(scale.y), round(scale.z)],
  }
}

/** A node's world matrix, composed from the document alone. */
export function worldMatrixOf(doc: Doc, id: string | null): Matrix4 {
  return worldMatrix(key => nodeById(doc, key), id)
}

function worldMatrix(find: (id: string) => Node | undefined, id: string | null) {
  const matrix = new Matrix4()
  if (!id) return matrix
  for (const nodeId of [...ancestors(find, id), id]) {
    const node = find(nodeId)
    if (node) matrix.multiply(matrixOf(node.transform))
  }
  return matrix
}

// ---------------------------------------------------------------- edits (on Immer drafts)

/** 删除节点和它的子树，连带删掉绑在上面的设备；关联了被删对象的面板解除关联。返回删除的 id。 */
export function removeNodes(draft: Doc, ids: readonly string[]): Set<string> {
  const removed = descendants(draft, ids)
  draft.nodes = draft.nodes.filter(node => !removed.has(node.id))
  draft.bindings = draft.bindings.filter(binding => !removed.has(targetNodeId(binding.target)))
  if (draft.effects) draft.effects = draft.effects.filter(effect => !removed.has(targetNodeId(effect.target)))
  if (draft.visualRules) draft.visualRules = draft.visualRules.filter(rule => !removed.has(targetNodeId(rule.target)))
  if (draft.interactions)
    draft.interactions = draft.interactions.filter(
      rule =>
        !removed.has(targetNodeId(rule.source)) &&
        !(rule.action.target && removed.has(targetNodeId(rule.action.target))),
    )
  for (const node of draft.nodes) {
    if (node.kind === 'panel' && node.panel.targetNodeId && removed.has(node.panel.targetNodeId))
      delete node.panel.targetNodeId
  }
  return removed
}

/**
 * 复制节点（含子树）放在原节点后面。设备绑定不跟（一台设备只在一个地方）。
 * 面板和它关联的对象一起复制时，副本关联副本。返回新的顶层 id。
 */
export function duplicateNodes(
  draft: Doc,
  ids: readonly string[],
  offset: [number, number, number],
  count = 1,
): string[] {
  if (!ids.length || !Number.isInteger(count) || count < 1 || count > 200) return []
  const nodes = draft.nodes
  const byId = indexNodes(nodes)
  const selected = new Set(ids)
  // Group in document order. Resolve all IDs before copying cross-subtree references.
  const groups = new Map<string, Node[]>()
  for (const node of nodes) {
    let root: string | undefined
    for (let n: Node | undefined = node; n; n = n.parentId ? byId.get(n.parentId) : undefined)
      if (selected.has(n.id)) root = n.id
    if (!root) continue
    const group = groups.get(root) ?? []
    group.push(node)
    groups.set(root, group)
  }
  if (!groups.size) return []
  const allocate = nameAllocator(draft)
  const after = new Map<string, Node[]>()
  const created: string[] = []
  // 同一批阵列只遍历一次文档。每份副本单独映射节点和跨子树引用。
  const effects = draft.effects?.slice() ?? []
  const interactions = draft.interactions?.slice() ?? []
  for (let step = 1; step <= count; step++) {
    const remap = new Map<string, string>()
    for (const group of groups.values()) {
      for (const node of group) remap.set(node.id, newId(node.kind === 'model' ? 'instance' : 'node'))
    }
    for (const id of selected) {
      const originals = groups.get(id)
      if (!originals) continue
      const tail = originals.at(-1)!.id
      const copies = after.get(tail) ?? []
      for (const node of originals) {
        const copy = plain(node)
        copy.id = remap.get(node.id)!
        if (node.id === id) {
          copy.name = allocate(node.name)
          for (const axis of [0, 1, 2] as const) copy.transform.position[axis] += offset[axis] * step
        } else copy.parentId = remap.get(node.parentId!)!
        if (copy.kind === 'panel' && copy.panel.targetNodeId)
          copy.panel.targetNodeId = remap.get(copy.panel.targetNodeId) ?? copy.panel.targetNodeId
        copies.push(copy)
      }
      after.set(tail, copies)
      created.push(remap.get(id)!)
    }
    if (effects.length) for (const effect of copyEffects(effects, remap)) draft.effects!.push(effect)
    if (interactions.length) for (const rule of copyInteractions(interactions, remap)) draft.interactions!.push(rule)
  }
  const next: Node[] = []
  for (const node of nodes) {
    next.push(node)
    for (const copy of after.get(node.id) ?? []) next.push(copy)
  }
  draft.nodes = next
  return created
}

export function copyEffects(effects: readonly EffectInstance[], remap: ReadonlyMap<string, string>): EffectInstance[] {
  return effects.flatMap(effect => {
    const id = remap.get(targetNodeId(effect.target))
    if (!id) return []
    const copy = plain(effect)
    copy.id = newId('effect')
    if ('instanceId' in copy.target) copy.target.instanceId = id
    else copy.target.nodeId = id
    return [copy]
  })
}

/** 源对象随副本复制，指向同一批副本的目标也要重映射；外部目标保留原引用。 */
export function copyInteractions(
  rules: readonly SceneInteraction[],
  remap: ReadonlyMap<string, string>,
): SceneInteraction[] {
  const remapTarget = (target: TwinBindingTarget): TwinBindingTarget => {
    const id = remap.get(targetNodeId(target))
    if (!id) return target
    return 'instanceId' in target ? { ...target, instanceId: id } : { ...target, nodeId: id }
  }
  return rules
    .filter(rule => remap.has(targetNodeId(rule.source)))
    .map(original => {
      const copy = plain(original)
      copy.id = newId('interaction')
      copy.source = remapTarget(copy.source)
      if (copy.action.target) copy.action.target = remapTarget(copy.action.target)
      return copy
    })
}

export function uniqueName(doc: Doc, base: string): string {
  return nameAllocator(doc)(base)
}

export function nameAllocator(doc: Doc) {
  const names = new Set(doc.nodes.map(node => node.name))
  const counters = new Map<string, number>()
  return (base: string) => {
    let name = base
    if (names.has(base)) {
      const stem = base.replace(/\s\d+$/, '')
      let index = counters.get(stem) ?? 2
      while (names.has(stem + ' ' + index)) index++
      name = stem + ' ' + index
      counters.set(stem, index + 1)
    }
    names.add(name)
    return name
  }
}

/** Moves nodes under a new parent, keeping where they are in the world. */
export function reparentNodes(draft: Doc, ids: readonly string[], parentId: string | null, beforeId?: string): void {
  const byId = indexNodes(draft.nodes)
  const find = (id: string) => byId.get(id)
  const parentKind = parentId === null ? null : (find(parentId)?.kind ?? null)
  const forbidden = new Set(parentId ? [parentId, ...ancestors(find, parentId)] : [])
  const entries = topmostIn(byId, ids).flatMap(id => {
    const node = find(id)
    return node && !forbidden.has(id) && canParent(parentKind, node.kind) ? [node] : []
  })
  if (!entries.length) return
  const parentInverse = worldMatrix(find, parentId).invert()
  const moving = new Set<string>()
  for (const node of entries) {
    moving.add(node.id)
    node.transform = transformOf(parentInverse.clone().multiply(worldMatrix(find, node.id)))
    node.parentId = parentId
  }
  // Sibling order: place the moved nodes before beforeId, or after the parent's last child.
  const remaining = draft.nodes.filter(node => !moving.has(node.id))
  let index = beforeId ? remaining.findIndex(node => node.id === beforeId) : -1
  if (index < 0) {
    index = 0
    remaining.forEach((node, i) => {
      if (node.id === parentId || node.parentId === parentId) index = i + 1
    })
  }
  draft.nodes = [...remaining.slice(0, index), ...entries, ...remaining.slice(index)]
}

/** Wraps nodes in a new group placed at their centre. Returns the group id. */
export function groupNodes(draft: Doc, ids: readonly string[], name = '分组'): string | null {
  // 面板只能待在标签组里，不参与编组。
  const byId = indexNodes(draft.nodes)
  const find = (id: string) => byId.get(id)
  const top = topmostIn(byId, ids).filter(id => find(id) && find(id)?.kind !== 'panel')
  if (!top.length) return null
  const parents = new Set(top.map(id => find(id)!.parentId))
  const parentId = parents.size === 1 ? [...parents][0]! : null
  const parentInverse = worldMatrix(find, parentId).invert()
  const center = new Vector3()
  for (const id of top) center.add(new Vector3().setFromMatrixPosition(worldMatrix(find, id)))
  center.divideScalar(top.length).applyMatrix4(parentInverse)
  const group: Node = {
    id: newId('group'),
    kind: 'group',
    parentId,
    name: uniqueName(draft, name),
    transform: { ...identityTransform(), position: [center.x, Math.max(0, center.y), center.z] },
    visible: true,
    locked: false,
  }
  const selected = new Set(top)
  const firstIndex = draft.nodes.findIndex(node => selected.has(node.id))
  draft.nodes.splice(firstIndex, 0, group)
  reparentNodes(draft, top, group.id)
  return group.id
}

/** Dissolves groups, keeping their children in place. Returns the freed children. */
export function ungroupNodes(draft: Doc, ids: readonly string[]): string[] {
  const freed: string[] = []
  for (const id of ids) {
    const group = nodeById(draft, id)
    if (!group || group.kind !== 'group') continue
    const children = childrenOf(draft, id).map(child => child.id)
    reparentNodes(draft, children, group.parentId, id)
    freed.push(...children)
    removeNodes(draft, [id])
  }
  return freed
}
