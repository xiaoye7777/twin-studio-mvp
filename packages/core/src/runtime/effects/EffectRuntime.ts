/*
 * 特效运行时：把特效实例（发光、描边、数据标牌、告警标牌、扫描…）画到目标对象上。
 * 特效配置是纯数据；three.js 资源都归这里管理和释放。具体每种特效长什么样在 effectVisuals.ts。
 */
import { Box3, Color, Group, Mesh, Vector3 } from 'three'
import type { Material, Object3D } from 'three'
import { cloneEffects, isEffectInstance, type EffectInstance } from '../../domain/effects'
import type { OutlineChannel } from '../../engine/RenderPipeline'
import type { BindingTargetResolver } from '../twin/BindingTargetResolver'
import { createEffectVisual, type EffectVisual, sceneTime } from './effectVisuals'

/** What effects need from the engine. */
export interface EffectHost {
  readonly overlay: Object3D
  readonly spatialRevision?: number
  invalidateContent?(): void
  setOutlined(channel: OutlineChannel, objects: readonly Object3D[]): void
  onFrame(listener: (delta: number, elapsed: number) => void): () => void
}

interface Visual {
  instance: EffectInstance
  signature: string
  target: Object3D
  visual: EffectVisual
}
interface IsolatedMaterial {
  mesh: Mesh
  original: Material | Material[]
  clones: Material[]
  signature: string
}

/** Whether the mesh still wears the highlight copies (nothing replaced its material since). */
const wears = (record: IsolatedMaterial): boolean =>
  record.mesh.material === (Array.isArray(record.original) ? record.clones : record.clones[0])

// An in-place edit must update the authored material, not the temporary highlight clone.
// The next reconcile sees the restored material and re-derives the highlight from it.
const highlightsByMesh = new WeakMap<Mesh, IsolatedMaterial>()
export function restoreAuthoredMaterials(object: Object3D): void {
  object.traverse(mesh => {
    if (!(mesh instanceof Mesh)) return
    const record = highlightsByMesh.get(mesh)
    if (record && wears(record)) mesh.material = record.original
  })
}

let activeLoops = 0
export function getEffectDiagnostics(): { activeLoops: number } {
  return { activeLoops }
}

/** Shared atomic effects. Configuration is pure data; Three resources belong here. */
export class EffectRuntime {
  readonly root = new Group()
  private instances: EffectInstance[] = []
  private transient = new Map<string, EffectInstance[]>()
  private visuals: Visual[] = []
  private materials: IsolatedMaterial[] = []
  private outlined: Object3D[] = []
  private stopFrame: (() => void) | null = null
  private disposed = false
  readonly unresolved = new Set<string>()
  private readonly bounds = new WeakMap<Object3D, { box: Box3; revision: number; frame: number; animated: boolean }>()
  private readonly minimum = new Vector3(0.01, 0.01, 0.01)
  private frame = 0
  private readonly size = new Vector3()
  private readonly center = new Vector3()
  constructor(
    private readonly host: EffectHost,
    private readonly resolver: BindingTargetResolver,
  ) {
    this.root.name = 'Runtime Effects'
    this.root.userData.editorInternal = true
    this.root.userData.runtimeEffect = true
    host.overlay.add(this.root)
  }

  setEffects(effects: readonly EffectInstance[]): void {
    if (this.disposed) return
    if (!effects.every(isEffectInstance)) throw new Error('Invalid effect configuration')
    this.instances = cloneEffects(effects)
    this.reconcile()
  }
  setTransientEffects(owner: string, effects: readonly EffectInstance[]): void {
    if (this.disposed || !owner) return
    if (!effects.every(isEffectInstance)) throw new Error('Invalid transient effect configuration')
    if (effects.length) this.transient.set(owner, cloneEffects(effects))
    else this.transient.delete(owner)
    this.reconcile()
  }
  clearTransientEffects(owner: string): void {
    if (this.disposed || !this.transient.delete(owner)) return
    this.reconcile()
  }
  /** Re-resolves targets (call after the scene's objects changed). */
  refresh(): void {
    if (!this.disposed) this.reconcile()
  }

  private reconcile(): void {
    const rendered = [...this.instances, ...[...this.transient.values()].flat()]
    this.unresolved.clear()
    const oldVisuals = new Map(this.visuals.map(visual => [visual.instance.id, visual]))
    const visuals: Visual[] = []
    const outlined: Object3D[] = []
    const highlights: Array<{ target: Object3D; instance: EffectInstance }> = []
    for (const instance of rendered) {
      const target = this.resolver.resolve(instance.target)
      if (!target) {
        this.unresolved.add(instance.id)
        continue
      }
      if (instance.kind === 'outline') outlined.push(target)
      else if (instance.kind === 'child-highlight') highlights.push({ target, instance })
      else {
        const signature = JSON.stringify(instance)
        const previous = oldVisuals.get(instance.id)
        if (previous && previous.target === target && previous.signature === signature) {
          visuals.push(previous)
          oldVisuals.delete(instance.id)
          continue
        }
        const visual = createEffectVisual(instance)
        if (!visual) continue
        this.root.add(visual.object)
        visuals.push({ instance, signature, target, visual })
      }
    }
    oldVisuals.forEach(({ visual }) => {
      visual.object.removeFromParent()
      visual.dispose()
    })
    this.visuals = visuals
    this.outlined = outlined
    this.host.setOutlined('effect', outlined)
    this.applyHighlights(highlights)
    this.update()
    if (this.visuals.length && !this.stopFrame) {
      activeLoops += 1
      this.stopFrame = this.host.onFrame(() => this.update())
    }
    if (!this.visuals.length && this.stopFrame) {
      this.stopFrame()
      this.stopFrame = null
      activeLoops--
    }
  }

  getSnapshot(): EffectInstance[] {
    return cloneEffects(this.instances)
  }
  getDiagnostics(): {
    effects: number
    transientOwners: number
    helpers: number
    isolatedMeshes: number
    outlined: number
    unresolved: string[]
  } {
    return {
      effects: this.instances.length,
      transientOwners: this.transient.size,
      helpers: this.visuals.length,
      isolatedMeshes: this.materials.length,
      outlined: this.outlined.length,
      unresolved: [...this.unresolved],
    }
  }

  private applyHighlights(effects: Array<{ target: Object3D; instance: EffectInstance }>): void {
    const depth = (node: Object3D): number => {
      let value = 0
      for (let p = node.parent; p; p = p.parent) value++
      return value
    }
    // More-specific child wins; a deterministic single clone per mesh avoids stacked restoration bugs.
    effects.sort((a, b) => depth(a.target) - depth(b.target))
    const byMesh = new Map<Mesh, EffectInstance>()
    for (const effect of effects)
      effect.target.traverse(node => {
        if (node instanceof Mesh && !node.userData.editorInternal) byMesh.set(node, effect.instance)
      })
    const signature = (effect: EffectInstance) => JSON.stringify([effect.parameters.color, effect.parameters.opacity])
    let changed = false
    this.materials = this.materials.filter(record => {
      // The scene may have given the mesh a new material since (a part's material override); then the
      // highlight is re-derived from that one instead of restoring the old original.
      const worn = wears(record)
      const desired = byMesh.get(record.mesh)
      if (worn && desired && signature(desired) === record.signature) {
        byMesh.delete(record.mesh)
        return true
      }
      changed = true
      if (worn) record.mesh.material = record.original
      highlightsByMesh.delete(record.mesh)
      record.clones.forEach(material => material.dispose())
      return false
    })
    for (const [mesh, effect] of byMesh) {
      const original = mesh.material
      const clones = (Array.isArray(original) ? original : [original]).map(material => {
        const clone = material.clone()
        if ('emissive' in clone && clone.emissive instanceof Color) {
          clone.emissive.set(effect.parameters.color)
          if ('emissiveIntensity' in clone) clone.emissiveIntensity = effect.parameters.opacity * 2
        } else if ('color' in clone && clone.color instanceof Color)
          clone.color.lerp(new Color(effect.parameters.color), effect.parameters.opacity)
        return clone
      })
      mesh.material = Array.isArray(original) ? clones : clones[0]!
      const record = { mesh, original, clones, signature: signature(effect) }
      this.materials.push(record)
      highlightsByMesh.set(mesh, record)
      changed = true
    }
    if (changed) this.host.invalidateContent?.()
  }

  private update(): void {
    const time = sceneTime()
    const frame = ++this.frame
    const revision = this.host.spatialRevision ?? frame
    for (const entry of this.visuals) {
      const { target, visual } = entry
      let visible = true
      for (let node: Object3D | null = target; node; node = node.parent) if (!node.visible) visible = false
      if (!visible) {
        visual.object.visible = false
        continue
      }
      let cached = this.bounds.get(target)
      if (!cached || cached.revision !== revision) {
        let animated = false
        target.traverse(node => {
          if (node.animations.length) animated = true
        })
        for (let p = target.parent; p; p = p.parent) if (p.animations.length) animated = true
        cached = { box: cached?.box ?? new Box3(), revision, animated, frame: -1 }
        this.bounds.set(target, cached)
      }
      if (cached.frame < 0 || (cached.animated && cached.frame !== frame)) {
        target.updateWorldMatrix(true, false)
        cached.box.setFromObject(target, true)
        cached.frame = frame
      }
      const bounds = cached.box
      visual.object.visible = !bounds.isEmpty()
      if (!visual.object.visible) continue
      bounds.getSize(this.size).max(this.minimum)
      bounds.getCenter(this.center)
      visual.update({ bounds, size: this.size, center: this.center, time })
    }
  }

  private clear(): void {
    if (this.stopFrame) {
      this.stopFrame()
      this.stopFrame = null
      activeLoops -= 1
    }
    this.visuals.forEach(({ visual }) => {
      visual.object.removeFromParent()
      visual.dispose()
    })
    this.visuals = []
    if (this.materials.length) this.host.invalidateContent?.()
    for (const record of this.materials) {
      if (wears(record)) record.mesh.material = record.original
      highlightsByMesh.delete(record.mesh)
      record.clones.forEach(material => material.dispose())
    }
    this.materials = []
    this.host.setOutlined('effect', [])
    this.outlined = []
    this.unresolved.clear()
  }
  dispose(): void {
    if (this.disposed) return
    this.clear()
    this.instances = []
    this.transient.clear()
    this.root.removeFromParent()
    this.disposed = true
  }
}
