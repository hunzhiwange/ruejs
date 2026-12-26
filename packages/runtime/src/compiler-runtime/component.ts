import {
  batch,
  createOwner,
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  recordMountedComponentIdentity,
  registerOwnerLifecycle,
  runWithOwner,
  runOwnerLifecycle,
  setOwnerEffectBoundary,
  untrack,
  type CompiledOwner,
} from '../runtime-core/compiled'
import { _$compiledRoot, type BlockRecord } from './block'
import { createComment, appendChild, createDocumentFragment } from './dom.browser'
import { createCompiledProps } from './props'
import type { BlockFactory } from './block-factory'
import {
  dispatchComponentError,
  isSuspenseThenable,
  withComponentErrorScope,
} from './component-errors'

export { _$compiledBranch, _$compiledBranchAt } from './block'
export type { CompiledBranchFactory, CompiledBranchCase } from './block'
export { _$withCompiledPropsUpdater } from './compact-component-abi'
export const RUE_COMPILED_UPDATE_PROPS_KEY = '__rue_compiled_update_props__' as const
export const RUE_COMPILED_COMPONENT_FACTORY_KEY = '__rue_compiled_component_factory__' as const
export const RUE_COMPILED_COMPONENT_READ_PROPS_KEY =
  '__rue_compiled_component_read_props__' as const
export const RUE_COMPILED_COMPONENT_TRACK_PROPS_KEY =
  '__rue_compiled_component_track_props__' as const
export { _$compiledSignal } from './compiler-signal'
export const _$compiledBatch = batch
export type CompiledPropsUpdater<Props> = (nextProps: Props) => void
export type CompiledComponentHandle<Props> = BlockRecord & {
  [RUE_COMPILED_UPDATE_PROPS_KEY]: CompiledPropsUpdater<Props>
}
export type CompiledSlots = Readonly<Record<string, BlockFactory<any> | null | undefined>>
/** The only component ABI. The compiler supplies a function returning a closed Block. */
export type CompiledComponentFactory<Props = Record<string, unknown>> = (
  props: Props,
  slots: CompiledSlots,
  owner: CompiledOwner,
) => BlockRecord | null | undefined

type PendingMountedTask = () => void
let activeMountBatch: PendingMountedTask[] | null = null

const flushMountBatch = (pending: PendingMountedTask[]): void => {
  if (activeMountBatch === pending) activeMountBatch = null
  const queue = pending.splice(0)
  for (const run of queue) run()
}

/** Setup runs once; explicit props operations subscribe at the key level. */
export const _$mountCompiledComponent = <Props extends object>(
  parent: ParentNode,
  factory: CompiledComponentFactory<Props>,
  readProps: () => Props,
  registerCleanup?: (cleanup: () => void) => void,
): Node | null =>
  withComponentErrorScope(() => {
    const owner = createOwner()
    let block: BlockRecord | undefined
    let mounted = false
    let disposed = false
    let updateScheduled = false
    const cleanup = () => {
      if (disposed) return
      disposed = true
      updateScheduled = false
      try {
        block?.dispose()
      } finally {
        disposeOwner(owner)
      }
    }
    const flushComponentUpdate = () => {
      if (!updateScheduled) return
      updateScheduled = false
      if (disposed) return
      withComponentErrorScope(() => {
        try {
          runOwnerLifecycle(owner, 'updated')
        } catch (error) {
          if (isSuspenseThenable(error)) throw error
          dispatchComponentError(error, owner, 'component updated')
        }
      })
    }
    const beginComponentUpdate = () => {
      if (updateScheduled || disposed) return
      updateScheduled = true
      try {
        runOwnerLifecycle(owner, 'beforeUpdate')
      } catch (error) {
        updateScheduled = false
        throw error
      }
      Promise.resolve().then(flushComponentUpdate)
    }
    const runMounted = () => {
      if (disposed) return
      withComponentErrorScope(() => {
        try {
          mounted = true
          runOwnerLifecycle(owner, 'mounted')
        } catch (error) {
          if (isSuspenseThenable(error)) throw error
          if (!dispatchComponentError(error, owner, 'component mount')) throw error
          cleanup()
        }
      })
    }
    onOwnerCleanup(cleanup)
    registerCleanup?.(cleanup)
    const ownedBatch = activeMountBatch === null ? (activeMountBatch = []) : null
    try {
      const first =
        runWithOwner(owner, () => {
          setOwnerEffectBoundary(owner, run =>
            withComponentErrorScope(() => {
              try {
                if (mounted && !disposed && getCurrentOwner() !== owner) {
                  beginComponentUpdate()
                }
                run()
              } catch (error) {
                if (isSuspenseThenable(error)) throw error
                const captured = dispatchComponentError(error, owner, 'component effect')
                if (!mounted && !captured) throw error
              }
            }),
          )
          const initialProps = untrack(readProps)
          const props = createCompiledProps(initialProps)
          recordMountedComponentIdentity(
            factory.name || undefined,
            (initialProps as { key?: unknown } | null | undefined)?.key,
          )
          onOwnerCleanup(props.dispose)
          const readSlots = (): CompiledSlots => {
            const named = props.get('__rue_slots') as CompiledSlots | undefined
            return {
              ...named,
              default: (props.get('children') as BlockFactory<any> | undefined) ?? named?.default,
            }
          }
          const slots = createCompiledProps(untrack(readSlots))
          onOwnerCleanup(slots.dispose)
          try {
            block =
              factory(props.props as Props, slots.props, owner) ??
              _$compiledRoot(() => [null, null])
            runOwnerLifecycle(owner, 'beforeMount')
            block.__rue_compiled_mount(parent)
            let initial = true
            effect(() => {
              const next = readProps()
              if (initial) {
                initial = false
                return
              }
              beginComponentUpdate()
              batch(() => {
                props.update(next)
                slots.update(untrack(readSlots))
              })
            })
            if (activeMountBatch !== null) activeMountBatch.push(runMounted)
            else runMounted()
          } catch (error) {
            if (isSuspenseThenable(error)) throw error
            if (!dispatchComponentError(error, owner, 'component mount')) throw error
            cleanup()
            return null
          }
          return block.first
        }) ?? null
      if (ownedBatch !== null) flushMountBatch(ownedBatch)
      return first
    } catch (error) {
      if (ownedBatch !== null) {
        if (activeMountBatch === ownedBatch) activeMountBatch = null
        ownedBatch.length = 0
      }
      if (isSuspenseThenable(error)) {
        cleanup()
        throw error
      }
      const captured = dispatchComponentError(error, owner, 'component setup')
      cleanup()
      if (captured) return null
      throw error
    }
  })

/** A component call is a closed block; it never interprets the function's return value. */
export const _$compiledComponent = <Props extends object>(
  factory: CompiledComponentFactory<Props>,
  readProps: () => Props,
): BlockRecord =>
  _$compiledRoot(parent => {
    if (!parent) throw new Error('parent')
    const staging = createDocumentFragment(parent)
    const first = createComment('rue:component')
    appendChild(staging, first)
    const ownedBatch = activeMountBatch === null ? (activeMountBatch = []) : null
    if (ownedBatch !== null) {
      onOwnerCleanup(() => {
        if (activeMountBatch === ownedBatch) activeMountBatch = null
        ownedBatch.length = 0
      })
      registerOwnerLifecycle('mounted', () => flushMountBatch(ownedBatch))
    }
    try {
      _$mountCompiledComponent(staging, factory, readProps)
    } catch (error) {
      if (ownedBatch !== null) {
        if (activeMountBatch === ownedBatch) activeMountBatch = null
        ownedBatch.length = 0
      }
      throw error
    }
    const last = createComment('/rue:component')
    appendChild(staging, last)
    return [first, last]
  })
