import { BufferAttribute, BufferGeometry, Mesh, type Group, type Matrix4 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

interface Batch {
  proxy: Mesh
  sources: Mesh[]
  transforms: Matrix4[]
}

// Only merge small, static GLB surfaces with identical attribute layouts. Quantized
// positions cannot safely store world-space coordinates after baking a transform.
function layout(mesh: Mesh) {
  const g = mesh.geometry
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity || Object.keys(g.morphAttributes).length) return
  if (!g.attributes.position || g.attributes.position.count > 4096 || g.attributes.position.count === 0) return
  const keys: string[] = []
  for (const [name, attr] of Object.entries(g.attributes)) {
    if (!/^(position|normal|tangent|uv[0-3]?|color)$/.test(name) || attr.count !== g.attributes.position.count) return
    if ('isFloat16BufferAttribute' in attr || (!(attr.array instanceof Float32Array) && !attr.normalized)) return
    keys.push(name + ':' + attr.itemSize)
  }
  return [!!g.index, ...keys].join('|')
}

// Expand normalized interleaved GLB data before transforming. Writing world
// positions back into Int16 attributes would clamp the entire park to [-1,1].
function worldGeometry(mesh: Mesh) {
  const result = new BufferGeometry()
  result.setIndex(mesh.geometry.index)
  for (const [name, attr] of Object.entries(mesh.geometry.attributes)) {
    const values = new Float32Array(attr.count * attr.itemSize)
    if (attr instanceof BufferAttribute && attr.array instanceof Float32Array) values.set(attr.array)
    else
      for (let i = 0, k = 0; i < attr.count; i++)
        for (let j = 0; j < attr.itemSize; j++) values[k++] = attr.getComponent(i, j)
    result.setAttribute(name, new BufferAttribute(values, attr.itemSize))
  }
  return result.applyMatrix4(mesh.matrixWorld)
}

function build(meshes: Mesh[]): Batch | undefined {
  const first = meshes[0]!
  const parts = meshes.map(worldGeometry)
  const geometry = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  if (!geometry) return
  const proxy = new Mesh(geometry, first.material)
  proxy.castShadow = first.castShadow
  proxy.receiveShadow = first.receiveShadow
  proxy.renderOrder = first.renderOrder
  return { proxy, sources: meshes, transforms: meshes.map(m => m.matrixWorld.clone()) }
}

/** Draw-only fallback for surfaces which cannot share an instance buffer. */
export class StaticMerges {
  private batches = new Map<string, Batch>()

  rebuild(root: Group, buckets: Map<string, Mesh[]>, sources: Mesh[], enabled: boolean) {
    // Limit duplication of vertex data and work on selection/transform changes.
    let remaining = 250_000
    const groups = new Map<string, Mesh[]>()
    if (enabled)
      for (const bucket of buckets.values()) {
        if (bucket.length >= 3) continue
        const first = bucket[0]!
        const signature = layout(first)
        if (!signature || Array.isArray(first.material)) continue
        const key = [first.material.uuid, first.castShadow, first.receiveShadow, first.renderOrder, signature].join(':')
        let group = groups.get(key)
        if (!group) groups.set(key, (group = []))
        group.push(...bucket)
      }
    const next = new Map<string, Batch>()
    for (const [key, group] of groups) {
      for (let i = 0; i < group.length && remaining > 0; i += 32) {
        const chunk = group.slice(i, i + 32)
        if (chunk.length < 3) continue
        const count = chunk.reduce((n, m) => n + m.geometry.attributes.position!.count, 0)
        if (count > remaining) continue
        const id = key + ':' + i
        const cached = this.batches.get(id)
        let batch: Batch | undefined
        if (
          cached &&
          cached.sources.length === chunk.length &&
          chunk.every((m, j) => cached.sources[j] === m && cached.transforms[j]!.equals(m.matrixWorld))
        ) {
          batch = cached
          this.batches.delete(id)
        } else {
          batch = build(chunk)
          if (!batch) continue
          root.add(batch.proxy)
        }
        next.set(id, batch)
        sources.push(...chunk)
        remaining -= count
      }
    }
    this.dispose()
    this.batches = next
  }

  dispose() {
    for (const { proxy } of this.batches.values()) {
      proxy.removeFromParent()
      proxy.geometry.dispose()
    }
    this.batches.clear()
  }
}
