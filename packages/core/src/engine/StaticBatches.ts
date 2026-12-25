import {
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PropertyBinding,
  SkinnedMesh,
  Vector3,
} from 'three'
import { StaticMerges } from './StaticMerges'

const x = new Vector3(),
  y = new Vector3(),
  z = new Vector3()

// Three's instance normal transform assumes no shear, and mirrored instances invert winding.
function supported(mesh: Mesh) {
  const m = mesh.matrixWorld
  if (m.determinant() <= 0) return false
  x.setFromMatrixColumn(m, 0).normalize()
  y.setFromMatrixColumn(m, 1).normalize()
  z.setFromMatrixColumn(m, 2).normalize()
  return Math.abs(x.dot(y)) < 1e-5 && Math.abs(x.dot(z)) < 1e-5 && Math.abs(y.dot(z)) < 1e-5
}

// A cabinet can have hundreds of fixed parts and only one moving door. Exclude the
// animated branches of *all* clips, including ones that are triggered later by a click.
const animated = new WeakMap<Object3D, Set<Object3D>>()
function movingRoots(model: Object3D) {
  const cached = animated.get(model)
  if (cached) return cached
  const roots = new Set<Object3D>()
  try {
    // Track lookup walks the hierarchy. Skip heavily animated rigs rather than doing
    // a full tree search for each track at load time.
    if (model.animations.reduce((count, clip) => count + clip.tracks.length, 0) > 128) roots.add(model)
    for (const clip of model.animations) {
      if (roots.has(model)) break
      for (const track of clip.tracks) {
        const path = PropertyBinding.parseTrackName(track.name)
        if (
          path.objectName ||
          !['position', 'quaternion', 'scale', 'morphTargetInfluences'].includes(path.propertyName)
        ) {
          roots.add(model)
          break
        }
        const target = PropertyBinding.findNode(model, path.nodeName)
        roots.add(target instanceof Object3D ? target : model)
      }
    }
  } catch {
    roots.add(model)
  }
  animated.set(model, roots)
  return roots
}

/** Draw-only proxies. Picking, editing and serialization always use the original scene graph. */
export class StaticBatches {
  readonly root = new Group()
  private readonly groups = new Map<string, InstancedMesh>()
  private readonly sources: Mesh[] = []
  private readonly merges = new StaticMerges()
  private mergeStatic = false
  private dirty = true

  setMergeStatic(enabled: boolean) {
    if (this.mergeStatic === enabled) return
    this.mergeStatic = enabled
    this.invalidate()
  }

  constructor(private readonly content: Object3D) {
    this.root.visible = false
    this.root.userData.editorInternal = true
  }

  invalidate() {
    this.dirty = true
  }

  private rebuild() {
    const buckets = new Map<string, Mesh[]>()
    this.sources.length = 0
    this.content.updateWorldMatrix(true, true)
    const visit = (node: Object3D, moving?: Set<Object3D>) => {
      if (!node.visible || node.userData.editorInternal) return
      if (node.userData.sceneNodeId) moving = node.userData.nodeKind === 'model' ? movingRoots(node) : undefined
      if (moving?.has(node)) return
      if (
        moving &&
        node instanceof Mesh &&
        !node.children.length &&
        node.layers.mask === 1 &&
        !(node instanceof SkinnedMesh) &&
        !(node instanceof InstancedMesh) &&
        !node.morphTargetInfluences &&
        node.material instanceof MeshStandardMaterial &&
        !node.material.transparent &&
        !('transmission' in node.material && node.material.transmission) &&
        !node.customDepthMaterial &&
        !node.customDistanceMaterial &&
        supported(node)
      ) {
        const key = [
          node.geometry.uuid,
          node.material.uuid,
          node.castShadow,
          node.receiveShadow,
          node.renderOrder,
        ].join(':')
        const bucket = buckets.get(key)
        if (bucket) bucket.push(node)
        else buckets.set(key, [node])
      }
      for (const child of node.children) visit(child, moving)
    }
    visit(this.content)
    for (const [key, batch] of this.groups) {
      const count = buckets.get(key)?.length ?? 0
      if (count >= 3 && count <= batch.instanceMatrix.count) continue
      batch.removeFromParent()
      batch.dispose()
      this.groups.delete(key)
    }
    for (const [key, meshes] of buckets) {
      if (meshes.length < 3) continue
      const first = meshes[0]!
      let batch = this.groups.get(key)
      if (!batch) {
        batch = new InstancedMesh(first.geometry, first.material, meshes.length)
        batch.castShadow = first.castShadow
        batch.receiveShadow = first.receiveShadow
        batch.renderOrder = first.renderOrder
        this.root.add(batch)
        this.groups.set(key, batch)
      }
      batch.count = meshes.length
      for (const [i, mesh] of meshes.entries()) {
        batch.setMatrixAt(i, mesh.matrixWorld)
        this.sources.push(mesh)
      }
      batch.instanceMatrix.needsUpdate = true
      batch.computeBoundingSphere()
    }
    this.merges.rebuild(this.root, buckets, this.sources, this.mergeStatic)
    this.dirty = false
  }

  render(draw: () => void) {
    if (this.dirty) this.rebuild()
    if (!this.sources.length) return draw()
    for (const mesh of this.sources) mesh.visible = false
    this.root.visible = true
    try {
      draw()
    } finally {
      this.root.visible = false
      for (const mesh of this.sources) mesh.visible = true
    }
  }

  dispose() {
    this.merges.dispose()
    this.root.removeFromParent()
    for (const batch of this.groups.values()) batch.dispose()
    this.root.clear()
    this.groups.clear()
    this.sources.length = 0
  }
}
