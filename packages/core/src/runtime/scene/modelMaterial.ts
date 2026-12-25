import { Color, Mesh, type Object3D, type Material, type MeshStandardMaterial, type Texture } from 'three'
import type { CampusMaterials } from './CampusMaterials'
import type { ModelMaterial } from '../../domain/scene'

type Look = Partial<
  Pick<MeshStandardMaterial, 'color' | 'emissive' | 'emissiveIntensity' | 'metalness' | 'roughness'>
> & {
  map?: Texture | null
}

/**
 * Sets `target` (a copy of `source`) to `source` with a part's material override on top. Works with any
 * material type: properties a material does not have are skipped.
 */
function applyModelMaterial(target: Material, source: Material, look: ModelMaterial): void {
  const to = target as Material & Look
  const from = source as Material & Look
  if (to.color instanceof Color && from.color instanceof Color) {
    to.color.copy(from.color)
    if (look.color) to.color.set(look.color)
  }
  if ('map' in to) {
    const map = look.texture === false ? null : (from.map ?? null)
    if (to.map !== map) {
      to.map = map
      target.needsUpdate = true
    }
  }
  const fading = look.opacity !== undefined && look.opacity < 1
  const transparent = source.transparent || fading
  if (target.transparent !== transparent) {
    target.transparent = transparent
    target.needsUpdate = true
  }
  target.opacity = source.opacity * (look.opacity ?? 1)
  // See-through shells must not hide what is inside them.
  target.depthWrite = fading ? false : source.depthWrite
  if (typeof to.metalness === 'number') to.metalness = look.metalness ?? from.metalness ?? to.metalness
  if (typeof to.roughness === 'number') to.roughness = look.roughness ?? from.roughness ?? to.roughness
  if (to.emissive instanceof Color && from.emissive instanceof Color) {
    to.emissive.copy(from.emissive)
    to.emissiveIntensity = from.emissiveIntensity ?? 1
    if (look.emissive) {
      to.emissive.set(look.emissive)
      to.emissiveIntensity = look.emissiveIntensity ?? 1
    }
  }
}

/** One GLB instance. Original materials and textures belong to the shared model loader. */
export class ModelMaterials {
  private readonly originals = new Map<Mesh, Material | Material[]>()
  private readonly copies = new Map<string, Material>()
  private readonly slots = new WeakMap<Mesh, string[]>()
  private readonly uses = new Map<string, number>()

  // Imported originals are shared and never edited. Only inspect a subtree on its first selection.
  private baseMaterials = new WeakMap<Object3D, { first?: Material & Look; textured: boolean }>()

  constructor(
    private readonly root: Object3D,
    private readonly campus?: CampusMaterials,
  ) {
    root.traverse(node => {
      if (node instanceof Mesh) this.originals.set(node, node.material)
    })
  }

  baseLook(part = this.root) {
    let base = this.baseMaterials.get(part)
    if (!base) {
      const result: { first?: Material & Look; textured: boolean } = { textured: false }
      part.traverse(object => {
        if (!(object instanceof Mesh) || (result.first && result.textured)) return
        const raw = this.originals.get(object)
        if (!raw) return
        const source = this.campus?.resolve(object, raw) ?? raw
        const first = Array.isArray(source) ? source[0] : source
        if (first) result.first ??= first
        result.textured ||= Array.isArray(source)
          ? source.some(material => !!(material as Look).map)
          : !!(source as Look).map
      })
      this.baseMaterials.set(part, result)
      base = result
    }
    const first = base.first
    return {
      color: '#' + (first?.color?.getHexString() ?? 'ffffff'),
      texture: base.textured,
      metalness: first?.metalness ?? 0,
      roughness: first?.roughness ?? 1,
      emissive: '#' + (first?.emissive?.getHexString() ?? '000000'),
    }
  }

  apply(
    look?: ModelMaterial,
    overrides?: Record<string, { material?: ModelMaterial }>,
    roots?: readonly Object3D[],
  ): void {
    if (!roots) this.baseMaterials = new WeakMap()
    const updated = new Set<string>()
    const changed = new Set<Mesh>()
    if (roots)
      for (const root of roots)
        root.traverse(object => {
          if (object instanceof Mesh && this.originals.has(object)) changed.add(object)
        })
    const unused = new Set<string>()
    for (const mesh of roots ? changed : this.originals.keys()) {
      const raw = this.originals.get(mesh)!
      this.campus?.applyShadow(mesh, raw)
      const original = this.campus?.resolve(mesh, raw) ?? raw
      for (const key of this.slots.get(mesh) ?? []) {
        const remaining = this.uses.get(key)! - 1
        this.uses.set(key, remaining)
        if (!remaining) unused.add(key)
      }
      this.slots.delete(mesh)
      let effective = look
      const keys: string[] = []
      if (overrides) {
        const layers: ModelMaterial[] = []
        for (let node: Object3D | null = mesh; node && !node.userData.sceneNodeId; node = node.parent) {
          const id = node.userData.assetNodeId
          const layer = overrides[id]?.material
          if (layer) {
            keys.push(id)
            layers.unshift(layer)
          }
        }
        if (layers.length) effective = Object.assign({}, look, ...layers)
      }
      if (!effective || !Object.keys(effective).length) {
        mesh.material = original
        continue
      }
      const slots: string[] = []
      this.slots.set(mesh, slots)
      const copyOf = (source: Material) => {
        const key = JSON.stringify([source.uuid, ...keys])
        slots.push(key)
        this.uses.set(key, (this.uses.get(key) ?? 0) + 1)
        let copy = this.copies.get(key)
        if (!copy) {
          copy = source.clone()
          this.copies.set(key, copy)
        }
        if (!updated.has(key)) {
          applyModelMaterial(copy, source, effective!)
          updated.add(key)
        }
        return copy
      }
      mesh.material = Array.isArray(original) ? original.map(copyOf) : copyOf(original)
    }
    for (const key of unused)
      if (!this.uses.get(key)) {
        this.copies.get(key)?.dispose()
        this.uses.delete(key)
        this.copies.delete(key)
      }
  }

  dispose(): void {
    for (const material of this.copies.values()) material.dispose()
    this.copies.clear()
    this.uses.clear()
  }
}
