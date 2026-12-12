import { describe, expect, it, vi } from 'vitest'
import { AdaptiveQuality, guessQualityLevel } from '../src/engine/quality'

describe('adaptive render quality', () => {
  it('starts conservatively on software renderers and large screens', () => {
    expect(guessQualityLevel('SwiftShader', 8, 1920 * 1080)).toBe('low')
    expect(guessQualityLevel('Apple M2', 8, 3840 * 2160)).toBe('medium')
    expect(guessQualityLevel('Apple M2', 8, 1920 * 1080)).toBe('high')
  })

  it('reduces resolution before requesting a lower tier, then recovers resolution at sustained high FPS', () => {
    const change = vi.fn()
    const adaptive = new AdaptiveQuality(change)
    for (let i = 0; i < 32 * 2; i++) adaptive.sample(1 / 32, true)
    expect(adaptive.scale).toBeCloseTo(0.85)
    expect(change).toHaveBeenLastCalledWith({ scale: adaptive.scale, stepDown: false })
    for (let i = 0; i < 32 * 6; i++) adaptive.sample(1 / 32, true)
    expect(change).toHaveBeenLastCalledWith({ scale: 0.6, stepDown: true })
    for (let i = 0; i < 64 * 4; i++) adaptive.sample(1 / 64, true)
    expect(adaptive.scale).toBeCloseTo(0.7)
  })

  it('still measures slow frames at fixed quality without changing resolution', () => {
    const change = vi.fn()
    const adaptive = new AdaptiveQuality(change)
    for (let i = 0; i < 16; i++) adaptive.sample(1 / 8, false)
    expect(adaptive.fps).toBe(8)
    expect(adaptive.scale).toBe(1)
    expect(change).not.toHaveBeenCalled()
  })
})
