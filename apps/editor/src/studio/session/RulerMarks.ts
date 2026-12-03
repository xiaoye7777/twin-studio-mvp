import { Group, Vector3 } from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { TextSprite } from '@twin-studio/core'

const metres = (value: number) => `${value.toFixed(2)} 米`

/** Editor-only labels and completed rulers, in world coordinates. */
export class RulerMarks {
  readonly completed = new Group()
  private readonly labels: TextSprite[] = []

  constructor(private readonly preview: Group) {
    this.completed.renderOrder = preview.renderOrder
  }

  update(points: readonly Vector3[], cursor: Vector3 | null): void {
    const segments = Math.max(0, points.length - 1)
    const last = points.at(-1)
    const live = !!(last && cursor && !last.equals(cursor))
    const count = segments + Number(live)
    while (this.labels.length > count) {
      const label = this.labels.pop()!
      label.removeFromParent()
      label.dispose()
    }
    // Earlier segments stay fixed until the user undoes a point.
    if (segments) this.label(segments - 1, points[segments - 1]!, points[segments]!)
    if (live) this.label(segments, last!, cursor!)
  }

  private label(index: number, a: Vector3, b: Vector3): void {
    const label = this.labels[index] ?? this.makeLabel(this.preview)
    this.labels[index] = label
    this.setText(label, metres(a.distanceTo(b)))
    label.position.addVectors(a, b).multiplyScalar(0.5)
  }

  private makeLabel(group: Group): TextSprite {
    const label = new TextSprite(undefined, 7)
    label.material.depthTest = false
    label.renderOrder = 22
    group.add(label)
    return label
  }

  private setText(label: TextSprite, text: string): void {
    label.setContent({ lines: [text], style: 'tag', color: '#38d6ff', background: '#0b2233', size: 0.85 })
  }

  finish(points: readonly Vector3[], length: number, material: LineMaterial): void {
    const geometry = new LineGeometry().setPositions(points.flatMap(point => point.toArray()))
    const line = new Line2(geometry, material)
    line.renderOrder = 20
    this.completed.add(line, ...this.labels.splice(0))
    if (points.length > 2) {
      const total = this.makeLabel(this.completed)
      this.setText(total, '总计 ' + metres(length))
      total.position.copy(points.at(-1)!)
    }
  }

  clear(): void {
    for (const object of [...this.completed.children]) {
      object.removeFromParent()
      if (object instanceof TextSprite) object.dispose()
      if (object instanceof Line2) object.geometry.dispose()
    }
  }
}
