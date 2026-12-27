/**
 * Instance-owned execution state shared by the TypeScript reactive kernel.
 *
 * Runtime context is stack-shaped: nested effects, untracked handlers, scopes,
 * and scheduler jobs must always restore their caller, including when user code
 * throws. Queues and ownership records live in their respective instance
 * modules; this object only coordinates context that crosses those modules.
 */

export type ReactiveSchedulingMode = 'sync' | 'microtask' | 'frame'

export interface ScopeStackFrame {
  readonly scopeId: number
}

const removeLastEntry = (stack: number[], id: number): void => {
  const stackIndex = stack.lastIndexOf(id)
  if (stackIndex >= 0) stack.splice(stackIndex, 1)
}

export interface ReactiveRuntimeStateStorage {
  schedulingMode: ReactiveSchedulingMode
  batchDepth: number
  nextEffectId: number
  nextSignalId: number
  nextScopeId: number
  currentEffectId: number | undefined
  deepWatchEffectId?: number
  activeEffectIds: number[]
  activeJobIds: number[]
  errorCaptureEffectIds: number[]
  renderDebugOwnerStack: unknown[]
  scopeStack: ScopeStackFrame[]
}
export function createReactiveRuntimeStateStorage(): ReactiveRuntimeStateStorage {
  return {
    schedulingMode: 'frame',
    batchDepth: 0,
    nextEffectId: 1,
    nextSignalId: 1,
    nextScopeId: 1,
    currentEffectId: undefined,
    activeEffectIds: [],
    activeJobIds: [],
    errorCaptureEffectIds: [],
    renderDebugOwnerStack: [],
    scopeStack: [],
  }
}
export function stateSchedulingMode(storage: ReactiveRuntimeStateStorage): ReactiveSchedulingMode {
  return storage.schedulingMode
}
export function stateSetSchedulingMode(
  storage: ReactiveRuntimeStateStorage,
  mode: ReactiveSchedulingMode,
) {
  storage.schedulingMode = mode
}
export function stateBatchDepth(storage: ReactiveRuntimeStateStorage): number {
  return storage.batchDepth
}
export function stateCurrentEffectId(storage: ReactiveRuntimeStateStorage): number | undefined {
  return storage.currentEffectId
}
export function stateCurrentScopeId(storage: ReactiveRuntimeStateStorage): number | undefined {
  return storage.scopeStack[storage.scopeStack.length - 1]?.scopeId
}
export function stateCurrentRenderDebugOwner(storage: ReactiveRuntimeStateStorage): unknown {
  return storage.renderDebugOwnerStack[storage.renderDebugOwnerStack.length - 1]
}
export function stateBeginBatch(storage: ReactiveRuntimeStateStorage): void {
  storage.batchDepth += 1
}
export function stateEndBatch(storage: ReactiveRuntimeStateStorage): boolean {
  if (storage.batchDepth === 0) throw new Error('reactive batch stack underflow')
  storage.batchDepth -= 1
  return storage.batchDepth === 0
}
export function stateAllocateScopeId(storage: ReactiveRuntimeStateStorage): number {
  const id = storage.nextScopeId
  storage.nextScopeId += 1
  return id
}
export function stateAllocateEffectId(storage: ReactiveRuntimeStateStorage): number {
  const id = storage.nextEffectId
  storage.nextEffectId += 1
  return id
}
export function stateAllocateSignalId(storage: ReactiveRuntimeStateStorage): number {
  const id = storage.nextSignalId
  storage.nextSignalId += 1
  return id
}
export function stateIsEffectActive(
  storage: ReactiveRuntimeStateStorage,
  effectId: number,
): boolean {
  return storage.activeEffectIds.includes(effectId)
}
export function stateIsScheduledJobActive(
  storage: ReactiveRuntimeStateStorage,
  jobId: number,
): boolean {
  return storage.activeJobIds.includes(jobId)
}
export function stateIsErrorCaptureEffect(
  storage: ReactiveRuntimeStateStorage,
  effectId: number,
): boolean {
  return storage.errorCaptureEffectIds.includes(effectId)
}
export function stateRunWithEffect<T>(
  storage: ReactiveRuntimeStateStorage,
  effectId: number,
  callback: () => T,
): T {
  const previous = storage.currentEffectId
  storage.currentEffectId = effectId
  storage.activeEffectIds.push(effectId)
  try {
    return callback()
  } finally {
    removeLastEntry(storage.activeEffectIds, effectId)
    storage.currentEffectId = previous
  }
}
export function stateRunUntracked<T>(storage: ReactiveRuntimeStateStorage, callback: () => T): T {
  const previous = storage.currentEffectId
  storage.currentEffectId = undefined
  try {
    return callback()
  } finally {
    storage.currentEffectId = previous
  }
}
export function stateRunWithErrorCaptureEffect<T>(
  storage: ReactiveRuntimeStateStorage,
  effectId: number,
  callback: () => T,
): T {
  storage.errorCaptureEffectIds.push(effectId)
  try {
    return callback()
  } finally {
    removeLastEntry(storage.errorCaptureEffectIds, effectId)
  }
}
export function stateRunScheduledJob<T>(
  storage: ReactiveRuntimeStateStorage,
  jobId: number,
  callback: () => T,
): T {
  storage.activeJobIds.push(jobId)
  try {
    return callback()
  } finally {
    removeLastEntry(storage.activeJobIds, jobId)
  }
}
export function statePushScope(storage: ReactiveRuntimeStateStorage, scopeId: number): void {
  storage.scopeStack.push({ scopeId })
}
export function statePushScopeFrame(
  storage: ReactiveRuntimeStateStorage,
  scopeId: number,
): ScopeStackFrame {
  const frame: ScopeStackFrame = { scopeId }
  storage.scopeStack.push(frame)
  return frame
}
export function statePopScope(
  storage: ReactiveRuntimeStateStorage,
  expectedScopeId?: number,
): number | undefined {
  if (expectedScopeId !== undefined) {
    for (let index = storage.scopeStack.length - 1; index >= 0; index--) {
      if (storage.scopeStack[index]!.scopeId === expectedScopeId) {
        return storage.scopeStack.splice(index, 1)[0]?.scopeId
      }
    }
    return undefined
  }
  return storage.scopeStack.pop()?.scopeId
}
export function statePopScopeFrame(
  storage: ReactiveRuntimeStateStorage,
  frame: ScopeStackFrame,
): boolean {
  const stackIndex = storage.scopeStack.lastIndexOf(frame)
  if (stackIndex < 0) return false
  storage.scopeStack.splice(stackIndex, 1)
  return true
}
export function stateRemoveScope(storage: ReactiveRuntimeStateStorage, scopeId: number): void {
  storage.scopeStack = storage.scopeStack.filter(frame => frame.scopeId !== scopeId)
}
export function statePushRenderDebugOwner(
  storage: ReactiveRuntimeStateStorage,
  owner: unknown,
): void {
  storage.renderDebugOwnerStack.push(owner)
}
export function statePopRenderDebugOwner(storage: ReactiveRuntimeStateStorage): unknown {
  return storage.renderDebugOwnerStack.pop()
}
export function stateRunWithScope<T>(
  storage: ReactiveRuntimeStateStorage,
  scopeId: number,
  callback: () => T,
): T {
  const frame: ScopeStackFrame = { scopeId }
  storage.scopeStack.push(frame)
  try {
    return callback()
  } finally {
    const stackIndex = storage.scopeStack.lastIndexOf(frame)
    if (stackIndex >= 0) storage.scopeStack.splice(stackIndex, 1)
  }
}
