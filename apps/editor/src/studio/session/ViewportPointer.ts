import { isLockedOrHidden } from '@twin-studio/core'
import type { EditorSession } from '../EditorSession'

/**
 * 三维视口里的鼠标（编辑模式）：单击选中，Shift / Ctrl 单击多选，悬停描边，右键菜单；
 * 正在放置面板时，单击就是放一个。拖动超过 4 像素算旋转相机，不算点击。
 */
export class ViewportPointer {
  private pressed: { x: number; y: number; button: number } | null = null
  private partPick: string | null = null
  private drawingClick = false
  private hoverX = 0
  private hoverY = 0
  private hoverFrame: number | null = null

  constructor(private readonly session: EditorSession) {
    const canvas = session.canvas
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

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.partPick = null
    this.drawingClick = false
    this.pressed = { x: event.clientX, y: event.clientY, button: event.button }
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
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
    const id = this.pickNode(event.clientX, event.clientY)
    if (!id) {
      if (!additive) this.session.clearSelection()
      return
    }
    if (!additive && this.session.node(id)?.kind === 'model') this.partPick = id
    this.session.select([id], additive ? 'toggle' : 'replace')
  }

  /** 右键单击（右键拖动是平移相机）：选中点到的东西并打开菜单。放置面板时右键结束放置。 */
  private openContextMenu(clientX: number, clientY: number): void {
    if (this.session.ui.placing) return this.session.panels.stopPlacing()
    const id = this.pickNode(clientX, clientY)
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
      const id = this.partPick
      const hit = this.session.engine.pick(event.clientX, event.clientY)
      for (let obj = hit?.object; obj; obj = obj.parent ?? undefined) {
        const partId = obj.userData.assetNodeId
        if (this.session.sync.partObject(id, partId) === obj) return this.session.selectPart(id, partId)
      }
    }
    if (!this.drawingClick || !this.editing || !this.session.drawingActive) return
    this.drawingClick = false
    // The browser counts clicks using the user's double-click settings, including small pointer movements.
    if (event.detail === 2) this.session.drawing.finish()
    else if (event.detail <= 1)
      this.session.drawing.addPoint(this.session.drawing.pointAt(event.clientX, event.clientY))
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.hoverX = event.clientX
    this.hoverY = event.clientY
    if (this.hoverFrame !== null) return
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = null
      if (this.session.disposed || !this.editing || this.pressed || this.session.gizmo.dragging) return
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
  private pickNode(clientX: number, clientY: number): string | null {
    const hit = this.session.engine.pick(clientX, clientY)
    const id = hit ? this.session.sync.nodeIdOf(hit.object) : null
    return id && !isLockedOrHidden(this.session.doc.value, id).locked ? id : null
  }
}
