// Structural renderers already have a stable insertion anchor. Only anchors
// inside a referenced range need a listener, including those of nested ranges.
export type FragmentRows = readonly { node: Node; last?: Node }[]
type Refresh = (anchor: Node, rows?: FragmentRows, stablePrefixLength?: number) => void
let listeners: WeakMap<Node, readonly Refresh[]> | undefined

export function trackFragmentAnchor(anchor: Node, refresh: Refresh): void {
  listeners ??= new WeakMap()
  // Replace the list on registration so a refresh can safely relink its own
  // anchors during a commit without copying listeners on every list patch.
  const group = listeners.get(anchor)
  listeners.set(anchor, group ? [...group, refresh] : [refresh])
}

export function untrackFragmentAnchor(anchor: Node, refresh: Refresh): void {
  const group = listeners?.get(anchor)
  if (!group) return
  if (group.length === 1) listeners?.delete(anchor)
  else
    listeners?.set(
      anchor,
      group.filter(entry => entry !== refresh),
    )
}

export function commitFragment(
  anchor: Node | null,
  rows?: FragmentRows,
  stablePrefixLength?: number,
): void {
  if (!anchor) return
  const group = listeners?.get(anchor)
  if (!group) return
  for (const refresh of group) refresh(anchor, rows, stablePrefixLength)
}
