import { Group, Mesh } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { SceneInteraction } from '../src/domain/interactions'
import type { TwinEngine } from '../src/engine/TwinEngine'
import { InteractionRuntime } from '../src/runtime/interactions/InteractionRuntime'
import { setEditorMetadata } from '../src/runtime/scene/objectMetadata'
import { BindingTargetResolver } from '../src/runtime/twin/BindingTargetResolver'
import { createTwinState } from '../src/runtime/twin/createTwinState'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('routes nested part clicks, double clicks and hover separately from the model and sibling parts', () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16))
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
  }) as HTMLCanvasElement
  const root = new Group()
  root.userData.sceneNodeId = 'cabinet'
  root.userData.nodeKind = 'model'
  setEditorMetadata(root, { kind: 'assetInstance', instanceId: 'cabinet', assetRoot: true, assetId: 'model' })
  const door = new Group()
  door.userData.assetNodeId = 'door'
  const surface = new Mesh()
  surface.userData.assetNodeId = 'surface'
  door.add(surface)
  const body = new Mesh()
  body.userData.assetNodeId = 'body'
  root.add(door, body)
  let hit = surface
  const engine = { raycastObjects: () => [{ object: hit }], setOutlined: vi.fn() } as unknown as TwinEngine
  const part = { type: 'asset-node', instanceId: 'cabinet', assetNodeId: 'door' } as const
  const model = { type: 'asset-instance', instanceId: 'cabinet' } as const
  const rule = (trigger: SceneInteraction['trigger'], source: SceneInteraction['source']): SceneInteraction => ({
    id: trigger + source.type,
    source,
    trigger,
    enabled: true,
    action: { type: 'emit-event', eventName: trigger },
  })
  const events: string[] = []
  const runtime = new InteractionRuntime(
    canvas,
    engine,
    () => [root],
    reactive(createTwinState()),
    [
      rule('click', model),
      rule('click', part),
      rule('double-click', part),
      rule('hover-enter', part),
      rule('hover-leave', part),
    ],
    {
      resolver: new BindingTargetResolver(() => root),
      emit: event => events.push(event.trigger + '/' + event.sourceTarget.type),
      select: vi.fn(),
      clear: vi.fn(),
      focus: vi.fn(),
      flyToBookmark: vi.fn(),
      playAnimation: vi.fn(),
      stopAnimation: vi.fn(),
      deviceId: () => null,
    },
    vi.fn(),
    vi.fn(),
  )
  const dispatch = (target: EventTarget, type: string) =>
    target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, button: 0, clientX: 50, clientY: 50 }))
  const click = () => {
    dispatch(canvas, 'pointerdown')
    dispatch(window, 'pointerup')
  }
  try {
    click()
    vi.advanceTimersByTime(300)
    click()
    click()
    dispatch(canvas, 'pointermove')
    vi.advanceTimersByTime(20)
    hit = body
    dispatch(canvas, 'pointermove')
    vi.advanceTimersByTime(20)
    click()
    expect(events).toEqual([
      'click/asset-node',
      'double-click/asset-node',
      'hover-enter/asset-node',
      'hover-leave/asset-node',
      'click/asset-instance',
    ])
  } finally {
    runtime.dispose()
  }
})
