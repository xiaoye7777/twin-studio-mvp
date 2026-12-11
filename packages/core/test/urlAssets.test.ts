import { afterEach, describe, expect, it, vi } from 'vitest'
import { UrlAssetRepository } from '../src/infrastructure/assets/UrlAssetRepository'

afterEach(() => vi.unstubAllGlobals())

function glbResponse(bytes: number): Response {
  const data = new Uint8Array(bytes)
  const header = new DataView(data.buffer)
  header.setUint32(0, 0x46546c67, true)
  header.setUint32(4, 2, true)
  header.setUint32(8, 4096, true)
  return new Response(data, { headers: { 'Content-Type': 'application/octet-stream' } })
}

describe('UrlAssetRepository', () => {
  it('downloads a resolved URL once per asset', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(new Blob(['glb'])))
    vi.stubGlobal('fetch', fetch)
    const resolve = vi.fn((id: string) => `/files/${id}`)
    const assets = new UrlAssetRepository(resolve)
    const [first] = await Promise.all([assets.get('a'), assets.get('a')])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/files/a', { signal: undefined })
    expect(first).toMatchObject({ id: 'a', assetType: 'model', size: 3 })
  })

  it('uses a Blob from the host without downloading', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const blob = new Blob(['hdr'])
    const assets = new UrlAssetRepository(async () => blob, { typeOf: () => 'environment' })
    expect(await assets.get('sky')).toMatchObject({ blob, assetType: 'environment' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a failed download and can retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    )
    const assets = new UrlAssetRepository(id => `/files/${id}`)
    await expect(assets.get('a')).rejects.toThrow('404')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Blob(['glb']))),
    )
    await expect(assets.get('a')).resolves.toMatchObject({ id: 'a' })
  })

  it('retries an interrupted HTTP 200 body once for concurrent consumers', async () => {
    const interrupted = new Response(
      new ReadableStream({ start: controller => controller.error(new TypeError('Failed to fetch')) }),
    )
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(interrupted)
      .mockResolvedValueOnce(glbResponse(4096))
    vi.stubGlobal('fetch', fetch)
    const url = 'https://storage.example/model.glb?signature=example'
    const assets = new UrlAssetRepository(() => url)
    const [a, b] = await Promise.all([assets.get('a'), assets.get('a')])
    expect(a).toBe(b)
    expect(a?.size).toBe(4096)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith(url, { signal: undefined, cache: 'reload' })
  })

  it('rejects truncated GLB downloads before caching and permits a later full download', async () => {
    const fetch = vi.fn(async () => glbResponse(2048))
    vi.stubGlobal('fetch', fetch)
    const assets = new UrlAssetRepository(() => '/file')
    await expect(assets.get('a')).rejects.toThrow(/4096.*2048/)
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockResolvedValueOnce(glbResponse(4096))
    await expect(assets.get('a')).resolves.toMatchObject({ size: 4096 })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('does not retry authorization errors or cancelled loads', async () => {
    const controller = new AbortController()
    const fetch = vi.fn(async () => new Response(null, { status: 403 }))
    vi.stubGlobal('fetch', fetch)
    const assets = new UrlAssetRepository(() => '/file', { signal: controller.signal })
    await expect(assets.get('a')).rejects.toThrow('403')
    controller.abort()
    await expect(assets.get('b')).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
