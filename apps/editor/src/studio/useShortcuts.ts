import { onBeforeUnmount, onMounted, type ShallowRef } from 'vue'
import type { ShellState } from './shell'
import type { EditorSession } from './EditorSession'

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** 编辑器的快捷键。 */
export function useStudioShortcuts(
  session: ShallowRef<EditorSession | null>,
  onSave: () => void,
  shell: ShellState,
): void {
  const onKeyDown = (event: KeyboardEvent) => {
    const s = session.value
    if (!s?.ui.ready || typing(event.target)) return
    if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    const run = (action: () => void) => {
      event.preventDefault()
      action()
    }
    if (s.ui.mode === 'preview') {
      if (key === 'escape' || key === 'p') run(() => s.exitPreview())
      return
    }
    if (shell.dialog) return
    if (key === 'escape' && s.pointer.cancelMarquee()) return event.preventDefault()
    if (key === 'escape' && s.ui.tool === 'marquee' && !s.ui.placing) return run(() => s.setTool('select'))
    if (key === '?' && !mod)
      return run(() => {
        shell.dialog = 'shortcuts'
      })
    if (s.drawingActive) {
      if (key === 'escape') return run(() => s.setTool('select'))
      if (key === 'enter') return run(() => s.drawing.finish())
      if (key === 'backspace' || key === 'delete' || (mod && key === 'z')) return run(() => s.drawing.undoPoint())
    }
    if (s.ui.placing && key === 'escape') return run(() => s.panels.stopPlacing())
    if (mod && key === 's') return run(onSave)
    if (mod && key === 'z') return run(() => (event.shiftKey ? s.redo() : s.undo()))
    if (mod && key === 'y') return run(() => s.redo())
    if (s.ui.selectedPart) {
      if (key === 'h')
        return run(() => {
          const node = s.selectedNodes[0]
          if (node?.kind === 'model') s.setPartVisible(node.model.overrides?.[s.ui.selectedPart]?.visible === false)
        })
      // Node-only operations would otherwise affect the entire cabinet.
      if (['delete', 'backspace', 'end'].includes(key) || (mod && ['c', 'd', 'g'].includes(key))) return
    }
    if (mod && key === 'd') return run(() => s.nodes.duplicateSelection())
    if (mod && key === 'c') return run(() => s.nodes.copySelection())
    if (mod && key === 'v') return run(() => s.nodes.paste())
    if (mod && key === 'a') return run(() => s.selectAll())
    if (mod && key === 'g') return run(() => (event.shiftKey ? s.nodes.ungroupSelection() : s.nodes.groupSelection()))
    if (mod) return
    if (!s.ui.selectedPart && !s.drawingActive && !s.ui.placing && s.selection.value.length && !s.gizmo.dragging) {
      const direction = {
        arrowup: 'up',
        arrowdown: 'down',
        arrowleft: 'left',
        arrowright: 'right',
        pageup: 'raise',
        pagedown: 'lower',
      } as const
      if (Object.hasOwn(direction, key))
        return run(() => s.nodes.nudge(direction[key as keyof typeof direction], event.shiftKey))
    }
    switch (key) {
      case 'f':
        return run(() => void s.focusSelection())
      case 'q':
        return run(() => s.setTool('select'))
      case 'w':
        return run(() => s.setTool('translate'))
      case 'e':
        return run(() => s.setTool('rotate'))
      case 'r':
        return run(() => s.setTool('scale'))
      case 'h':
        return run(() => s.nodes.toggleVisibilityOfSelection())
      case 'delete':
      case 'backspace':
        return run(() => s.nodes.deleteSelection())
      case 'escape':
        return run(() => s.clearSelection())
      case 'end':
        return run(() => s.nodes.dropToGround())
      case 'p':
        return run(() => s.enterPreview())
      case '7':
        return run(() => void s.viewFrom('top'))
      case '1':
        return run(() => void s.viewFrom('front'))
      case '3':
        return run(() => void s.viewFrom('right'))
      case '0':
        return run(() => void s.viewFrom('perspective'))
    }
  }
  const onKeyUp = (event: KeyboardEvent) => {
    if (/^(Arrow|Page)/.test(event.key)) session.value?.commit()
  }
  onMounted(() => {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
  })
}
