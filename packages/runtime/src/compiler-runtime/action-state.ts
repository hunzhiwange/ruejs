import {
  _$compiledSetup,
  getCurrentOwner,
  getOwnerParent,
  runWithOwner,
  onOwnerCleanup,
  _$compiledStateSignal,
  type CompiledOwner,
} from '../runtime-core/compiled'

export interface ActionFormState {
  version: 1
  key: string
  actionId: string
  state: unknown
}
export interface ActionStateEnvironment {
  scope: string
  formState?: ActionFormState
  initial?: { states: unknown[]; positions: Map<string, number> }
  effects?: { add(effect: () => void): void }
  collect?: { keys: string[]; states: unknown[] }
}
interface ActionContext {
  environment: ActionStateEnvironment
  path: readonly string[]
}
const contexts = new Map<CompiledOwner, ActionContext>()
export function installActionStateEnvironment(
  owner: CompiledOwner,
  environment: ActionStateEnvironment,
  path: readonly string[] = [],
): void {
  contexts.set(owner, { environment, path })
  runWithOwner(owner, () => {
    onOwnerCleanup(() => {
      contexts.delete(owner)
    })
  })
}
function readActionContext(owner = getCurrentOwner()): ActionContext | undefined {
  if (!contexts.size) return
  for (; owner !== undefined; owner = getOwnerParent(owner)) {
    const context = contexts.get(owner)
    if (context) return context
  }
  return undefined
}
export function readActionStateEnvironment(): ActionStateEnvironment | undefined {
  return readActionContext()?.environment
}

export function actionRowPath(id: string, marker: string, keyed: boolean) {
  return [keyed ? 'key' : 'index', id, marker]
}

export function inheritActionPath(
  owner: CompiledOwner,
  segments: readonly string[],
  environment?: ActionStateEnvironment,
) {
  const parent = readActionContext(getOwnerParent(owner))
  // A new client boundary starts at its own setup, outside the transport wrapper.
  // Suspense forks the effect queue but retains the boundary's collector and path.
  const sameBoundary = environment?.collect && environment.collect === parent?.environment.collect
  if (environment && environment !== parent?.environment && !sameBoundary) {
    installActionStateEnvironment(owner, environment)
  } else if (parent) {
    installActionStateEnvironment(owner, environment ?? parent.environment, [
      ...parent.path,
      ...segments,
    ])
  }
}

export function useActionState<S, P>(
  _action: (state: S, payload: P) => S | Promise<S>,
  _initial: S,
): [S, (payload: P) => Promise<void>, boolean] {
  throw new Error('Rue useActionState requires compilation to an owner slot')
}
export function _$compiledUseActionState<S, P>(
  slot: string,
  action: (state: S, payload: P) => S | Promise<S>,
  initial: S,
) {
  return _$compiledSetup(slot, () => {
    const context = readActionContext()
    const environment = context?.environment
    const actionId = (action as Function & { $$id?: string }).$$id
    const key = context
      ? JSON.stringify([context.environment.scope, context.path, slot])
      : `${slot}:0`
    const submitted = environment?.formState
    const restored = environment?.initial
    const index = restored?.positions.get(key)
    const value =
      restored && index !== undefined
        ? (restored.states[index] as S)
        : submitted?.key === key && submitted.actionId === actionId
          ? (submitted.state as S)
          : initial
    const state = _$compiledStateSignal(value),
      pending = _$compiledStateSignal(false)
    if (environment?.collect) {
      const { collect } = environment
      const record = () => {
        collect.keys.push(key)
        collect.states.push(value)
      }
      if (environment.effects) environment.effects.add(record)
      else record()
    }
    let disposed = false
    onOwnerCleanup(() => {
      disposed = true
    })
    let queue = Promise.resolve()
    const dispatch = (payload: P): Promise<void> => {
      const run = queue.then(async () => {
        if (disposed) return
        pending.set(true)
        try {
          const result = await action(state.peek(), payload)
          if (!disposed) state.set(result)
        } finally {
          if (!disposed) pending.set(false)
        }
      })
      queue = run.catch(() => {})
      return run
    }
    if (actionId)
      Object.defineProperty(dispatch, '$$FORM_ACTION', {
        value: () => {
          const data = new FormData()
          data.set(
            '$RUE_ACTION_STATE',
            JSON.stringify({ version: 1, key, actionId, state: state.get() }),
          )
          return {
            name: `$RUE_ACTION_ID_${actionId}`,
            action: '',
            method: 'POST',
            encType: 'multipart/form-data',
            data,
          }
        },
      })
    return [state, dispatch, pending] as const
  })
}
