import { onOwnerCleanup } from '../runtime-core/compiled'
import { type FragmentRows, trackFragmentAnchor, untrackFragmentAnchor } from './fragment-updates'
import { _$compiledRoot } from './block'
import { hasPositions, onPositionFlush, resolvePosition } from './block-position'
import { appendChild, createComment, createDocumentFragment } from './dom.browser'

type FragmentRef =
  | { current: readonly Element[] | null | undefined }
  | { value: readonly Element[] | null | undefined }
  | ((elements: readonly Element[] | null) => void)

const writeFragmentRef = (ref: FragmentRef, value: readonly Element[] | null): void => {
  if (typeof ref === 'function') ref(value)
  else if ('current' in ref) ref.current = value
  else if ('value' in ref) ref.value = value
}

const clearFragmentRef = (ref: FragmentRef, elements: readonly Element[]): void => {
  if (typeof ref === 'function') ref(null)
  else if ('current' in ref) {
    if (ref.current === elements) ref.current = null
  } else if ('value' in ref) {
    const current =
      'peek' in ref && typeof (ref as { peek?: unknown }).peek === 'function'
        ? (ref as { peek: () => unknown }).peek()
        : ref.value
    if (current === elements) ref.value = null
  }
}

export const _$compiledFragmentRef = (
  ref: FragmentRef | null | undefined,
  render: (parent: ParentNode) => void,
) =>
  _$compiledRoot(parent => {
    const host = parent ?? createDocumentFragment()
    const start = createComment('rue:fragment:start')
    const end = createComment('rue:fragment:end')
    appendChild(host, start)
    render(host)
    appendChild(host, end)

    if (ref != null) {
      const elements: Element[] = []
      const anchors: Node[] = []
      let disposed = false
      const unlink = () => {
        for (const anchor of anchors) untrackFragmentAnchor(anchor, refresh)
        anchors.length = 0
      }
      const collect = (first: Node | null, stop: Node, count: number) => {
        for (let node = first; node && node !== stop; node = node.nextSibling) {
          const resolved = resolvePosition(node)
          if (resolved.nodeType === 1) elements[count++] = resolved as Element
          else if (resolved === node) {
            anchors.push(node)
            trackFragmentAnchor(node, refresh)
          }
        }
        elements.length = count
      }
      function refresh(anchor: Node, rows?: FragmentRows, stablePrefixLength?: number) {
        if (rows && anchor.nextSibling === end) {
          // Appends and single-element tail removals preserve the preceding DOM.
          if (stablePrefixLength !== undefined) {
            if (stablePrefixLength === rows.length) elements.pop()
            else collect(rows[stablePrefixLength].node, anchor, elements.length)
            return
          }
          // A list of single elements already has the final DOM order. Reuse it
          // directly for swaps and sorts without walking siblings or relinking.
          if (anchors.length === 1 && start.nextSibling === (rows[0]?.node ?? anchor)) {
            let i = 0
            for (const { node, last } of rows) {
              if (node.nodeType !== 1 || (last && last !== node)) break
              elements[i++] = node as Element
            }
            if (i === rows.length) {
              elements.length = i
              return
            }
          }
        }
        unlink()
        collect(start.nextSibling, end, 0)
      }
      collect(start.nextSibling, end, 0)
      if (hasPositions(host)) {
        onPositionFlush(end, () => {
          if (disposed) return
          unlink()
          collect(start.nextSibling, end, 0)
        })
      }
      onOwnerCleanup(() => {
        disposed = true
        unlink()
        elements.length = 0
        clearFragmentRef(ref, elements)
      })
      writeFragmentRef(ref, elements)
    }
    return [start, end]
  })
