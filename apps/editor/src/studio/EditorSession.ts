import { reactive, shallowRef } from 'vue'
import { Box3, type Matrix4, Vector3 } from 'three'
import {
  type AssetRepository,
  type TwinBindingTarget,
  BindingTargetResolver,
  type CameraView,
  createEmptyDocument,
  createTwinState,
  type DocumentChange,
  type EngineStats,
  type QualitySetting,
  DocumentStore,
  isLockedOrHidden,
  loadSceneDocument,
  nodeById,
  PanelLayer,
  type SceneDocumentV2,
  type SceneNodeV2,
  type SceneRepository,
  type SceneSettingsV2,
  scenePresets,
  SceneSync,
  targetForNode,
  targetNodeId,
  topmost,
  transformOf,
  TwinDataRuntime,
  TwinEngine,
  InteractionRuntime,
  SceneEffects,
  worldMatrixOf,
} from '@twin-studio/core'
import type { SceneConflict } from '@/api/adapter'
import { SceneConflictError } from '@/api/repositories'
import { CameraViews } from './session/CameraViews'
import { DeviceData } from './session/DeviceData'
import { NodeEffects } from './session/NodeEffects'
import { NodeEditing } from './session/NodeEditing'
import { type DrawingTool, isDrawingTool, ViewportDrawing } from './session/ViewportDrawing'
import { PanelManager } from './session/PanelManager'
import { ViewportPointer, type SelectionBox } from './session/ViewportPointer'
import { type GizmoMode, selectionPivot, TransformGizmo } from './TransformGizmo'

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'error'

/** 视口左侧快捷栏的工具。select 只选中，不显示变换手柄。 */
export type EditorTool = 'select' | 'marquee' | DrawingTool | GizmoMode

/** 场景仓库，加上选择「覆盖别人的修改」时要用的方法。 */
export interface EditorSceneRepository extends SceneRepository {
  overwrite(document: SceneDocumentV2, currentRevision: number): Promise<void>
}

export interface EditorSessionDeps {
  projectId: string
  projectName: string
  assets: AssetRepository
  scenes: EditorSceneRepository
  coverBookmarkId: string | null
  hasUploadedCover: boolean
  uploadCover: (cover: Blob, bookmarkId?: string) => Promise<string>
}

/**
 * 编辑器里一个打开的场景。
 *
 * 文档（DocumentStore）是唯一的真相：每次修改都是一个事务（edit），SceneSync 把文档画成三维场景，面板读 `doc`。
 * 三维对象从不被直接修改。
 *
 * 这个类只放核心：生命周期、文档与撤销、保存、选择、预览模式。其余功能按主题分在 `session/` 下，
 * 通过字段访问，例如 `session.nodes.addModel()`、`session.panels.addGroup()`。
 */
export class EditorSession {
  readonly engine: TwinEngine
  readonly sync: SceneSync
  readonly store: DocumentStore<SceneDocumentV2>
  readonly doc = shallowRef<SceneDocumentV2>(createEmptyDocument('', ''))
  readonly selection = shallowRef<string[]>([])
  /** 鼠标悬停的节点（视口和场景树互相高亮）。 */
  readonly hovered = shallowRef<string | null>(null)
  readonly twin = reactive(createTwinState())
  readonly ui = reactive({
    ready: false,
    stats: { fps: 0, quality: 'medium', setting: 'auto', pixelRatio: 1, drawCalls: 0, triangles: 0 } as EngineStats,
    coverBookmarkId: null as string | null,
    settingCover: false,
    error: '',
    warnings: [] as string[],
    mode: 'edit' as 'edit' | 'preview',
    tool: 'translate' as EditorTool,
    selectedPart: '',
    marquee: null as SelectionBox | null,
    drawingPoints: 0,
    drawingError: '',
    distance: 0,
    measurementCount: 0,
    lockScaleRatio: true,
    canUndo: false,
    canRedo: false,
    undoLabel: '',
    redoLabel: '',
    /** 三维对象同步完成一次就加一；场景树靠它知道对象都建好了。 */
    syncRevision: 0,
    saveState: 'saved' as SaveState,
    saveError: '',
    /** 保存时发现场景被别人改过。 */
    conflict: null as SceneConflict | null,
    /** 数据接口配置有问题时的提示。 */
    dataError: '',
    /** 右键菜单：屏幕位置和点到的场景位置。 */
    contextMenu: null as { x: number; y: number; point: [number, number, number] | null } | null,
    hasClipboard: false,
    previewEventName: '',
    /** 正在往这个标签组里放置面板。 */
    placing: null as string | null,
  })

  readonly effects = new NodeEffects(this)
  private readonly sceneEffects: SceneEffects
  readonly nodes = new NodeEditing(this)
  readonly cameras = new CameraViews(this)
  readonly devices = new DeviceData(this)
  readonly panels = new PanelManager(this)
  readonly drawing: ViewportDrawing
  readonly pointer: ViewportPointer
  readonly projectId: string
  readonly assets: AssetRepository
  readonly gizmo: TransformGizmo
  private readonly scenes: EditorSceneRepository
  private readonly resolver: BindingTargetResolver
  private readonly dataRuntime: TwinDataRuntime
  private readonly panelLayer: PanelLayer
  private previewInteractions: InteractionRuntime | null = null
  private readonly statsTimer: ReturnType<typeof setInterval>
  private gizmoIds: string[] = []
  private saveAttempt: { snapshot: SceneDocumentV2; document: SceneDocumentV2 } | null = null
  /** 已关闭：异步工作（截图、悬停检测）看到它就停止。 */
  disposed = false

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly deps: EditorSessionDeps,
  ) {
    this.ui.coverBookmarkId = deps.coverBookmarkId
    this.projectId = deps.projectId
    this.assets = deps.assets
    this.scenes = deps.scenes
    this.engine = new TwinEngine(canvas, { preserveDrawingBuffer: true })
    this.sync = new SceneSync(this.engine, this.assets, undefined, { editor: true })
    this.store = new DocumentStore(createEmptyDocument(deps.projectId, deps.projectName), 300)
    this.resolver = new BindingTargetResolver(
      id => this.sync.objectFor(id),
      (id, partId) => this.sync.partObject(id, partId),
    )
    this.sceneEffects = new SceneEffects(
      this.engine,
      this.twin,
      this.resolver,
      () => this.doc.value,
      () => this.ui.syncRevision,
    )
    this.dataRuntime = new TwinDataRuntime(this.twin, this.resolver)
    let dragStart: SceneDocumentV2 | null = null
    this.gizmo = new TransformGizmo(this.engine, {
      onStart: () => (dragStart = this.store.document),
      onChange: ({ worlds }) => this.applyGizmo(worlds),
      onScale: (factor, center) => {
        if (dragStart) this.applyUniformScale(dragStart, this.gizmoIds, factor, center, true)
      },
      onEnd: changed => {
        dragStart = null
        this.store.seal()
        // A final pointer move may already have been flushed while controls were still dragging.
        if (changed) void this.sync.settled().then(() => this.refreshSelectionVisuals())
      },
    })
    this.gizmo.setMode('translate')
    this.panelLayer = new PanelLayer(this.engine, id => this.sync.objectFor(id), this.twin)
    this.store.subscribe(change => this.onDocumentChange(change))
    this.drawing = new ViewportDrawing(this)
    this.pointer = new ViewportPointer(this)
    this.ui.stats = this.engine.getStats()
    this.statsTimer = setInterval(() => {
      this.ui.stats = this.engine.getStats()
    }, 1000)
  }

  // ================================================================ 生命周期

  setQuality(quality: QualitySetting): void {
    this.engine.setQuality(quality)
    this.ui.stats = this.engine.getStats()
  }

  async open(): Promise<void> {
    try {
      const saved = await this.scenes.load(this.projectId)
      if (this.disposed) return
      const document = saved ?? createEmptyDocument(this.projectId, this.deps.projectName)
      this.store.reset(document)
      const { warnings } = await this.sync.mount(this.store.document)
      if (this.disposed) return
      this.ui.syncRevision++
      this.ui.warnings = warnings
      this.panelLayer.setDocument(this.store.document)
      this.dataRuntime.initialize(this.projectId, document.bindings)
      this.startData(document)
      if (!document.cameraView) await this.engine.fitAll(0)
      this.ui.saveState = saved ? 'saved' : 'unsaved'
      this.ui.ready = true
    } catch (error) {
      if (this.disposed) return
      this.ui.error = error instanceof Error ? error.message : String(error)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearInterval(this.statsTimer)
    this.pointer.dispose()
    this.drawing.dispose()
    this.exitPreview()
    this.sceneEffects.dispose()
    this.panelLayer.dispose()
    this.dataRuntime.stop()
    this.gizmo.dispose()
    this.sync.dispose()
    this.engine.dispose()
  }

  // ================================================================ 文档

  /** 一次可撤销的修改。预览时不生效。 */
  edit(label: string, recipe: (draft: SceneDocumentV2) => void, options: { coalesceKey?: string } = {}): boolean {
    if (this.ui.mode === 'preview' || !this.ui.ready) return false
    return this.store.transaction(label, recipe, options)
  }

  /** 结束一串合并的修改（拖动数值后松手）。 */
  commit(): void {
    this.store.seal()
  }

  undo(): void {
    if (this.ui.mode === 'edit') this.store.undo()
  }

  redo(): void {
    if (this.ui.mode === 'edit') this.store.redo()
  }

  /** 改场景环境（天空、光照、雾、天气等）。拖滑块时传 coalesceKey，松手前合并成一步撤销。 */
  updateSettings(recipe: (settings: SceneSettingsV2) => void, label = '场景设置', coalesceKey?: string): void {
    this.edit(label, draft => recipe(draft.settings), { coalesceKey })
  }

  toggleGround(): void {
    const enabled = !this.doc.value.settings.ground.enabled
    this.updateSettings(s => void (s.ground.enabled = enabled), enabled ? '恢复默认地面' : '删除默认地面')
  }

  /** 套用一个氛围预设，算一步撤销。 */
  applyPreset(id: string): void {
    const preset = scenePresets.find(item => item.id === id)
    if (preset) this.edit(`氛围：${preset.name}`, draft => void (draft.settings = preset.apply(draft.settings)))
  }

  node(id: string): SceneNodeV2 | undefined {
    return nodeById(this.doc.value, id)
  }

  /** 属性、数据、特效和交互共用同一个编辑目标。 */
  get selectedPartTarget() {
    const [instanceId] = this.selection.value
    const assetNodeId = this.ui.selectedPart
    return instanceId && assetNodeId && this.selection.value.length === 1
      ? { type: 'asset-node' as const, instanceId, assetNodeId }
      : null
  }

  get selectedTarget(): TwinBindingTarget | null {
    const [node] = this.selectedNodes
    if (!node || this.selection.value.length !== 1) return null
    return this.selectedPartTarget ?? targetForNode(node)
  }

  get selectedNodes(): SceneNodeV2[] {
    return this.selection.value.flatMap(id => this.node(id) ?? [])
  }

  private onDocumentChange(change: DocumentChange<SceneDocumentV2>): void {
    const { document: next, previous } = change
    this.saveAttempt = null
    this.doc.value = next
    if (this.ui.mode === 'preview' && next.settings.autoRotate !== previous.settings.autoRotate)
      this.engine.rig.setAutoRotate(next.settings.autoRotate ?? false)
    this.ui.canUndo = this.store.canUndo
    this.ui.canRedo = this.store.canRedo
    this.ui.undoLabel = this.store.undoLabel ?? ''
    this.ui.redoLabel = this.store.redoLabel ?? ''
    // open() mounts the initial snapshot itself. Subsequent reloads still need a full sync.
    if (change.origin === 'reset' && !this.ui.ready) return
    if (
      change.patches.length &&
      change.patches.every(({ path }) => path[0] === 'nodes' && typeof path[1] === 'number' && path[2] === 'transform')
    ) {
      this.ui.saveState = this.store.isDirty ? 'unsaved' : 'saved'
      void this.sync
        .updateTransforms(
          next,
          change.patches.map(p => p.path[1] as number),
        )
        .then(() => {
          if (!this.disposed && this.doc.value === next && !this.gizmo.dragging) this.refreshSelectionVisuals()
        })
      return
    }
    void this.sync.update(next).then(({ warnings }) => {
      if (this.disposed) return
      if (warnings.length) this.ui.warnings = warnings
      this.ui.syncRevision++
      this.panelLayer.setDocument(next)
      this.dataRuntime.refresh()
      this.refreshSelectionVisuals()
    })
    if (change.origin === 'reset') return
    if (next.bindings !== previous.bindings) {
      this.dataRuntime.initialize(this.projectId, next.bindings)
      this.startData(next)
    } else if (next.dataSources !== previous.dataSources) this.startData(next)
    this.ui.saveState = this.store.isDirty ? 'unsaved' : 'saved'
    const ids = new Set(next.nodes.map(node => node.id))
    if (this.selection.value.some(id => !ids.has(id))) this.select(this.selection.value.filter(id => ids.has(id)))
    if (this.ui.placing && !ids.has(this.ui.placing)) this.panels.stopPlacing()
  }

  /** 启动数据接口。配置有问题时不影响编辑，只给提示。 */
  private startData(document: SceneDocumentV2): void {
    try {
      this.dataRuntime.start(document.dataSources)
      this.ui.dataError = ''
    } catch (error) {
      this.ui.dataError = error instanceof Error ? error.message : String(error)
    }
  }

  // ================================================================ 保存

  async save(): Promise<boolean> {
    const current = this.store.document
    this.ui.saveState = 'saving'
    try {
      await this.scenes.save(this.documentToSave(current))
      this.afterSave(current)
      return true
    } catch (error) {
      this.ui.saveState = 'error'
      if (error instanceof SceneConflictError) this.ui.conflict = error.conflict
      else this.ui.saveError = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  /** 场景被别人改过时选择覆盖：用当前内容替换最新版本。 */
  async overwriteConflict(): Promise<boolean> {
    const conflict = this.ui.conflict
    if (!conflict) return false
    const current = this.store.document
    this.ui.conflict = null
    this.ui.saveState = 'saving'
    try {
      await this.scenes.overwrite(this.documentToSave(current), conflict.currentRevision)
      this.afterSave(current)
      return true
    } catch (error) {
      this.ui.saveState = 'error'
      this.ui.saveError = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  /** 场景被别人改过时选择加载最新：放弃当前未保存的修改。 */
  async reloadLatest(): Promise<void> {
    this.ui.conflict = null
    const latest = await this.scenes.load(this.projectId)
    this.select([])
    this.store.reset(latest ?? createEmptyDocument(this.projectId, this.deps.projectName))
    this.dataRuntime.initialize(this.projectId, this.store.document.bindings)
    this.startData(this.store.document)
    this.ui.saveState = 'saved'
    this.ui.saveError = ''
  }

  /** 绝不保存读取时会被拒绝的文档，否则这个场景就再也打不开了。 */
  private documentToSave(current: SceneDocumentV2): SceneDocumentV2 {
    // Retrying a failed PUT must keep its updatedAt as well as its saveId.
    if (this.saveAttempt?.snapshot === current && this.saveAttempt.document.metadata.name === this.deps.projectName)
      return this.saveAttempt.document
    const document = loadSceneDocument({
      ...current,
      metadata: { ...current.metadata, name: this.deps.projectName, updatedAt: new Date().toISOString() },
    }).document
    this.saveAttempt = { snapshot: current, document }
    return document
  }

  private afterSave(saved: SceneDocumentV2): void {
    if (this.saveAttempt?.snapshot === saved) this.saveAttempt = null
    if (this.store.document === saved) this.store.markSaved()
    this.ui.saveState = this.store.isDirty ? 'unsaved' : 'saved'
    this.ui.saveError = ''
    if (!this.ui.coverBookmarkId && !this.deps.hasUploadedCover) {
      void this.captureBlob(480)
        .then(cover => {
          if (cover && !this.disposed && !this.ui.coverBookmarkId) return this.deps.uploadCover(cover)
        })
        .catch(() => {}) // 自动封面失败不影响已保存的场景。
    }
  }

  // ================================================================ 截图

  async setBookmarkCover(id: string): Promise<void> {
    const bookmark = this.doc.value.bookmarks.find(item => item.id === id)
    if (!bookmark) throw new Error('镜头不存在')
    if (this.ui.settingCover) throw new Error('正在更新封面')
    this.ui.settingCover = true
    try {
      const cover = await this.withCleanFrame(() => this.engine.renderView(bookmark.view, 640))
      if (!cover || this.disposed) throw new Error('镜头截图失败，请重试')
      await this.deps.uploadCover(cover, id)
      this.ui.coverBookmarkId = id
    } finally {
      this.ui.settingCover = false
    }
  }

  /** 从指定视角截一张不含辅助线的图，不移动用户的相机。 */
  captureFrom(view: CameraView, width: number): Promise<string | null> {
    return this.withCleanFrame(() => this.engine.renderView(view, width)).then(blob => (blob ? dataUrlOf(blob) : null))
  }

  private captureBlob(width: number): Promise<Blob | null> {
    return this.withCleanFrame(() => this.engine.screenshot(width))
  }

  private async withCleanFrame(render: () => Promise<Blob | null>): Promise<Blob | null> {
    const helpers = this.doc.value.settings.helpers
    this.drawing.ruler.completed.visible = false
    this.drawing.preview.visible = false
    this.engine.setHelpers({ grid: false, axes: false })
    this.gizmo.setVisible(false)
    this.engine.setOutlined('selection', [])
    this.engine.setOutlined('hover', [])
    this.panelLayer.setSelected([])
    this.panelLayer.flush()
    try {
      return await render()
    } finally {
      if (!this.disposed) {
        this.drawing.ruler.completed.visible = this.ui.mode === 'edit'
        this.drawing.preview.visible = this.drawingActive && this.ui.mode === 'edit'
        if (this.ui.mode === 'edit') this.engine.setHelpers(helpers)
        this.refreshSelectionVisuals()
      }
    }
  }

  // ================================================================ 选择

  select(ids: readonly string[], mode: 'replace' | 'toggle' | 'add' = 'replace'): void {
    this.ui.selectedPart = ''
    let next: string[]
    if (mode === 'replace') next = [...new Set(ids)]
    else if (mode === 'add') next = [...new Set([...this.selection.value, ...ids])]
    else {
      next = [...this.selection.value]
      for (const id of ids) {
        const at = next.indexOf(id)
        if (at >= 0) next.splice(at, 1)
        else next.push(id)
      }
    }
    const same = next.length === this.selection.value.length && next.every((id, i) => id === this.selection.value[i])
    if (!same) this.selection.value = next
    this.refreshSelectionVisuals()
  }

  selectPart(nodeId: string, partId: string): void {
    const selectedPart = this.sync.partObject(nodeId, partId) ? partId : ''
    const sameModel = this.selection.value.length === 1 && this.selection.value[0] === nodeId
    if (sameModel && this.ui.selectedPart === selectedPart) return
    if (!sameModel) this.selection.value = [nodeId]
    this.ui.selectedPart = selectedPart
    this.refreshSelectionVisuals()
  }

  setPartVisible(visible: boolean): void {
    const [id] = this.selection.value
    const partId = this.ui.selectedPart
    if (!partId || !id) return
    this.edit('部件显隐', draft => {
      const node = draft.nodes.find(n => n.id === id)
      if (node?.kind === 'model') ((node.model.overrides ??= {})[partId] ??= {}).visible = visible
    })
  }

  selectAll(): void {
    if (this.ui.mode !== 'edit' || !this.ui.ready || this.gizmo.dragging) return
    if (this.drawingActive || this.ui.placing) return
    this.pointer.cancelMarquee()
    this.select(this.doc.value.nodes.filter(node => node.parentId === null && !node.locked).map(node => node.id))
  }

  clearSelection(): void {
    this.select([])
  }

  refreshSelectionVisuals(): void {
    if (this.disposed || this.ui.mode !== 'edit') return
    const objects = this.selection.value.flatMap(
      id => this.sync.partObject(id, this.ui.selectedPart) ?? this.sync.objectFor(id) ?? [],
    )
    this.engine.setOutlined('selection', objects)
    this.panelLayer.setSelected(this.selection.value)
    // 选择工具和放置面板时不显示手柄：手柄会挡住点击。
    const hideGizmo =
      !!this.ui.selectedPart ||
      this.ui.tool === 'select' ||
      this.ui.tool === 'marquee' ||
      this.drawingActive ||
      !!this.ui.placing
    this.gizmoIds = hideGizmo ? [] : this.transformIds
    this.gizmo.attach(this.gizmoIds.flatMap(id => this.sync.objectFor(id) ?? []))
    this.gizmo.setVisible(this.gizmoIds.length > 0)
  }

  get drawingActive(): boolean {
    return isDrawingTool(this.ui.tool)
  }

  setTool(tool: EditorTool): void {
    this.pointer.cancelMarquee()
    if (tool === 'marquee' && this.ui.placing) this.panels.stopPlacing()
    if (this.drawingActive) this.drawing.reset()
    this.ui.tool = tool
    if (isDrawingTool(tool)) {
      this.panels.stopPlacing()
      this.pointer.closeContextMenu()
      this.pointer.setHovered(null)
      this.clearSelection()
      this.drawing.preview.visible = true
      this.canvas.focus()
    } else if (tool !== 'select' && tool !== 'marquee') this.gizmo.setMode(tool)
    this.refreshSelectionVisuals()
  }

  focusSelection(): Promise<boolean> {
    const [id] = this.selection.value
    const part = id && this.ui.selectedPart ? this.sync.partObject(id, this.ui.selectedPart) : null
    return part ? this.engine.focusBox(new Box3().setFromObject(part, true)) : this.focusNodes(this.selection.value)
  }

  /** 相机框住这些节点和它们显示着的面板。 */
  private focusNodes(ids: readonly string[]): Promise<boolean> {
    const box = new Box3()
    for (const id of ids) {
      const object = this.sync.objectFor(id)
      if (object) box.expandByObject(object, true)
      this.panelLayer.expandWithPanels(box, id)
    }
    return this.engine.focusBox(box)
  }

  /** 固定视角：透视、顶、前、右，都框住整个场景。 */
  async viewFrom(direction: 'top' | 'front' | 'right' | 'perspective'): Promise<void> {
    const box = new Box3()
    for (const object of this.sync.roots) box.expandByObject(object, true)
    if (box.isEmpty()) box.set(new Vector3(-20, 0, -20), new Vector3(20, 10, 20))
    const directions = {
      top: new Vector3(0, 1, 0.0001),
      front: new Vector3(0, 0.25, 1),
      right: new Vector3(1, 0.25, 0),
      perspective: new Vector3(1, 0.8, 1),
    }
    await this.engine.rig.fitBox(box, { direction: directions[direction], duration: 0.6, padding: 1.05 })
  }

  private applyGizmo(worlds: Matrix4[]): void {
    const ids = this.gizmoIds
    const snapshot = this.doc.value
    const indices = new Map(snapshot.nodes.map((node, index) => [node.id, index]))
    const label = this.ui.tool === 'rotate' ? '旋转' : this.ui.tool === 'scale' ? '缩放' : '移动'
    this.edit(
      label,
      draft => {
        ids.forEach((id, index) => {
          const node = draft.nodes[indices.get(id)!]
          const world = worlds[index]
          if (!node || !world) return
          node.transform = transformOf(worldMatrixOf(snapshot, node.parentId).invert().multiply(world))
        })
      },
      { coalesceKey: `gizmo:${ids.join(',')}` },
    )
  }

  /** 父子同时选中时只改最上层，子节点通过层级继承变换。 */
  get transformIds(): string[] {
    if (this.ui.selectedPart) return []
    const doc = this.doc.value
    return topmost(doc, this.selection.value).filter(id => !isLockedOrHidden(doc, id).locked)
  }

  /** 与拖动手柄一致，按当前大小缩放。每次点击独立撤销。 */
  scaleSelection(factor: number): void {
    if (this.gizmo.dragging || !Number.isFinite(factor) || factor <= 0 || factor === 1) return
    const ids = this.transformIds
    if (!ids.length) return
    const center = selectionPivot(ids.flatMap(id => this.sync.objectFor(id) ?? []))
    this.applyUniformScale(this.doc.value, ids, factor, center, false)
  }

  private applyUniformScale(
    start: SceneDocumentV2,
    ids: string[],
    factor: number,
    center: Vector3,
    dragging: boolean,
  ): void {
    const indices = new Map(this.doc.value.nodes.map((node, index) => [node.id, index]))
    this.edit(
      '缩放',
      draft => {
        for (const id of ids) {
          const original = nodeById(start, id)
          const node = draft.nodes[indices.get(id)!]
          if (!node || !original) continue
          node.transform.scale = new Vector3(...original.transform.scale).multiplyScalar(factor).toArray()
          if (ids.length === 1) continue
          // 多选围绕共同中心缩放。先将中心换算到父节点坐标，保留节点原有旋转和各轴符号。
          const parent = worldMatrixOf(start, original.parentId)
          if (parent.determinant() === 0) continue
          const pivot = center.clone().applyMatrix4(parent.invert())
          node.transform.position = new Vector3(...original.transform.position)
            .sub(pivot)
            .multiplyScalar(factor)
            .add(pivot)
            .toArray()
        }
      },
      dragging ? { coalesceKey: `gizmo:${ids.join(',')}` } : {},
    )
  }

  // ================================================================ 预览

  /** 预览：和 Viewer SDK 看到的一样，点击对象执行配置的交互，面板按模板的显示方式出现。 */
  enterPreview(): void {
    if (this.ui.mode === 'preview') return
    this.pointer.cancelMarquee()
    if (this.drawingActive) this.setTool('select')
    this.panels.stopPlacing()
    this.clearSelection()
    this.ui.contextMenu = null
    this.drawing.ruler.completed.visible = false
    this.ui.mode = 'preview'
    this.engine.rig.setAutoRotate(this.doc.value.settings.autoRotate ?? false)
    this.panelLayer.setPlaying(true)
    this.engine.setHelpers({ grid: false, axes: false })
    this.engine.setOutlined('hover', [])
    this.gizmo.setVisible(false)
    const select = (target: TwinBindingTarget) => {
      const object = this.resolver.resolve(target)
      this.engine.setOutlined('selection', object ? [object] : [])
      this.panelLayer.setClicked(targetNodeId(target))
    }
    const clear = () => {
      this.engine.setOutlined('selection', [])
      this.panelLayer.setClicked(null)
    }
    this.previewInteractions = new InteractionRuntime(
      this.canvas,
      this.engine,
      () => this.sync.roots,
      this.twin,
      this.doc.value.interactions ?? [],
      {
        resolver: this.resolver,
        select,
        clear,
        focus: target => {
          if (target.type !== 'asset-node') return this.focusNodes([targetNodeId(target)])
          const part = this.resolver.resolve(target)
          return part ? this.engine.focusBox(new Box3().setFromObject(part, true)) : Promise.resolve(false)
        },
        flyToBookmark: id => {
          const view = this.doc.value.bookmarks.find(item => item.id === id)?.view
          return view ? this.engine.flyTo(view) : Promise.resolve(false)
        },
        playAnimation: (target, clip, mode) => this.sync.animatorFor(targetNodeId(target))?.play(clip, mode),
        stopAnimation: (target, clip) => this.sync.animatorFor(targetNodeId(target))?.stop(clip),
        deviceId: target => this.twin.getBindingByTarget(target)?.device.id ?? null,
        emit: event => {
          this.ui.previewEventName = event.eventName
        },
      },
      hit => select(hit.target),
      clear,
    )
  }

  exitPreview(): void {
    if (!this.previewInteractions) return
    this.sync.resetAnimations()
    this.previewInteractions.dispose()
    this.previewInteractions = null
    this.ui.previewEventName = ''
    this.engine.rig.setAutoRotate(false)
    this.engine.rig.cancelFlight()
    this.panelLayer.setPlaying(false)
    this.drawing.ruler.completed.visible = true
    this.ui.mode = 'edit'
    this.engine.setOutlined('selection', [])
    this.engine.setHelpers(this.doc.value.settings.helpers)
    this.refreshSelectionVisuals()
  }
}

function dataUrlOf(blob: Blob): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })
}
