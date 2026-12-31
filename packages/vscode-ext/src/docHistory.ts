import { createHash } from 'node:crypto'

export type DocHistoryState = {
  openedText: string
  openedClean: boolean
  returnedToOpenByEdit: boolean
  undoDepth: number
  redoDepth: number
  lastVersion: number
}

export type DocHistoryChangeReason = 'undo' | 'redo' | 'edit'

export function createDocHistoryState(params: {
  text: string
  isDirty: boolean
  version: number
}): DocHistoryState {
  return {
    openedText: params.text,
    openedClean: !params.isDirty,
    returnedToOpenByEdit: false,
    undoDepth: params.isDirty ? 1 : 0,
    redoDepth: 0,
    lastVersion: params.version,
  }
}

export function applyDocHistoryChange(
  state: DocHistoryState,
  change: {
    version: number
    text: string
    reason: DocHistoryChangeReason
  },
): boolean {
  if (state.lastVersion === change.version) return false
  state.lastVersion = change.version
  if (change.reason === 'undo') {
    state.redoDepth++
    if (state.openedClean && !state.returnedToOpenByEdit && change.text === state.openedText) {
      state.undoDepth = 0
    } else {
      state.undoDepth = Math.max(0, state.undoDepth - 1)
    }
    return true
  }
  if (change.reason === 'redo') {
    state.undoDepth++
    state.redoDepth = Math.max(0, state.redoDepth - 1)
    return true
  }
  state.undoDepth++
  state.redoDepth = 0
  if (state.openedClean && state.undoDepth > 1 && change.text === state.openedText) {
    state.returnedToOpenByEdit = true
  }
  return true
}

export function reconcileDocHistoryNoOp(state: DocHistoryState, action: 'undo' | 'redo'): void {
  if (action === 'undo') state.undoDepth = 0
  else state.redoDepth = 0
}

export function docHistoryFlags(state: DocHistoryState): { canUndo: boolean; canRedo: boolean } {
  return {
    canUndo: state.undoDepth > 0,
    canRedo: state.redoDepth > 0,
  }
}

// 宿主可在关闭标签后保留撤销栈。只在同一窗口、同一剧情线、内容完全相同时恢复按钮状态。
export class ClosedChapterHistory {
  private readonly recent = new Map<string, { digest: string; state: DocHistoryState }>()

  remember(key: string, text: string, state: DocHistoryState) {
    this.recent.delete(key)
    if (!state.undoDepth && !state.redoDepth) return
    if (this.recent.size >= 16) this.recent.delete(this.recent.keys().next().value!)
    this.recent.set(key, { digest: createHash('sha256').update(text).digest('hex'), state })
  }

  take(key: string, text: string, version: number) {
    const item = this.recent.get(key)
    this.recent.delete(key)
    if (!item || item.digest !== createHash('sha256').update(text).digest('hex')) return
    return { ...item.state, lastVersion: version }
  }
}
