import { commitFragment } from '../fragment-updates'
import { _$compiledRoot, type BlockRecord } from '../block'
import {
  renderEffect as effect,
  getCurrentOwner,
  isOwnerDeactivated,
  onOwnerCleanup,
  registerOwnerLifecycle,
  untrack,
} from '../../runtime-core/compiled'
import { appendChild, createComment, createDocumentFragment } from '../dom.browser'
import { moveCompiledBlock } from '../mount'
import type { CompiledBlock } from '../types'
import { mountSlot, targetBefore, type BuiltinProps } from './shared'

export interface CompiledTeleportProps extends BuiltinProps {
  to?: string | ParentNode | null
  disabled?: boolean
  defer?: boolean
}

export const _$teleport = (readProps: () => CompiledTeleportProps): BlockRecord =>
  _$compiledRoot(parent => {
    if (!parent) throw new Error('[rue] Teleport requires a parent')
    const owner = getCurrentOwner()!
    const start = createComment('rue:teleport:start')
    const anchor = createComment('rue:teleport:end')
    appendChild(parent, start)
    appendChild(parent, anchor)
    const parking = createDocumentFragment(parent)
    let block: CompiledBlock | undefined
    let generation = 0
    let deactivated = isOwnerDeactivated(owner)
    let lastProps: CompiledTeleportProps | undefined

    const parkBlock = () => {
      if (block && block.first.parentNode !== parking) {
        moveCompiledBlock(block, { parent: parking, before: null })
        commitFragment(anchor)
      }
    }

    const applyProps = (
      props: CompiledTeleportProps,
      current: number,
      allowDeferredRetry: boolean,
    ) => {
      if (current !== generation) return
      if (deactivated) {
        parkBlock()
        return
      }
      const destination = props.disabled
        ? anchor.parentNode
        : typeof props.to === 'string'
          ? document.querySelector(props.to)
          : props.to
      if (!destination) {
        parkBlock()
        if (
          !props.disabled &&
          !props.defer &&
          allowDeferredRetry &&
          typeof props.to === 'string' &&
          !anchor.isConnected
        ) {
          queueMicrotask(() => {
            if (current === generation) applyProps(props, current, false)
          })
        }
        return
      }
      const target = props.disabled ? targetBefore(anchor) : { parent: destination, before: null }
      if (!block) block = mountSlot(props.children, target, owner)
      else moveCompiledBlock(block, target)
      commitFragment(anchor)
    }

    const scheduleApply = (props: CompiledTeleportProps) => {
      const current = ++generation
      if (deactivated) {
        parkBlock()
        return
      }
      if (props.defer) queueMicrotask(() => applyProps(props, current, false))
      else untrack(() => applyProps(props, current, true))
    }

    registerOwnerLifecycle('deactivated', () => {
      deactivated = true
      generation++
      parkBlock()
    })
    registerOwnerLifecycle('activated', () => {
      if (!deactivated) return
      deactivated = false
      if (lastProps) scheduleApply(lastProps)
    })
    onOwnerCleanup(() => {
      generation++
      block?.dispose()
      block = undefined
    })
    effect(() => {
      const props = readProps()
      lastProps = props
      scheduleApply(props)
    })
    return [start, anchor]
  })
