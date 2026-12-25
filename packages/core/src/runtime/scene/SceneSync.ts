/*
 * SceneSync：把场景文档变成三维对象，并在文档变化时只更新变了的部分。编辑器和 Viewer 都用它。
 *
 * 用法：mount(doc) 第一次建好场景；之后每次文档变化调用 update(newDoc)（排队串行执行，不用等待）。
 *
 * 一次更新（apply）分五步：
 *   1. 新节点、类型变了或换了模型文件的节点：新建三维对象（模型要异步加载）
 *   2. 删除的节点、要重建的节点：从场景里移除旧对象
 *   3. 内容变了的节点（引用和上次不同）：原地更新名字、显隐和变换（面板的内容由 PanelLayer 画）
 *   4. 父子关系变了的节点：重新挂到新的父对象下；新的顶层对象最后交给引擎（引擎此时为它建拾取索引）
 *   5. 场景设置（天空、光照、后期）变了就更新
 *
 * 「变没变」只看对象引用：DocumentStore 产出的新文档里，没改的节点和旧文档是同一个对象。
 */
import { Group, Mesh, MeshStandardMaterial, type Object3D } from 'three'
import { applySceneTransform, type SceneDocumentV2, type SceneNodeV2 } from '../../domain/scene'
import type { AssetRepository } from '../../infrastructure/assets/AssetRepository'
import type { TwinEngine } from '../../engine/TwinEngine'
import {
  createPrimitiveObject,
  createPathObject,
  createAreaObject,
  createLabelObject,
  createLightObject,
  disposeOwned,
  updateLightObject,
  updateLabelObject,
  applyPrimitiveMaterial,
} from './nodeObjects'
import { updatePathMaterial } from './nodes/path'
import { updatePlainArea } from './nodes/area'
import { isPartSurface } from '../../engine/ModelLoader'
import { ModelAnimator } from './ModelAnimator'
import { CampusMaterials } from './CampusMaterials'
import { ModelMaterials } from './modelMaterial'
import { PanelObject } from '../panels/PanelObject'
import { ImportedAssetResourceRegistry } from './ImportedAssetResourceRegistry'
import { restoreAuthoredMaterials } from '../effects/EffectRuntime'
import { setEditorMetadata } from './objectMetadata'

/** 渲染场景文档要用到的引擎能力；TwinEngine 满足它。 */
export type SceneHost = Pick<
  TwinEngine,
  'addObject' | 'removeObject' | 'loadGLTFModel' | 'getScene' | 'applySettings' | 'setHelpers' | 'flyTo' | 'onFrame'
> & { readonly environmentStatus: string; invalidateContent?(animationOnly?: boolean): void }

export interface SceneSyncOptions {
  /** 编辑器要显示辅助线（网格、坐标轴）。 */
  editor?: boolean
}

export interface SceneSyncResult {
  warnings: string[]
}

interface ModelPartRow {
  id: string
  depth: number
  name: string
}

const noParts: readonly ModelPartRow[] = []

interface MountedNode {
  partRows?: readonly ModelPartRow[]
  parts?: Map<string, { object: Object3D; depth: number; visible: boolean }>
  animator?: ModelAnimator
  materials?: ModelMaterials
  /** 上次应用到 object 的节点；还没应用过是 null。 */
  node: SceneNodeV2 | null
  object: Object3D
}

function needsRebuild(before: SceneNodeV2, after: SceneNodeV2): boolean {
  if (before.kind !== after.kind) return true
  if (before.kind === 'primitive' && after.kind === 'primitive') {
    const a = before.primitive,
      b = after.primitive
    return (
      a.shape !== b.shape ||
      a.width !== b.width ||
      a.height !== b.height ||
      a.depth !== b.depth ||
      a.radiusTop !== b.radiusTop ||
      a.radiusBottom !== b.radiusBottom ||
      a.radialSegments !== b.radialSegments
    )
  }
  if (before.kind === 'path' && after.kind === 'path') {
    const a = before.path,
      b = after.path
    return a.points !== b.points || a.closed !== b.closed || a.width !== b.width || a.style !== b.style
  }
  if (before.kind === 'area' && after.kind === 'area') {
    const a = before.area,
      b = after.area
    return (
      a !== b &&
      (!!a.pattern || !!b.pattern || a.points !== b.points || a.wallHeight !== b.wallHeight || a.label !== b.label)
    )
  }
  return before.kind === 'model' && after.kind === 'model' && before.model.assetId !== after.model.assetId
}

function updateAppearance(entry: MountedNode, before: SceneNodeV2, node: SceneNodeV2) {
  const object = entry.object
  if (node.kind === 'primitive' || node.kind === 'area' || node.kind === 'path') restoreAuthoredMaterials(object)
  if (before.kind === 'path' && node.kind === 'path' && node.path !== before.path) updatePathMaterial(object, node)
  if (before.kind === 'area' && node.kind === 'area' && node.area !== before.area) updatePlainArea(object, node)
  if (before.kind === 'light' && node.kind === 'light' && node.light !== before.light) updateLightObject(object, node)
  if (before.kind === 'label' && node.kind === 'label' && node.label !== before.label) updateLabelObject(object, node)
  if (
    before.kind === 'primitive' &&
    node.kind === 'primitive' &&
    node.primitive !== before.primitive &&
    object instanceof Mesh &&
    object.material instanceof MeshStandardMaterial
  )
    applyPrimitiveMaterial(object.material, node.primitive)
}

export class SceneSync {
  private document: SceneDocumentV2 | null = null
  private readonly campus = new CampusMaterials()
  private readonly mounted = new Map<string, MountedNode>()
  /** 每个节点挂在哪：父节点 id，顶层是 null。 */
  private readonly attachedTo = new Map<string, string | null>()
  /** 交给引擎的顶层对象。 */
  private readonly topLevel = new Set<Object3D>()
  /**
   * 更新期间因结构变化而暂时从引擎取下的顶层对象。引擎在添加时才建拾取索引，
   * 所以结构要变的对象先取下，改完再加回去。
   */
  private readonly suspended = new Set<Object3D>()
  /** 加载失败的模型节点（节点 id → 资产 id）：资产没变就不重试。 */
  private readonly failed = new Map<string, string>()
  private queue: Promise<unknown> = Promise.resolve()
  private transforms: { doc: SceneDocumentV2; indices: Set<number> } | null = null
  private readonly animators = new Set<ModelAnimator>()
  private started = false
  private disposed = false

  private readonly stopFrame: () => void

  constructor(
    private readonly host: SceneHost,
    private readonly assets: AssetRepository,
    readonly resources = new ImportedAssetResourceRegistry(),
    private readonly options: SceneSyncOptions = {},
  ) {
    this.stopFrame = host.onFrame(delta => {
      let animated = false
      for (const animator of this.animators)
        if (animator.active) {
          animator.update(delta)
          animated = true
        }
      if (animated) host.invalidateContent?.(true)
    })
  }

  hasParts(id: string) {
    return Boolean(this.mounted.get(id)?.parts?.size)
  }
  partsOf(id: string): readonly ModelPartRow[] {
    const entry = this.mounted.get(id)
    if (!entry?.parts) return noParts
    return (entry.partRows ??= Array.from(entry.parts, ([id, { object, depth }]) => ({
      id,
      depth,
      name: object.userData.name || object.name || id,
    })))
  }
  partObject(id: string, partId: string) {
    return this.mounted.get(id)?.parts?.get(partId)?.object
  }
  animatorFor(id: string) {
    return this.mounted.get(id)?.animator
  }
  clipsOf(id: string) {
    return this.animatorFor(id)?.clipNames ?? []
  }
  resetAnimations() {
    for (const animator of this.animators) animator.clearTriggered()
    if (this.animators.size) this.host.invalidateContent?.(true)
  }

  get environmentStatus(): string {
    return this.host.environmentStatus
  }

  get current(): SceneDocumentV2 | null {
    return this.document
  }

  /** 按文档顺序的顶层对象。 */
  get roots(): Object3D[] {
    return (this.document?.nodes ?? [])
      .filter(node => node.parentId === null)
      .flatMap(node => this.mounted.get(node.id)?.object ?? [])
  }

  objectFor(nodeId: string): Object3D | null {
    return this.mounted.get(nodeId)?.object ?? null
  }

  modelBaseLook(nodeId: string, partId?: string) {
    return this.mounted.get(nodeId)?.materials?.baseLook(partId ? this.partObject(nodeId, partId) : undefined)
  }

  /** 对象属于哪个文档节点（从模型内部的网格往上找）。 */
  nodeIdOf(object: Object3D): string | null {
    for (let current: Object3D | null = object; current; current = current.parent) {
      const id: unknown = current.userData.sceneNodeId
      if (typeof id === 'string' && this.mounted.get(id)?.object === current) return id
    }
    return null
  }

  /** 建好场景，并把相机移到打开视角。 */
  async mount(document: SceneDocumentV2): Promise<SceneSyncResult> {
    if (this.started) throw new Error('SceneSync is already mounted')
    this.started = true
    const result = await this.update(document)
    if (document.cameraView) await this.host.flyTo(document.cameraView, 0)
    this.assertActive()
    return result
  }

  update(document: SceneDocumentV2): Promise<SceneSyncResult> {
    this.transforms = null
    const task = this.queue.then(() => this.apply(document))
    this.queue = task.catch(() => {})
    return task
  }

  /** Only for transform-only patches against the preceding snapshot. A structural edit ends the batch. */
  updateTransforms(doc: SceneDocumentV2, indices: number[]): Promise<void> {
    if (this.transforms) {
      this.transforms.doc = doc
      for (const i of indices) this.transforms.indices.add(i)
      return this.settled()
    }
    const batch = { doc, indices: new Set(indices) }
    this.transforms = batch
    const task = this.queue.then(() => {
      if (this.transforms === batch) this.transforms = null
      if (this.disposed) return
      for (const index of batch.indices) {
        const node = batch.doc.nodes[index]!
        const entry = this.mounted.get(node.id)
        if (!entry) continue
        applySceneTransform(entry.object, node.transform)
        entry.node = node
      }
      this.document = batch.doc
      this.host.invalidateContent?.()
    })
    this.queue = task.catch(() => {})
    return task
  }

  /** 所有排队的更新都完成后 resolve。 */
  settled(): Promise<void> {
    return this.queue.then(() => {})
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopFrame()
    this.campus.dispose()
    this.resources.dispose()
    for (const entry of this.mounted.values()) this.disposeNode(entry)
    this.mounted.clear()
    this.attachedTo.clear()
    this.topLevel.clear()
  }

  private assertActive(): void {
    if (this.disposed) throw new DOMException('Scene loading cancelled', 'AbortError')
  }

  private async apply(next: SceneDocumentV2): Promise<SceneSyncResult> {
    this.assertActive()
    const previous = this.document
    const warnings: string[] = []
    if (previous && next.nodes === previous.nodes && previous.settings === next.settings) {
      this.document = next
      return { warnings }
    }
    const nextIds = new Set(next.nodes.map(node => node.id))

    // 1. 新节点、类型或模型文件变了的节点：建对象。
    const toBuild = next.nodes.filter(node => {
      const current = this.mounted.get(node.id)
      if (current) return needsRebuild(current.node!, node)
      return !(node.kind === 'model' && this.failed.get(node.id) === node.model.assetId)
    })
    // Limit simultaneous downloads/decodes of distinct assets. Instances still share a template.
    const models = new Map<string, MountedNode | null>()
    const pending = toBuild.filter(node => node.kind === 'model')
    let cursor = 0
    const worker = async () => {
      while (cursor < pending.length) {
        this.assertActive()
        const node = pending[cursor++]!
        models.set(node.id, await this.buildModel(node, warnings))
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker))
    this.assertActive()

    try {
      // 2. 移除删掉的和要重建的节点。
      const rebuilt = new Set(toBuild.map(node => node.id))
      for (const id of [...this.mounted.keys()]) {
        if (!nextIds.has(id) || rebuilt.has(id)) this.remove(id)
      }
      for (const id of this.failed.keys()) if (!nextIds.has(id)) this.failed.delete(id)
      toBuild.forEach(node => {
        const entry = node.kind === 'model' ? models.get(node.id) : this.buildNode(node)
        if (entry) {
          this.mounted.set(node.id, entry)
          if (entry.animator) this.animators.add(entry.animator)
        }
      })

      const styleChanged = this.campus.configure(next.settings.rendering)
      // 3. 更新内容变了的节点。
      for (const node of next.nodes) {
        const entry = this.mounted.get(node.id)
        if (!entry) continue
        const restyle = styleChanged && (node.kind === 'model' || node.kind === 'primitive')
        if (entry.node === node && !restyle) continue
        if (entry.node) updateAppearance(entry, entry.node, node)
        entry.object.name = node.name
        entry.object.visible = node.visible
        applySceneTransform(entry.object, node.transform)
        if (node.kind === 'primitive' && entry.object instanceof Mesh) {
          const { shape, height = 3, width = 4, depth = 4 } = node.primitive
          const paving = shape === 'box' && height <= 0.05 * Math.min(width, depth)
          entry.object.castShadow = shape !== 'plane' && !(next.settings.rendering?.flatShadows && paving)
          const map = entry.object.material.map
          if (map?.userData.ownedPattern) {
            const filter = Math.max(4, next.settings.rendering?.anisotropy ?? 1)
            if (map.anisotropy !== filter) {
              map.anisotropy = filter
              map.needsUpdate = true
            }
          }
        }
        if (node.kind === 'model' && (restyle || entry.node?.kind !== 'model' || node.model !== entry.node.model)) {
          const before = entry.node?.kind === 'model' ? entry.node.model : null
          const full = restyle || (!before && !!next.settings.rendering) || before?.material !== node.model.material
          if (full || before?.overrides !== node.model.overrides) {
            const overrides = node.model.overrides
            const changed: Object3D[] = []
            for (const id of new Set([...Object.keys(before?.overrides ?? {}), ...Object.keys(overrides ?? {})])) {
              const part = entry.parts?.get(id)
              if (!part || before?.overrides?.[id] === overrides?.[id]) continue
              part.object.visible = overrides?.[id]?.visible ?? part.visible
              if (before?.overrides?.[id]?.material !== overrides?.[id]?.material) changed.push(part.object)
            }
            if (full) {
              if (restyle && before) restoreAuthoredMaterials(entry.object)
              entry.materials?.apply(node.model.material, overrides)
            } else if (changed.length) entry.materials?.apply(node.model.material, overrides, changed)
          }
          if (!before || before.animation !== node.model.animation) entry.animator?.configure(node.model.animation)
        }
        entry.node = node
      }

      // 4. 挂到父节点下；新的顶层对象最后交给引擎，让它为完整的树建索引。
      const added: Object3D[] = []
      for (const node of next.nodes) {
        const entry = this.mounted.get(node.id)
        if (!entry || this.attachedTo.get(node.id) === node.parentId) continue
        if (this.attachedTo.has(node.id)) this.detach(entry.object)
        if (node.parentId === null) added.push(entry.object)
        else {
          const parent = this.mounted.get(node.parentId)!.object
          this.suspend(parent)
          parent.add(entry.object)
        }
        this.attachedTo.set(node.id, node.parentId)
      }
      for (const object of added) {
        if (!this.host.addObject(object)) throw new Error(`无法加载场景对象 ${object.name}`)
        this.topLevel.add(object)
      }
      if (
        !previous ||
        toBuild.length ||
        previous.nodes.length !== next.nodes.length ||
        next.nodes.some((node, i) => node.id !== previous.nodes[i]?.id || node.parentId !== previous.nodes[i]?.parentId)
      )
        this.sortChildren(next)
      if (styleChanged || next.nodes !== previous?.nodes) this.host.invalidateContent?.()
    } finally {
      for (const root of this.suspended) if (this.topLevel.has(root)) this.host.addObject(root)
      this.suspended.clear()
    }

    // 5. 场景设置。打开视角只在 mount 时用：它不是实时状态。
    this.document = next
    if (next.settings !== previous?.settings) {
      try {
        this.host.setHelpers(this.options.editor ? next.settings.helpers : { grid: false, axes: false })
        await this.host.applySettings(next.settings, { hdrUrl: await this.hdrUrl(next) })
      } catch (error) {
        this.assertActive()
        warnings.push(error instanceof Error ? error.message : String(error))
      }
    }
    this.assertActive()
    return { warnings }
  }

  private async hdrUrl(document: SceneDocumentV2): Promise<string | null> {
    const id = document.settings.sky.mode === 'hdr' ? document.settings.sky.hdrAssetId : null
    if (!id) return null
    const asset = await this.assets.get(id)
    if (!asset || asset.assetType !== 'environment') throw new Error('环境贴图资产不存在或类型不正确')
    return this.resources.getOrCreate(asset).objectUrl
  }

  /** 同级顺序和文档一致（也是场景树的显示顺序）。 */
  private sortChildren(document: SceneDocumentV2): void {
    const order = new Map(document.nodes.map((node, index) => [node.id, index]))
    for (const entry of this.mounted.values()) {
      if (entry.node?.kind !== 'group' && entry.node?.kind !== 'panel-group') continue
      entry.object.children.sort(
        (a, b) =>
          (order.get(a.userData.sceneNodeId as string) ?? 1e9) - (order.get(b.userData.sceneNodeId as string) ?? 1e9),
      )
    }
  }

  private buildNode(node: Exclude<SceneNodeV2, { kind: 'model' }>): MountedNode {
    if (node.kind === 'group' || node.kind === 'panel-group') return { node: null, object: this.tag(new Group(), node) }
    if (node.kind === 'primitive') return { node: null, object: this.tag(createPrimitiveObject(node), node) }
    if (node.kind === 'path') return { node: null, object: this.tag(createPathObject(node), node) }
    if (node.kind === 'area') return { node: null, object: this.tag(createAreaObject(node), node) }
    if (node.kind === 'label') return { node: null, object: this.tag(createLabelObject(node), node) }
    if (node.kind === 'light') return { node: null, object: this.tag(createLightObject(node), node) }
    return { node: null, object: this.tag(new PanelObject(), node) }
  }

  private async buildModel(
    node: Extract<SceneNodeV2, { kind: 'model' }>,
    warnings: string[],
  ): Promise<MountedNode | null> {
    try {
      let resource = this.resources.get(node.model.assetId)
      if (!resource) {
        const asset = await this.assets.get(node.model.assetId)
        this.assertActive()
        if (!asset) throw new Error(`缺少资产 ${node.model.assetId}`)
        resource = this.resources.getOrCreate(asset)
      }
      const model = await this.host.loadGLTFModel(resource.objectUrl)
      this.assertActive()
      this.failed.delete(node.id)
      setEditorMetadata(model, {
        kind: 'assetInstance',
        assetRoot: true,
        assetId: node.model.assetId,
        instanceId: node.id,
      })
      const parts: NonNullable<MountedNode['parts']> = new Map()
      model.traverse(object => {
        const id = object.userData.assetNodeId
        if (object === model || typeof id !== 'string' || isPartSurface(object)) return
        const parent = object.parent?.userData.assetNodeId
        parts.set(id, { object, depth: (parts.get(parent)?.depth ?? -1) + 1, visible: object.visible })
      })
      const animator = model.animations.length ? new ModelAnimator(model, model.animations) : undefined
      return {
        node: null,
        object: this.tag(model, node),
        materials: new ModelMaterials(model, this.campus),
        parts,
        animator,
      }
    } catch (error) {
      this.assertActive()
      this.failed.set(node.id, node.model.assetId)
      warnings.push(`${node.name || node.id}：${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private tag(object: Object3D, node: SceneNodeV2): Object3D {
    object.userData.sceneNodeId = node.id
    object.userData.nodeKind = node.kind
    return object
  }

  private remove(id: string): void {
    const entry = this.mounted.get(id)!
    if (this.attachedTo.has(id)) this.detach(entry.object)
    this.mounted.delete(id)
    this.attachedTo.delete(id)
    // 模型和引擎的模型缓存共用几何体，不在这里释放；分组自己没有资源。作为节点的子对象先摘下来。
    if (entry.node?.kind === 'group' || entry.node?.kind === 'panel-group') {
      for (const child of [...entry.object.children]) if (child.userData.sceneNodeId) child.removeFromParent()
    }
    this.disposeNode(entry)
  }

  private disposeNode(entry: MountedNode): void {
    if (entry.animator) this.animators.delete(entry.animator)
    entry.animator?.dispose()
    entry.materials?.dispose()
    if (entry.object instanceof PanelObject) entry.object.dispose()
    else if (entry.node && !['model', 'group', 'panel-group'].includes(entry.node.kind)) {
      restoreAuthoredMaterials(entry.object)
      disposeOwned(entry.object)
    }
  }

  private detach(object: Object3D): void {
    if (this.topLevel.delete(object)) {
      if (!this.suspended.delete(object)) this.host.removeObject(object)
    } else {
      this.suspend(object)
      object.removeFromParent()
    }
  }

  /** 把包含 object 的顶层树暂时从引擎取下，直到本次更新结束。 */
  private suspend(object: Object3D): void {
    for (let current: Object3D | null = object; current; current = current.parent) {
      if (!this.topLevel.has(current)) continue
      if (!this.suspended.has(current)) {
        this.host.removeObject(current)
        this.suspended.add(current)
      }
      return
    }
  }
}
