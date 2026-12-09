import { newId, type SceneDocumentV2 } from '@twin-studio/core'

export function isCabinetFile(filename?: string): boolean {
  return filename === 'ess-cabinet.glb' || filename === 'ess-cabinet-lite.glb'
}

export function applyCabinetPreset(draft: SceneDocumentV2, id: string): void {
  const rules = (draft.interactions ??= [])
  for (const [trigger, clip] of [
    ['click', 'Doors_Open'],
    ['double-click', 'Explode'],
  ] as const) {
    if (
      rules.some(
        r =>
          r.source.type === 'asset-instance' &&
          r.source.instanceId === id &&
          r.trigger === trigger &&
          r.action.type === 'play-animation' &&
          r.action.clip === clip,
      )
    )
      continue
    rules.push({
      id: newId('interaction'),
      enabled: true,
      source: { type: 'asset-instance', instanceId: id },
      trigger,
      action: { type: 'play-animation', clip, mode: 'toggle' },
    })
  }
}
