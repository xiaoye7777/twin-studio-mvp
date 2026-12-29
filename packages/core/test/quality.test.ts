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

describe('dashboard clarity policy', () => {
  it('keeps full scale above 5 FPS and ignores a single slow window or background pause', () => {
    const change = vi.fn()
    const adaptive = new AdaptiveQuality(change, 0.6, 'viewer')
    for (let i = 0; i < 100; i++) adaptive.sample(1 / 6, true)
    adaptive.resetSamples()
    for (let i = 0; i < 5; i++) adaptive.sample(0.2, true)
    for (let i = 0; i < 20; i++) adaptive.sample(1 / 20, true)
    adaptive.sample(1.5, true)
    adaptive.resetSamples()
    adaptive.sample(1, true)
    expect(adaptive.scale).toBe(1)
    expect(change).not.toHaveBeenCalled()
  })

  it('only rescales at sustained 5 FPS or below, never downgrades the high profile, then recovers', () => {
    const change = vi.fn()
    const adaptive = new AdaptiveQuality(change, 0.6, 'viewer')
    for (let i = 0; i < 10; i++) adaptive.sample(0.2, true)
    expect(adaptive.scale).toBeCloseTo(0.85)
    for (let i = 0; i < 8; i++) adaptive.sample(1.2, true)
    expect(adaptive.scale).toBeCloseTo(0.6)
    expect(change.mock.calls.every(([sample]) => !sample.stepDown)).toBe(true)
    for (let i = 0; i < 16 * 20; i++) adaptive.sample(1 / 16, true)
    expect(adaptive.scale).toBe(1)
    for (let i = 0; i < 12; i++) adaptive.sample(0.5, false)
    expect(adaptive.scale).toBe(1)
  })
})
