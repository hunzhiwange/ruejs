import {
  prepareDirect,
  releasePosition,
  indexTemplate,
  registerPosition,
  positionFor,
} from './block-position'
export {
  replaceMarker,
  bindPosition,
  resolvePosition,
  templateChildren,
  place,
} from './block-position'
import { getCurrentOwner, getOwnerParent, type CompiledOwner } from '../runtime-core/compiled'
// Effects and layout-dependent branches can become live in the first frame.
// Keep the registry private to the mounting owner until that work has flushed.
const pending = new Map<CompiledOwner, Session>()
function ownerRoot() {
  let owner = getCurrentOwner()
  if (owner === undefined) return
  let parent
  while ((parent = getOwnerParent(owner)) !== undefined) owner = parent
  return owner
}
function sessionForBlock() {
  if (!current && !pending.size) return
  if (current) {
    const owner = ownerRoot()
    if (owner !== undefined && !pending.has(owner)) {
      const session = current
      pending.set(owner, session)
      const release = () => {
        if (pending.get(owner) === session) pending.delete(owner)
        for (const node of session.claimed) releasePosition(node)
        clearTimeout(timeout)
      }
      // Hidden tabs may suspend frame callbacks.
      const timeout = setTimeout(release, 1000)
      if (typeof requestAnimationFrame === 'function')
        requestAnimationFrame(() => requestAnimationFrame(release))
      else queueMicrotask(release)
    }
    return current
  }
  const owner = ownerRoot()
  return owner === undefined ? undefined : pending.get(owner)
}
type Session = { sites: Map<string, Element>; counts: Map<string, number>; claimed: Set<Node> }
let current: Session | undefined
const record = () => (globalThis as Record<string, unknown>).__RUE_RECORD_BLOCKS__ === true
export const recordingBlocks = record
// Async children resolve in network order. Give each boundary an independent
// allocation sequence, both while serializing and when its loader resolves.
let scope: { prefix: string; counts: Map<string, number> } | undefined
export function renderAsyncBlocks(container: Element, resume: boolean, run: () => void) {
  const key = container.getAttribute('data-rb')
  if (!key || (!resume && !record())) return run()
  const previous = scope
  scope = { prefix: key + '/', counts: new Map() }
  try {
    if (resume) hydrateBlocks(container, run)
    else run()
  } finally {
    scope = previous
  }
}
export function hydrateBlocks(root: Element, run: () => void) {
  const previous = current
  const session: Session = { sites: new Map(), counts: new Map(), claimed: new Set() }
  for (const el of root.querySelectorAll('[data-rb]')) {
    const key = el.getAttribute('data-rb')!
    session.sites.set(key, el)
  }
  current = session
  try {
    run()
  } finally {
    current = previous
    if (!Array.from(pending.values()).includes(session))
      for (const node of session.claimed) releasePosition(node)
  }
  return session.claimed
}
const snapshots = new WeakMap<Document, Map<string, number>>()
// Count allocations, including transient branches which never made it into
// serialized HTML. DOM order alone is ambiguous for repeated components.
function occurrence(key: string, session?: Session) {
  if (scope) key = scope.prefix + key
  let counts = scope?.counts ?? session?.counts
  if (!counts && record()) {
    counts = snapshots.get(document)
    if (!counts) snapshots.set(document, (counts = new Map()))
  }
  if (!counts) return key
  const n = counts.get(key) ?? 0
  counts.set(key, n + 1)
  return n ? key + '.' + n.toString(36) : key
}
function take(key: string, tag: string, session?: Session) {
  const node = session?.sites.get(key)
  if (!node || node.localName !== tag) return
  registerPosition(node)
  session!.claimed.add(node)
  return node
}
export function resumeElement(
  key: string,
  create: (tag: string, parent?: Node) => Element,
  tag: string,
  parent?: Node,
) {
  const session = sessionForBlock()
  key = occurrence(key, session)
  const node = take(key, tag, session)
  if (node) {
    prepareDirect(node)
    return node
  }
  const fresh = create(tag, parent)
  if (record()) fresh.setAttribute('data-rb', key)
  return fresh
}
export function resumeTemplate(key: string, content: DocumentFragment) {
  const session = sessionForBlock()
  key = occurrence(key, session)
  const shape = content.firstElementChild
  if (shape && session) {
    const node = take(key, shape.localName, session)
    if (node) {
      indexTemplate(node, shape)
      const fragment = document.createDocumentFragment()
      fragment.appendChild(positionFor(node))
      return fragment
    }
  }
  const fragment = content.cloneNode(true) as DocumentFragment
  if (record()) fragment.firstElementChild?.setAttribute('data-rb', key)
  return fragment
}
