import {
  BufferGeometry,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Texture,
} from 'three'
import { expect, it, vi } from 'vitest'
import { createDefaultSceneSettingsV2, scenePresets, SceneSettingsSchemaV2 } from '../src/domain/scene'
import { StaticBatches } from '../src/engine/StaticBatches'
import { CampusMaterials } from '../src/runtime/scene/CampusMaterials'
import { ModelMaterials } from '../src/runtime/scene/modelMaterial'

const original = createDefaultSceneSettingsV2()
const campus = scenePresets.find(p => p.id === 'campus')!.apply(original)

it('round trips the campus rendering settings and keeps existing scenes opt-in', () => {
  expect(SceneSettingsSchemaV2.parse(original).rendering).toBeUndefined()
  expect(SceneSettingsSchemaV2.parse(JSON.parse(JSON.stringify(campus)))).toEqual(campus)
  expect(campus.rendering?.tone).toBe('aces')
  expect(scenePresets.find(p => p.id === 'default')!.apply(campus)).toEqual(original)
  const night = scenePresets.find(p => p.id === 'night')!
  expect(night.apply(campus).rendering).toBeUndefined()
  expect(night.apply(campus).sky.environmentIntensity).toBe(original.sky.environmentIntensity)
})

it('shares styled materials, preserves part overrides and releases only owned copies when toggled off', () => {
  const manager = new CampusMaterials()
  const glass = new MeshStandardMaterial({ map: new Texture(), roughness: 0.7 })
  glass.name = 'Window_Glass.001'
  const ground = new MeshStandardMaterial()
  ground.name = 'asphalt.002'
  const a = new Mesh(undefined, glass),
    b = new Mesh(undefined, glass),
    c = new Mesh(undefined, glass)
  a.userData.assetNodeId = 'a'
  const paving = new Mesh(undefined, ground)
  paving.castShadow = paving.receiveShadow = true
  const mixed = new Mesh(undefined, [ground, glass])
  mixed.castShadow = true
  const parts = new ModelMaterials(new Group().add(a, b, c, paving, mixed), manager)
  expect(manager.configure(campus.rendering)).toBe(true)
  const overrides = { a: { material: { roughness: 0.4, color: '#cc4488' } } }
  parts.apply({}, overrides)
  expect(a.material.color.getHexString()).toBe('cc4488')
  expect(a.material.roughness).toBe(0.4)
  expect(b.material).toBe(c.material)
  expect(b.material.roughness).toBe(0.02)
  expect(b.material.map?.anisotropy).toBe(8)
  expect(glass.map!.anisotropy).toBe(1)
  expect(paving.castShadow).toBe(false)
  expect(paving.receiveShadow).toBe(true)
  expect(mixed.castShadow).toBe(true)
  const release = vi.spyOn(b.material.map!, 'dispose')
  const keep = vi.spyOn(glass.map!, 'dispose')
  expect(manager.configure({ ...campus.rendering!, tone: 'neutral' })).toBe(false)
  expect(manager.configure(undefined)).toBe(true)
  parts.apply({}, overrides)
  expect(b.material).toBe(glass)
  expect(a.material.color.getHexString()).toBe('cc4488')
  expect(paving.castShadow).toBe(true)
  expect(release).toHaveBeenCalledOnce()
  expect(keep).not.toHaveBeenCalled()
  parts.dispose()
  manager.dispose()
})

it('decodes interleaved quantized positions without touching the original meshes and excludes selected parts', () => {
  const model = new Group()
  model.userData = { sceneNodeId: 'park', nodeKind: 'model' }
  const shared = new MeshStandardMaterial()
  const parts = Array.from({ length: 4 }, (_, i) => {
    const g = new BufferGeometry()
    const data = new InterleavedBuffer(new Int16Array([0, 0, 0, 1, 32767, 0, 0, 1, 0, 32767, 0, 1]), 4)
    g.setAttribute('position', new InterleavedBufferAttribute(data, 3, 0, true))
    const mesh = new Mesh(g, shared)
    mesh.position.x = 100 + i * 2
    return mesh
  })
  model.add(...parts)
  const batches = new StaticBatches(model)
  batches.render(() => expect(batches.root.children).toHaveLength(0))
  batches.setMergeStatic(true)
  batches.render(() => expect(parts.every(p => !p.visible)).toBe(true))
  const proxy = batches.root.children[0] as Mesh
  expect(proxy.geometry.attributes.position!.getX(1)).toBe(101)
  expect(parts[0]!.geometry.attributes.position!.getX(1)).toBe(1)
  const release = vi.spyOn(proxy.geometry, 'dispose')
  batches.invalidate()
  batches.render(() => expect(batches.root.children[0]).toBe(proxy))
  parts[1]!.layers.enable(11)
  parts[0]!.position.x = 999
  batches.invalidate()
  expect(() =>
    batches.render(() => {
      expect(parts.map(p => p.visible)).toEqual([false, true, false, false])
      expect((batches.root.children[0] as Mesh).geometry.attributes.position!.getX(0)).toBe(999)
      throw new Error('draw')
    }),
  ).toThrow('draw')
  expect(release).toHaveBeenCalledOnce()
  expect(parts.every(p => p.visible && p.parent === model)).toBe(true)
  batches.setMergeStatic(false)
  batches.render(() => expect(batches.root.children).toHaveLength(0))
  batches.dispose()
})
