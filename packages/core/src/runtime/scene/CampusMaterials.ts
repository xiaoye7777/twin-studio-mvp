import {
  CanvasTexture,
  DoubleSide,
  MeshStandardMaterial,
  SRGBColorSpace,
  type Material,
  type Mesh,
  type Texture,
} from 'three'
import { defaultRendering, type SceneSettingsV2 } from '../../domain/scene'

const ground =
  /asphalt|hardscape|lawn|grass|forestfloor|sidewalk|internalpave|runtrack|track_|marking|沥青|路面|草地|铺装|标线|跑道/i
const leaf = /leaf|leaves|树叶|叶片/i
const glass = /glass|玻璃/i
const maps = ['map', 'roughnessMap', 'metalnessMap', 'normalMap'] as const

function leafCluster() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 5; i++) {
    ctx.save()
    ctx.translate(256 * (0.2 + 0.6 * random()), 256 * (0.2 + 0.6 * random()))
    const length = 256 * (0.3 + 0.16 * random())
    const width = length * (0.34 + 0.14 * random())
    ctx.rotate(random() * Math.PI * 2)
    ctx.beginPath()
    ctx.moveTo(0, -length / 2)
    ctx.quadraticCurveTo(width, 0, 0, length / 2)
    ctx.quadraticCurveTo(-width, 0, 0, -length / 2)
    const tint = Math.floor(204 + 46 * random())
    ctx.fillStyle = 'rgb(' + tint + ',' + tint + ',' + Math.floor(tint * 0.95) + ')'
    ctx.fill()
    ctx.restore()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** Shared by the instances of one scene only. The loader retains ownership of every GLB original. */
export class CampusMaterials {
  private settings = defaultRendering
  private readonly copies = new Map<Material, Material>()
  private readonly textures = new Map<Texture, Texture>()
  private readonly casts = new WeakMap<Mesh, boolean>()
  private leaves?: CanvasTexture

  configure(settings: SceneSettingsV2['rendering']) {
    const next = settings ?? defaultRendering
    const changed = (['glass', 'foliage', 'flatShadows', 'anisotropy'] as const).some(k => this.settings[k] !== next[k])
    if (changed) this.dispose()
    this.settings = next
    return changed
  }

  applyShadow(mesh: Mesh, source: Material | Material[]) {
    const flat =
      this.settings.flatShadows &&
      (Array.isArray(source) ? source.length > 0 && source.every(m => ground.test(m.name)) : ground.test(source.name))
    if (flat) {
      if (!this.casts.has(mesh)) this.casts.set(mesh, mesh.castShadow)
      mesh.castShadow = false
    } else if (this.casts.has(mesh)) {
      mesh.castShadow = this.casts.get(mesh)!
      this.casts.delete(mesh)
    }
  }

  resolve(mesh: Mesh, source: Material | Material[]) {
    if (!this.settings.glass && !this.settings.foliage && this.settings.anisotropy === 1) return source
    const uv = mesh.geometry.hasAttribute('uv')
    return Array.isArray(source) ? source.map(m => this.style(m, uv)) : this.style(source, uv)
  }

  private style(source: Material, uv: boolean) {
    if (!(source instanceof MeshStandardMaterial)) return source
    const { glass: enhanceGlass, foliage, anisotropy } = this.settings
    const isLeaf = foliage && leaf.test(source.name)
    // The same material may be used on a solid crown and a UV-mapped leaf card.
    if (isLeaf && !uv && !source.map) return source
    const existing = this.copies.get(source)
    if (existing) return existing
    const isGlass = enhanceGlass && glass.test(source.name)
    if (!isGlass && !isLeaf && !maps.some(key => source[key] && source[key].anisotropy < anisotropy)) return source
    const copy = source.clone()
    if (isGlass) {
      copy.color.setRGB(0.22, 0.28, 0.37)
      copy.metalness = 1
      copy.roughness = 0.02
    } else if (isLeaf) {
      copy.side = DoubleSide
      copy.metalness = 0
      copy.roughness = 0.8
      if (!copy.map && !copy.alphaMap && uv) {
        this.leaves ??= leafCluster()
        this.leaves.anisotropy = anisotropy
        copy.map = this.leaves
        copy.alphaTest = 0.3
      }
    }
    for (const key of maps) {
      const original = copy[key]
      if (!original || original.anisotropy >= anisotropy) continue
      let texture = this.textures.get(original)
      if (!texture) {
        texture = original.clone()
        texture.anisotropy = anisotropy
        this.textures.set(original, texture)
      }
      copy[key] = texture
    }
    this.copies.set(source, copy)
    return copy
  }

  dispose() {
    for (const copy of this.copies.values()) copy.dispose()
    this.copies.clear()
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
    this.leaves?.dispose()
    this.leaves = undefined
  }
}
