import { Box3, type Object3D, Vector3 } from 'three'
import { ancestorIds, isLockedOrHidden } from '@twin-studio/core'
import type { EditorSession } from '../EditorSession'

export interface SelectionBox {
  left: number
  top: number
  width: number
  height: number
}

/** 编辑模式下处理点选、Shift 框选、部件、放置、绘制和右键菜单。 */
export class ViewportPointer {
  private marquee: { pointerId: number; x: number; y: number; additive: boolean; shift: boolean } | null = null
  private pressed: { x: number; y: number; button: number } | null = null
  private partPick = false
  private drawingClick = false
  private hoverX = 0
  private hoverY = 0
  private hoverFrame: number | null = null

  constructor(private readonly session: EditorSession) {
    const canvas = session.canvas
    // 在相机和变换控件处理按下事件前拦截，避免框选时转动视角。
    canvas.addEventListener('pointerdown', this.onMarqueeStart, true)
    canvas.addEventListener('lostpointercapture', this.onCaptureLost)
    window.addEventListener('blur', this.onBlur)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    window.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('click', this.onDrawingClick)
    canvas.addEventListener('contextmenu', this.onContextMenu)
  }

  dispose(): void {
    const canvas = this.session.canvas
    if (this.hoverFrame !== null) cancelAnimationFrame(this.hoverFrame)
    this.cancelMarquee()
    canvas.removeEventListener('pointerdown', this.onMarqueeStart, true)
    canvas.removeEventListener('lostpointercapture', this.onCaptureLost)
    window.removeEventListener('blur', this.onBlur)
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerleave', this.onPointerLeave)
    window.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('click', this.onDrawingClick)
    canvas.removeEventListener('contextmenu', this.onContextMenu)
  }

  private get editing(): boolean {
    return this.session.ui.mode === 'edit' && this.session.ui.ready
  }

  private readonly onMarqueeStart = (event: PointerEvent): void => {
    const { ui, canvas, gizmo } = this.session
    if (
      !this.editing ||
      event.button !== 0 ||
      !event.isPrimary ||
      this.marquee ||
      gizmo.dragging ||
      (!event.shiftKey && ui.tool !== 'marquee') ||
      this.session.drawingActive ||
      ui.placing
    )
      return
    event.stopImmediatePropagation()
    event.preventDefault()
    this.pressed = null
    this.partPick = false
    this.drawingClick = false
    this.setHovered(null)
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(event.pointerId)
    this.marquee = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      additive: event.ctrlKey || event.metaKey,
      shift: event.shiftKey,
    }
  }

  private readonly onCaptureLost = (event: PointerEvent): void => {
    if (this.marquee?.pointerId === event.pointerId) this.cancelMarquee()
  }

  private readonly onBlur = (): void => {
    this.cancelMarquee()
  }

  cancelMarquee(): boolean {
    if (!this.marquee) return false
    const { pointerId } = this.marquee
    this.marquee = null
    this.session.ui.marquee = null
    const canvas = this.session.canvas
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
    return true
  }

  private updateMarquee(event: PointerEvent): void {
    const start = this.marquee
    if (!start || (!this.session.ui.marquee && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4)) return
    const rect = this.session.canvas.getBoundingClientRect()
    this.session.ui.marquee = {
      left: Math.min(start.x, event.clientX) - rect.left,
      top: Math.min(start.y, event.clientY) - rect.top,
      width: Math.abs(event.clientX - start.x),
      height: Math.abs(event.clientY - start.y),
    }
  }

  /** 按屏幕投影中心框选可编辑叶节点。只在松手时查询，排除相机背后和裁剪面外的对象。 */
  private nodesInBox(box: SelectionBox): string[] {
    const { canvas, doc, engine, sync } = this.session
    const rect = canvas.getBoundingClientRect()
    const bounds = new Box3()
    const center = new Vector3()
    const result: string[] = []
    engine.camera.updateMatrixWorld()
    for (const node of doc.value.nodes) {
      if (node.kind === 'group' || node.kind === 'panel-group') continue
      const state = isLockedOrHidden(doc.value, node.id)
      if (state.locked || state.hidden) continue
      const object = sync.objectFor(node.id)
      if (!object?.visible) continue
      object.updateWorldMatrix(true, false)
      bounds.setFromObject(object)
      if (bounds.isEmpty()) object.getWorldPosition(center)
      else bounds.getCenter(center)
      center.project(engine.camera)
      if (center.z < -1 || center.z > 1) continue
      const x = ((center.x + 1) * rect.width) / 2
      const y = ((1 - center.y) * rect.height) / 2
      if (x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height) result.push(node.id)
    }
    return result
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.partPick = false
    this.drawingClick = false
    this.pressed = { x: event.clientX, y: event.clientY, button: event.button }
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const drag = this.marquee
    if (drag) {
      if (drag.pointerId !== event.pointerId) return
      this.updateMarquee(event)
      const box = this.session.ui.marquee
      this.cancelMarquee()
      if (!this.editing || this.session.drawingActive || this.session.ui.placing) return
      if (box) this.session.select(this.nodesInBox(box), drag.additive ? 'add' : 'replace')
      else {
        const id = this.pickNode(event.clientX, event.clientY, event.altKey, drag.shift || drag.additive)
        if (id) this.session.select([id], drag.shift || drag.additive ? 'toggle' : 'replace')
        else if (!drag.shift && !drag.additive) this.session.clearSelection()
      }
      return
    }
    const start = this.pressed
    this.pressed = null
    if (!start || !this.editing) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    if (event.target !== this.session.canvas) return
    if (this.session.drawingActive) {
      this.drawingClick = start.button === 0
      if (start.button === 2) this.session.setTool('select')
      return
    }
    if (start.button === 2) return this.openContextMenu(event.clientX, event.clientY)
    if (start.button !== 0 || this.session.gizmo.active) return
    if (this.session.ui.placing) return void this.session.panels.placeAt(event.clientX, event.clientY)
    const additive = event.shiftKey || event.ctrlKey || event.metaKey
    const id = this.pickNode(event.clientX, event.clientY, event.altKey, additive)
    if (!id) {
      if (!additive) this.session.clearSelection()
      return
    }
    this.partPick = !additive
    this.session.select([id], additive ? 'toggle' : 'replace')
  }

  /** 右键单击（右键拖动是平移相机）：选中点到的东西并打开菜单。放置面板时右键结束放置。 */
  private openContextMenu(clientX: number, clientY: number): void {
    if (this.session.ui.placing) return this.session.panels.stopPlacing()
    const id = this.pickNode(clientX, clientY, false, true)
    if (!id) this.session.clearSelection()
    else if (!this.session.selection.value.includes(id)) this.session.select([id])
    const point = this.session.engine.pointAt(clientX, clientY)
    this.session.ui.contextMenu = { x: clientX, y: clientY, point: point ? [point.x, point.y, point.z] : null }
  }

  closeContextMenu(): void {
    this.session.ui.contextMenu = null
  }

  private readonly onContextMenu = (event: MouseEvent): void => {
    if (this.session.ui.mode === 'edit') event.preventDefault()
  }

  private readonly onDrawingClick = (event: MouseEvent): void => {
    if (event.detail === 2 && this.partPick && this.editing && !this.session.drawingActive) {
      const hit = this.session.engine.pick(event.clientX, event.clientY)
      const id = hit && this.session.sync.nodeIdOf(hit.object)
      if (!id || isLockedOrHidden(this.session.doc.value, id).locked) return
      for (let obj: Object3D | null = hit.object; obj; obj = obj.parent) {
        const partId = obj.userData.assetNodeId
        if (partId && this.session.sync.partObject(id, partId) === obj) return this.session.selectPart(id, partId)
      }
      this.session.select([id])
    }
    if (!this.drawingClick || !this.editing || !this.session.drawingActive) return
    this.drawingClick = false
    // The browser counts clicks using the user's double-click settings, including small pointer movements.
    if (event.detail === 2) this.session.drawing.finish()
    else if (event.detail <= 1)
      this.session.drawing.addPoint(this.session.drawing.pointAt(event.clientX, event.clientY))
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.marquee) {
      if (this.marquee.pointerId === event.pointerId) this.updateMarquee(event)
      return
    }
    this.hoverX = event.clientX
    this.hoverY = event.clientY
    if (this.hoverFrame !== null) return
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = null
      if (this.session.disposed || !this.editing || this.marquee || this.pressed || this.session.gizmo.dragging) return
      if (this.session.drawingActive)
        return this.session.drawing.showCursor(this.session.drawing.pointAt(this.hoverX, this.hoverY))
      this.setHovered(this.session.ui.placing ? null : this.pickNode(this.hoverX, this.hoverY))
    })
  }

  private readonly onPointerLeave = (): void => {
    if (this.hoverFrame !== null) cancelAnimationFrame(this.hoverFrame)
    this.hoverFrame = null
    if (this.session.drawingActive) this.session.drawing.showCursor(null)
    this.setHovered(null)
  }

  setHovered(id: string | null): void {
    if (this.session.hovered.value === id) return
    this.session.hovered.value = id
    const object = id && !this.session.selection.value.includes(id) ? this.session.sync.objectFor(id) : null
    this.session.engine.setOutlined('hover', object ? [object] : [])
  }

  /** 鼠标下的节点；锁定的节点跳过。 */
  private pickNode(clientX: number, clientY: number, deep = false, preferSelection = false): string | null {
    const hit = this.session.engine.pick(clientX, clientY)
    const id = hit ? this.session.sync.nodeIdOf(hit.object) : null
    const doc = this.session.doc.value
    if (!id || isLockedOrHidden(doc, id).locked) return null
    if (deep) return id
    const chain = [...ancestorIds(doc, id), id]
    const selected = this.session.selection.value
    // 右键和修饰键优先命中已选对象，避免把框选的子节点换成整个组。
    if (preferSelection) {
      for (let i = chain.length - 1; i >= 0; i--) if (selected.includes(chain[i]!)) return chain[i]!
      return chain[0]!
    }
    const index = selected.length === 1 ? chain.indexOf(selected[0]!) : -1
    return chain[Math.min(index + 1, chain.length - 1)]!
  }
}
