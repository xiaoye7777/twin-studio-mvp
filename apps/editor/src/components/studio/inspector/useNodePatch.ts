import type { SceneNodeV2 } from '@twin-studio/core'
import { useSession } from '@/studio/context'

export function useNodePatch(node: () => SceneNodeV2) {
  const session = useSession()
  function patch<K extends SceneNodeV2['kind']>(
    kind: K,
    recipe: (target: Extract<SceneNodeV2, { kind: K }>) => void,
    key?: string,
  ): void {
    const id = node().id
    session.edit(
      '修改属性',
      draft => {
        const target = draft.nodes.find((n): n is Extract<SceneNodeV2, { kind: K }> => n.id === id && n.kind === kind)
        if (target) recipe(target)
      },
      { coalesceKey: key && `${id}:${key}` },
    )
  }
  return { patch, commit: () => session.commit() }
}
