import { AnimationClip, Group, NumberKeyframeTrack } from 'three'
import { describe, expect, it } from 'vitest'
import { ModelAnimator } from '../src/runtime/scene/ModelAnimator'

describe('clips triggered by interactions', () => {
  /** door 动 x，fan 动 y；slide 和 door 动同一个属性。 */
  function cabinet() {
    const root = new Group()
    const door = new Group()
    door.name = 'door'
    const fan = new Group()
    fan.name = 'fan'
    root.add(door, fan)
    const clips = [
      new AnimationClip('fan', 1, [new NumberKeyframeTrack('fan.position[y]', [0, 1], [0, 1])]),
      new AnimationClip('door', 2, [new NumberKeyframeTrack('door.position[x]', [0, 2], [0, 10])]),
      new AnimationClip('slide', 2, [new NumberKeyframeTrack('door.position[x]', [0, 2], [0, -10])]),
    ]
    return { root, door, fan, animator: new ModelAnimator(root, clips) }
  }

  it('toggle plays forward and holds, then plays back and lets go', () => {
    const { root, door, animator } = cabinet()
    animator.configure({ clip: null, speed: 1, loop: true })
    expect(animator.play('door', 'toggle')).toBe(true)
    animator.update(1)
    expect(door.position.x).toBeCloseTo(5)
    animator.update(5)
    expect(door.position.x).toBeCloseTo(10)

    animator.play('door', 'toggle')
    animator.update(1)
    expect(door.position.x).toBeCloseTo(5)
    // Turned around halfway it goes back the way it came.
    animator.play('door', 'toggle')
    animator.update(0.5)
    expect(door.position.x).toBeCloseTo(7.5)
    animator.play('door', 'toggle')
    animator.update(5)
    expect(door.position.x).toBeCloseTo(0)
    expect(animator.active).toBe(false)
    expect(root.children).toContain(door)
  })

  it('runs next to the configured clip', () => {
    const { door, fan, animator } = cabinet()
    animator.configure(undefined)
    animator.play('door', 'toggle')
    animator.update(0.5)
    expect(fan.position.y).toBeCloseTo(0.5)
    expect(door.position.x).toBeCloseTo(2.5)
  })

  it('once restarts on every trigger and holds the end', () => {
    const { door, animator } = cabinet()
    animator.configure({ clip: null, speed: 1, loop: true })
    animator.play('door', 'once')
    animator.update(5)
    expect(door.position.x).toBeCloseTo(10)
    animator.play('door', 'once')
    animator.update(1)
    expect(door.position.x).toBeCloseTo(5)
  })

  it('loop repeats until triggered again', () => {
    const { door, animator } = cabinet()
    animator.configure({ clip: null, speed: 1, loop: true })
    animator.play('door', 'loop')
    animator.update(3)
    expect(door.position.x).toBeCloseTo(5)
    animator.play('door', 'loop')
    animator.update(1)
    expect(door.position.x).toBeCloseTo(0)
    expect(animator.active).toBe(false)
  })

  it('a clip on the same property replaces the running one', () => {
    const { door, animator } = cabinet()
    animator.configure({ clip: null, speed: 1, loop: true })
    animator.play('door', 'toggle')
    animator.update(5)
    animator.play('slide', 'toggle')
    animator.update(5)
    expect(door.position.x).toBeCloseTo(-10)
  })

  it('stop returns the parts to their pose; unknown clips do nothing', () => {
    const { door, animator } = cabinet()
    animator.configure({ clip: null, speed: 1, loop: true })
    expect(animator.play('missing', 'toggle')).toBe(false)
    expect(animator.stop()).toBe(false)
    animator.play('door', 'toggle')
    animator.update(5)
    expect(animator.stop()).toBe(true)
    animator.update(1)
    expect(door.position.x).toBeCloseTo(0)
    expect(animator.active).toBe(false)
  })

  it('clearTriggered goes back to the configured clip, even one the interaction took over', () => {
    const { door, fan, animator } = cabinet()
    animator.configure(undefined)
    animator.play('fan', 'once')
    animator.play('door', 'toggle')
    animator.update(5)
    animator.clearTriggered()
    animator.update(0)
    expect(door.position.x).toBeCloseTo(0)
    expect(animator.active).toBe(true)
    animator.update(0.5)
    expect(fan.position.y).toBeCloseTo(0.5)
  })
})
