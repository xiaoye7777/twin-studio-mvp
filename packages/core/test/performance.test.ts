import { describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'
import {
  AnimationClip,
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NumberKeyframeTrack,
  Scene,
  ShaderMaterial,
} from 'three'
import { DocumentStore } from '../src/document/DocumentStore'
import { createEmptyDocument, duplicateNodes, identityTransform, nodeById, removeNodes } from '../src/document/sceneOps'
import { createEffect } from '../src/domain/effects'
import { StaticBatches } from '../src/engine/StaticBatches'
import { EffectRuntime } from '../src/runtime/effects/EffectRuntime'
import { SceneSync, type SceneHost } from '../src/runtime/scene/SceneSync'
import { ModelMaterials } from '../src/runtime/scene/modelMaterial'
import { BindingTargetResolver } from '../src/runtime/twin/BindingTargetResolver'
import { createTwinState } from '../src/runtime/twin/createTwinState'

const group = (id: string, parentId: string | null = null) => ({
  id,
  parentId,
  kind: 'group' as const,
  visible: true,
  locked: false,
  name: '设备',
  transform: identityTransform(),
})

describe('large document edits', () => {
  it('copies out-of-order descendants once, allocates names, and keeps indexes valid across history', () => {
    const doc = createEmptyDocument('p', 'park')
    doc.nodes = [group('child', 'a'), group('a'), group('b')]
    const store = new DocumentStore(doc)
    const before = store.document
    expect(nodeById(before, 'a')?.name).toBe('设备')
    let ids: string[] = []
    store.transaction('copy', draft => {
      ids = duplicateNodes(draft, ['a', 'child', 'b'], [2, 0, 0])
    })
    expect(ids).toHaveLength(2)
    expect(ids.map(id => nodeById(store.document, id)?.name)).toEqual(['设备 2', '设备 3'])
    expect(store.document.nodes.filter(n => n.parentId === ids[0])).toHaveLength(1)
    store.transaction('remove', draft => {
      removeNodes(draft, ids)
    })
    expect(store.document.nodes).toEqual(before.nodes)
    store.undo()
    expect(nodeById(store.document, ids[0]!)?.transform.position[0]).toBe(2)
    store.redo()
    expect(nodeById(store.document, ids[0]!)).toBeUndefined()
  })

  it('keeps one patch per dragged field and restores the starting and ending values', () => {
    const store = new DocumentStore({ x: 0, y: 1 })
    for (let i = 1; i <= 80; i++)
      store.transaction(
        'drag',
        d => {
          d.x = i
          d.y = 1 + i
        },
        { coalesceKey: 'drag' },
      )
    const counts: number[] = []
    store.subscribe(change => counts.push(change.patches.length))
    store.undo()
    expect(store.document).toEqual({ x: 0, y: 1 })
    store.redo()
    expect(store.document).toEqual({ x: 80, y: 81 })
    expect(counts).toEqual([2, 2])
  })

  it('publishes a single snapshot per batch without swallowing repeated alarm transitions', () => {
    const state = createTwinState()
    const seen: unknown[] = []
    const stop = watch(state.runtimeRevision, () => seen.push(state.getRuntimeValue('a', 'power')?.value), {
      flush: 'sync',
    })
    const sample = (value: number) => ({ bindingId: 'a', variableKey: 'power', value })
    state.setRuntimeValues(
      [sample(99), ...Array.from({ length: 1000 }, (_, i) => ({ ...sample(i), variableKey: 'x' + i })), sample(12)],
      'ws',
    )
    expect(seen).toEqual([99, 12])
    expect(state.getRuntimeValue('a', 'x999')).toMatchObject({ value: 999, sourceId: 'ws' })
    stop()
  })
})

describe('draw-only instancing', () => {
  it('preserves moving, hidden, mirrored and selected parts, updates matrices, and restores on failed draws', () => {
    const content = new Group()
    const model = new Group()
    model.userData = { nodeKind: 'model', sceneNodeId: 'cabinet' }
    const geometry = new BoxGeometry()
    const material = new MeshStandardMaterial()
    const parts = Array.from({ length: 8 }, () => new Mesh(geometry, material))
    model.add(...parts)
    content.add(model)
    parts[0]!.name = 'door'
    model.animations = [new AnimationClip('open', 1, [new NumberKeyframeTrack('door.position[x]', [0, 1], [0, 1])])]
    parts[1]!.visible = false
    parts[2]!.scale.x = -1
    parts[3]!.layers.enable(11)
    const batches = new StaticBatches(content)
    batches.render(() => {
      expect(parts.map(p => p.visible)).toEqual([true, false, true, true, false, false, false, false])
      expect(batches.root.children[0]).toBeInstanceOf(InstancedMesh)
      expect((batches.root.children[0] as InstancedMesh).count).toBe(4)
    })
    const proxy = batches.root.children[0] as InstancedMesh
    const dispose = vi.spyOn(proxy, 'dispose')
    const release = vi.spyOn(geometry, 'dispose')
    model.position.x = 4
    parts[4]!.material = new MeshStandardMaterial({ transparent: true })
    batches.invalidate()
    expect(() =>
      batches.render(() => {
        throw new Error('draw')
      }),
    ).toThrow('draw')
    const position = new Matrix4()
    proxy.getMatrixAt(0, position)
    expect(position.elements[12]).toBe(4)
    expect(proxy.count).toBe(3)
    expect(parts.map(p => p.visible)).toEqual([true, false, true, true, true, true, true, true])
    expect(batches.root.visible).toBe(false)
    model.visible = false
    batches.invalidate()
    batches.render(() => expect(batches.root.children).toHaveLength(0))
    batches.dispose()
    expect(dispose).toHaveBeenCalledOnce()
    expect(release).not.toHaveBeenCalled()
  })

  it('does not dispose shared material copies when only one part changes', () => {
    const base = new MeshStandardMaterial()
    const a = new Mesh(undefined, base),
      b = new Mesh(undefined, base)
    a.userData.assetNodeId = 'a'
    const materials = new ModelMaterials(new Group().add(a, b))
    const look = { metalness: 0.8 }
    materials.apply(look)
    const shared = b.material
    const release = vi.spyOn(shared, 'dispose')
    materials.apply(look, { a: { material: { color: '#ff0000' } } }, [a])
    expect(a.material).not.toBe(shared)
    expect(b.material).toBe(shared)
    expect(release).not.toHaveBeenCalled()
    const releasePart = vi.spyOn(a.material, 'dispose')
    materials.apply(look, undefined, [a])
    expect(releasePart).toHaveBeenCalledOnce()
    expect(a.material).toBe(shared)
    materials.dispose()
    expect(release).toHaveBeenCalledOnce()
  })
})

function createSync() {
  const scene = new Scene()
  const host: SceneHost = {
    addObject: object => {
      scene.add(object)
      return true
    },
    removeObject: object => {
      scene.remove(object)
    },
    loadGLTFModel: async () => new Group(),
    getScene: () => scene,
    applySettings: async () => {},
    setHelpers: () => {},
    flyTo: async () => true,
    onFrame: () => () => {},
    environmentStatus: '',
    invalidateContent: vi.fn(),
  }
  return new SceneSync(host, {
    get: async () => null,
    saveFile: async () => {
      throw new Error('unexpected')
    },
    listMetadata: async () => [],
  })
}

it('reuses flow geometry, merges transform frames and fences them at structural edits', async () => {
  const doc = createEmptyDocument('p', 'park')
  doc.nodes = [
    {
      ...group('line'),
      kind: 'path',
      path: {
        style: 'flow',
        color: '#ffffff',
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        width: 1,
        speed: 1,
        closed: false,
        opacity: 1,
      },
    },
    group('b'),
  ]
  const store = new DocumentStore(doc)
  const sync = createSync()
  await sync.mount(store.document)
  const original = sync.objectFor('line')!
  store.transaction('speed', d => {
    const n = d.nodes[0]!
    if (n.kind === 'path') n.path.speed = 4
  })
  await sync.update(store.document)
  expect(sync.objectFor('line')).toBe(original)
  expect((original.children[0] as Mesh<BoxGeometry, ShaderMaterial>).material.uniforms.speed!.value).toBe(2)
  for (const i of [0, 1, 0]) {
    store.transaction('move', d => {
      d.nodes[i]!.transform.position[0]++
    })
    void sync.updateTransforms(store.document, [i])
  }
  store.transaction('reorder', d => {
    d.nodes.reverse()
  })
  void sync.update(store.document)
  store.transaction('move', d => {
    d.nodes[0]!.transform.position[0] += 6
  })
  await sync.updateTransforms(store.document, [0])
  expect(sync.objectFor('line')?.position.x).toBe(2)
  expect(sync.objectFor('b')?.position.x).toBe(7)
  store.transaction('width', d => {
    const n = d.nodes[1]!
    if (n.kind === 'path') n.path.width = 2
  })
  await sync.update(store.document)
  expect(sync.objectFor('line')).not.toBe(original)
  sync.dispose()
})

it('retains authored color edits after a temporary highlight is removed', async () => {
  const doc = createEmptyDocument('p', 'park')
  doc.nodes = [{ ...group('box'), kind: 'primitive', primitive: { shape: 'box', color: '#ffffff' } }]
  const store = new DocumentStore(doc)
  const sync = createSync()
  await sync.mount(store.document)
  const mesh = sync.objectFor('box') as Mesh<BoxGeometry, MeshStandardMaterial>
  const runtime = new EffectRuntime(
    { overlay: new Group(), onFrame: () => () => {}, setOutlined: () => {} },
    new BindingTargetResolver(id => sync.objectFor(id)),
  )
  runtime.setEffects([createEffect('child-highlight', { type: 'primitive', nodeId: 'box' })])
  store.transaction('color', d => {
    const n = d.nodes[0]!
    if (n.kind === 'primitive') n.primitive.color = '#ff6600'
  })
  await sync.update(store.document)
  runtime.refresh()
  runtime.dispose()
  expect(sync.objectFor('box')).toBe(mesh)
  expect(mesh.material.color.getHexString()).toBe('ff6600')
  sync.dispose()
})
