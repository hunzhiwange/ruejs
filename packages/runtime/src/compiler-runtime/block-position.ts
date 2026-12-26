// A staging range carries a position, never the connected node itself.
const positions = /* @__PURE__ */ new WeakMap<Node, Node>()
const original = /* @__PURE__ */ new WeakSet<Node>()
const wrappers = /* @__PURE__ */ new WeakMap<Node, Element[]>()
const slots = /* @__PURE__ */ new WeakMap<Node, Comment[]>()
const text = /* @__PURE__ */ new WeakMap<Node, Text[]>()
export function prepareDirect(node: Element) {
  wrappers.set(
    node,
    Array.from(node.children).filter(
      el => !el.hasAttribute('data-rb') && ['span', 'tspan', 'text'].includes(el.localName),
    ),
  )
  if (node.localName === 'textarea') return
  const anchors = Array.from(node.childNodes).filter(
    (child): child is Comment => child.nodeType === 8 && child.nodeValue === 'rue:compiled-slot',
  )
  if (anchors.length && node.childElementCount) slots.set(node, anchors)
  const direct = Array.from(node.childNodes).filter((child): child is Text => child.nodeType === 3)
  if (!direct.length) return
  if (node.childNodes.length > 1 && Array.from(node.childNodes).some(n => n.nodeType === 8)) {
    for (const item of direct) item.data = ''
  } else text.set(node, direct)
}
export function takeWrapper(parent: Node) {
  const wrapper = wrappers.get(parent)?.shift()
  if (wrapper) original.add(wrapper)
  return wrapper
}
export function releasePosition(node: Node) {
  original.delete(node)
  for (const wrapper of Array.from(node.childNodes)) original.delete(wrapper)
  slots.delete(node)
  wrappers.delete(node)
  text.delete(node)
}
export function isClaiming(node: Node) {
  return original.has(node)
}

export function bindPosition(parent: Node, anchor: Node, create: () => Node, text: boolean) {
  if (text && anchor.isConnected && anchor.nodeType === 3) return anchor
  const node = create()
  if (text) {
    parent.insertBefore(node, anchor)
    if (!anchor.isConnected) parent.removeChild(anchor)
  } else replaceMarker(parent, node, anchor)
  return node
}
export function replaceMarker(parent: Node, marker: Node, old: Node) {
  if (old.isConnected) {
    if (old.nodeType === 3) old.nodeValue = ''
    parent.insertBefore(marker, old)
  } else parent.replaceChild(marker, old)
}
const paths = /* @__PURE__ */ new WeakMap<Node, Node[]>()
export function registerPosition(node: Node) {
  original.add(node)
}
export function positionFor(node: Node) {
  const marker = document.createComment('rue:position')
  positions.set(marker, node)
  return marker
}
export const resolvePosition = (node: Node) => positions.get(node) ?? node
export function templateChildren(node: Node) {
  return paths.get(node) ?? node.childNodes
}
export function indexTemplate(node: Element, shape: Element) {
  if (shape.hasAttribute('data-rue-preserve-children')) return
  const elements = Array.from(node.children).filter(child => !child.hasAttribute('data-rb'))
  const existing: Node[] = Array.from(node.childNodes)
  const offsets: Node[] = []
  let index = 0
  let cursor = 0
  for (const part of shape.childNodes) {
    let child: Node | undefined
    if (part.nodeType === 1) {
      const el = elements[index++]
      if (el?.localName === (part as Element).localName) {
        child = el
        indexTemplate(el, part as Element)
      }
    } else {
      child = existing.slice(cursor).find(n => n.isEqualNode(part))
      if (!child && part.nodeType === 3 && part.textContent?.startsWith('rue:'))
        child = existing.slice(cursor).find(n => n.nodeType === 3)
    }
    if (child) cursor = existing.indexOf(child) + 1
    else {
      child = part.cloneNode(true)
      if (child.nodeType === 3 && /^rue:(direct|row)-text$/.test(child.nodeValue ?? ''))
        child.nodeValue = ''
      node.insertBefore(child, existing[cursor] ?? null)
    }
    offsets.push(child)
  }
  paths.set(node, offsets)
  for (const child of existing)
    if (child.nodeType === 3 && !offsets.includes(child)) child.nodeValue = ''
}
// A batched list carries its own insertion point for the complete row set.
const listBatches = /* @__PURE__ */ new WeakSet<Node>()
const flushCallbacks = /* @__PURE__ */ new WeakMap<Node, () => void>()
export function markListBatch(fragment: DocumentFragment) {
  listBatches.add(fragment)
}
export function onPositionFlush(node: Node, callback: () => void) {
  flushCallbacks.set(node, callback)
}
export function hasPositions(fragment: Node) {
  return Array.from(fragment.childNodes).some(node => positions.has(node))
}
export function place(parent: Node, child: Node, before: Node | null = null) {
  if (child.nodeType === 8 && child.nodeValue === 'rue:compiled-slot' && !before) {
    const anchor = slots.get(parent)?.shift()
    if (anchor?.parentNode === parent) before = anchor
  }
  if (child.nodeType === 3 && original.has(parent)) {
    const queue = text.get(parent)
    while (queue?.length && queue[0].parentNode !== parent) queue.shift()
    const old = queue?.[0]
    if (
      old &&
      child.nodeValue &&
      old.data.startsWith(child.nodeValue) &&
      old.data !== child.nodeValue
    ) {
      old.data = old.data.slice(child.nodeValue.length)
      parent.insertBefore(child, old)
      return
    }
    if (old && !child.nodeValue && old.data !== '') {
      parent.insertBefore(child, old)
      return
    }
    if (old && old.data === (child.nodeValue ?? '')) {
      queue!.shift()
      if (old !== child) parent.replaceChild(child, old)
      return
    }
  }
  if (child.isConnected && original.has(child)) {
    if (!parent.isConnected) parent.insertBefore(positionFor(child), before)
    return
  }
  if (child.nodeType === 11 && parent.isConnected && hasPositions(child)) {
    const parts = Array.from(child.childNodes)
    // A mixed range may end in text after its last live element. Keep that
    // tail beside the element even when an outer branch has an earlier anchor.
    const last = parts
      .map(n => positions.get(n))
      .reverse()
      .find(n => n?.parentNode === parent)
    // Pure block ranges must respect the list's explicit insertion point.
    // Otherwise server comments become part of the next row's move range.
    const hasTextTail = parts.some(part => part.nodeType === 3 && part.nodeValue)
    // A list may be filled in several batches. Its next SSR sibling still
    // belongs to a later batch, so keep this row's empty end marker local.
    const adjacentRow =
      parts.at(-1)?.nodeType === 3 &&
      (last?.nextSibling?.nodeType === 1 || last?.nextSibling?.nodeValue === 'rue:list:end')
    // Branch, component, KeepAlive and Fragment delimiters enclose just their
    // claimed range. A template hole may lie on either side of an unrelated sibling.
    const end = parts.at(-1)?.nodeValue
    const localEnd =
      !listBatches.has(child) &&
      (end === '/rue:component' ||
        end === 'rue:compiled-branch' ||
        end === 'rue:keep-alive:end' ||
        end === 'rue:fragment:end')
    let next = (hasTextTail || adjacentRow || localEnd) && last ? last.nextSibling : before
    for (const part of parts.reverse()) {
      const existing = positions.get(part)
      if (existing) {
        if (existing.parentNode === parent) next = existing
        part.remove()
      } else {
        parent.insertBefore(part, next)
        next = part
      }
    }
    for (const part of parts) {
      const flush = flushCallbacks.get(part)
      if (flush) {
        flushCallbacks.delete(part)
        flush()
      }
    }
    return
  }
  parent.insertBefore(child, before)
}
