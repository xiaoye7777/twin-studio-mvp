import { PerspectiveCamera } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { CameraRig } from '../src/engine/CameraRig'
import { createEmptyDocument } from '../src/document/sceneOps'
import { loadSceneDocument, scenePresets } from '../src/domain/scene'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the idle orbit switch across scene reloads and lighting presets', () => {
  const scene = createEmptyDocument('p', '园区')
  expect(loadSceneDocument(scene).document.settings.autoRotate).toBeFalsy()
  scene.settings.autoRotate = true
  for (const preset of scenePresets) {
    const settings = preset.apply(scene.settings)
    expect(loadSceneDocument(JSON.parse(JSON.stringify({ ...scene, settings }))).document.settings.autoRotate).toBe(
      true,
    )
  }
})

it('waits after input, holding a drag and camera flights, and stops when switched off', async () => {
  vi.stubGlobal('DOMRect', class {})
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const canvas = Object.assign(new EventTarget(), {
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    ownerDocument: new EventTarget(),
  })
  const camera = new PerspectiveCamera()
  camera.position.set(10, 5, 10)
  const rig = new CameraRig(camera, canvas as unknown as HTMLElement)
  try {
    const rotate = vi.spyOn(rig.controls, 'rotate')
    const tick = (ms: number) => {
      now.mockReturnValue(ms)
      rig.update(0.1)
    }
    tick(11000)
    rig.setAutoRotate(true)
    tick(20999)
    expect(rotate).not.toHaveBeenCalled()
    tick(21000)
    expect(rotate).toHaveBeenCalledOnce()
    canvas.dispatchEvent(new Event('wheel'))
    tick(22000)
    rig.controls.dispatchEvent({ type: 'controlstart' })
    tick(45000)
    rig.controls.dispatchEvent({ type: 'controlend' })
    tick(54999)
    expect(rotate).toHaveBeenCalledOnce()
    const flight = rig.flyTo({ position: [6, 6, 5], target: [1, 0, 1] }, { duration: 0.2 })
    tick(59000)
    tick(60000)
    expect(await flight).toBe(true)
    tick(69999)
    expect(rotate).toHaveBeenCalledOnce()
    tick(70000)
    expect(rotate).toHaveBeenCalledTimes(2)
    rig.setAutoRotate(false)
    tick(90000)
    expect(rotate).toHaveBeenCalledTimes(2)
  } finally {
    rig.dispose()
  }
})
