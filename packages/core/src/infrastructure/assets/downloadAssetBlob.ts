/** GLB 头记录的是解压后的文件长度。即使响应正常结束，也可能只收到了文件前半段。 */
async function incompleteFile(blob: Blob): Promise<string | null> {
  if (!blob.size) return '下载结果为空'
  const header = new DataView(await blob.slice(0, 12).arrayBuffer())
  // 此下载入口也用于 HDR 和文本 glTF，只有 GLB 才能用文件头校验长度。
  if (header.byteLength < 4 || header.getUint32(0, true) !== 0x46546c67) return null
  if (header.byteLength < 12) return 'GLB 文件头不完整'
  const expected = header.getUint32(8, true)
  return expected === blob.size ? null : `GLB 文件长度不符（应为 ${expected} 字节，收到 ${blob.size} 字节）`
}

/** 只重试一次网络中断或不完整的文件，避免将残缺的内容写入资源缓存。 */
export async function downloadAssetBlob(url: string, signal?: AbortSignal, assetId?: string): Promise<Blob> {
  const label = assetId ? `资源 ${assetId} ` : ''
  for (const retry of [false, true]) {
    signal?.throwIfAborted()
    let response: Response | undefined
    let blob: Blob
    try {
      response = await fetch(url, retry ? { signal, cache: 'reload' } : { signal })
      if (!response.ok) throw new Error(`${label}下载失败（HTTP ${response.status}）`)
      blob = await response.blob()
    } catch (error) {
      if (signal?.aborted || !(error instanceof TypeError)) throw error
      if (!retry) continue
      const reason = response ? `读取文件中断（HTTP ${response.status}）` : '下载请求失败，请检查网络和跨域设置'
      throw new Error(`${label}${reason}，已重试一次`, { cause: error })
    }
    const problem = await incompleteFile(blob)
    signal?.throwIfAborted()
    if (!problem) return blob
    if (retry) throw new Error(`${label}${problem}，已重试一次`)
  }
  throw new Error('下载失败')
}
