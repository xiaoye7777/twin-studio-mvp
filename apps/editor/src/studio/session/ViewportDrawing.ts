import { BufferAttribute, BufferGeometry, Group, Points, PointsMaterial, ShapeUtils, Vector2, Vector3 } from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { identityTransform, newId, uniqueName } from '@twin-studio/core'
import type { EditorSession, EditorTool } from '../EditorSession'
import { RulerMarks } from './RulerMarks'

// Matches the scene format's maximum path length, with one extra slot for the cursor.
const MAX_POINTS = 500

export type DrawingTool = 'flow' | 'area' | 'distance'

export function isDrawingTool(tool: EditorTool): tool is DrawingTool {
  return tool === 'flow' || tool === 'area' || tool === 'distance'
}

export class ViewportDrawing {
  readonly preview = new Group()
  readonly ruler: RulerMarks
  private readonly points: Vector3[] = []
  private readonly positions = new BufferAttribute(new Float32Array((MAX_POINTS + 1) * 3), 3)
  private readonly geometry = new BufferGeometry()
  private readonly segments = new LineSegmentsGeometry().setPositions(new Float32Array((MAX_POINTS + 1) * 6))
  // The ground and grid render in the transparent pass. Draw the guides after them without touching depth.
  private readonly stroke = new LineMaterial({
    color: '#38d6ff',
    linewidth: 3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  private readonly dots = new PointsMaterial({
    color: '#38d6ff',
    size: 6,
    sizeAttenuation: false,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })

  constructor(private readonly session: EditorSession) {
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setDrawRange(0, 0)
    this.segments.instanceCount = 0
    this.preview.renderOrder = 20
    const line = new LineSegments2(this.segments, this.stroke)
    const vertices = new Points(this.geometry, this.dots)
    for (const object of [line, vertices]) {
      object.frustumCulled = false
      object.renderOrder = 20
      this.preview.add(object)
    }
    this.preview.visible = false
    this.ruler = new RulerMarks(this.preview)
    session.engine.overlay.add(this.preview, this.ruler.completed)
  }

  pointAt(x: number, y: number): Vector3 | null {
    const engine = this.session.engine
    if (this.session.ui.tool !== 'area') return engine.pointAt(x, y)
    const ndc = engine.toNdc(x, y)
    return ndc ? engine.raycastGround(ndc) : null
  }

  private setVertex(index: number, point: Vector3): void {
    this.positions.setXYZ(index, point.x, point.y, point.z)
    this.positions.needsUpdate = true
    if (index === 0) return
    this.setSegment(index - 1, this.points[index - 1]!, point)
  }

  private setSegment(index: number, start: Vector3, end: Vector3): void {
    const { instanceStart, instanceEnd } = this.segments.attributes
    instanceStart!.setXYZ(index, start.x, start.y, start.z)
    instanceEnd!.setXYZ(index, end.x, end.y, end.z)
    // The start and end attributes share one interleaved GPU buffer.
    instanceEnd!.needsUpdate = true
  }

  /** Show the last segment up to the pointer without adding it to the document. */
  showCursor(point: Vector3 | null): void {
    const ui = this.session.ui
    const count = this.points.length
    if (point) this.setVertex(count, point)
    const visible = count + (point ? 1 : 0)
    this.geometry.setDrawRange(0, visible)
    let segmentCount = Math.max(0, visible - 1)
    if (ui.tool === 'area' && visible >= 3) {
      this.setSegment(segmentCount++, point ?? this.points[count - 1]!, this.points[0]!)
    }
    this.segments.instanceCount = segmentCount
    if (ui.tool === 'distance') {
      const last = this.points.at(-1)
      this.ruler.update(this.points, point)
      ui.distance = this.fixedLength + (last && point ? last.distanceTo(point) : 0)
    }
  }

  private fixedLength = 0

  addPoint(point: Vector3 | null): void {
    if (!point) return
    const ui = this.session.ui
    const last = this.points.at(-1)
    if (last?.equals(point) || this.points.length >= MAX_POINTS) return
    if (ui.tool === 'area' && this.points.length >= 3 && point.equals(this.points[0]!)) return
    if (ui.tool === 'distance' && last) this.fixedLength += last.distanceTo(point)
    ui.drawingError = ''
    this.setVertex(this.points.length, point)
    this.points.push(point)
    this.session.ui.drawingPoints = this.points.length
    this.showCursor(null)
    if (this.points.length === MAX_POINTS) this.finish()
  }

  undoPoint(): void {
    this.session.ui.drawingError = ''
    const removed = this.points.pop()
    const last = this.points.at(-1)
    if (this.session.ui.tool === 'distance' && removed && last)
      this.fixedLength = Math.max(0, this.fixedLength - last.distanceTo(removed))
    this.session.ui.drawingPoints = this.points.length
    this.showCursor(null)
  }

  finish(): void {
    if (this.points.length < 2) return
    const tool = this.session.ui.tool
    if (tool === 'distance') {
      this.showCursor(null)
      this.ruler.finish(this.points, this.fixedLength, this.stroke)
      this.session.ui.measurementCount++
      this.session.setTool('select')
      return
    }
    if (tool !== 'flow' && tool !== 'area') return
    const area = tool === 'area'
    if (
      area &&
      (this.points.length < 3 || Math.abs(ShapeUtils.area(this.points.map(p => new Vector2(p.x, p.z)))) < 1e-8)
    ) {
      this.session.ui.drawingError = '区域至少需要三个不共线的点'
      return
    }
    const origin = area
      ? this.points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(this.points.length)
      : this.points[0]!
    const local = this.points.map(point => point.clone().sub(origin).toArray())
    const id = newId('node')
    const label = area ? '区域' : '能流线'
    this.session.edit('绘制' + label, draft => {
      const base = {
        id,
        parentId: null,
        name: uniqueName(draft, label),
        visible: true,
        locked: false,
        transform: { ...identityTransform(), position: origin.toArray() },
      }
      if (area) {
        draft.nodes.push({
          ...base,
          kind: 'area',
          area: { points: local, color: '#35c6b4', opacity: 0.55, wallHeight: 3, label: '' },
        })
      } else {
        draft.nodes.push({
          ...base,
          kind: 'path',
          path: {
            points: local,
            style: 'flow',
            closed: false,
            color: '#38d6ff',
            width: 0.6,
            speed: 1.5,
            opacity: 0.95,
          },
        })
      }
    })
    this.session.setTool('select')
    this.session.select([id])
  }

  private clearPoints(): void {
    this.fixedLength = 0
    this.session.ui.distance = 0
    this.session.ui.drawingError = ''
    this.points.length = 0
    this.session.ui.drawingPoints = 0
    this.showCursor(null)
  }

  reset(): void {
    this.clearPoints()
    this.preview.visible = false
  }

  clearMeasurements(): void {
    this.ruler.clear()
    this.session.ui.measurementCount = 0
  }

  dispose(): void {
    this.ruler.update([], null)
    this.clearMeasurements()
    this.ruler.completed.removeFromParent()
    this.preview.removeFromParent()
    this.geometry.dispose()
    this.segments.dispose()
    this.stroke.dispose()
    this.dots.dispose()
  }
}
