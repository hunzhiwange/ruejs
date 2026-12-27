import type { ReactiveNodeId } from './graph.js'
import type { ReactiveRuntimeServices as ReactiveEffectRuntime } from './runtime-services.js'
import { SignalBase, notifySignalDependencies, type SignalOptions } from './signal-base.js'
export type { EqualityComparator, SignalOptions } from './signal-base.js'

/** Stable, signal-owned path cursor. Resolve once for allocation-free path reads. */
export interface SignalPathToken {
  readonly path: readonly PropertyKey[]
}
export type SignalPath = string | readonly PropertyKey[] | SignalPathToken

const normalizePathSegment = (key: PropertyKey): PropertyKey =>
  typeof key === 'number' ? String(key) : key

// Retained only for the transitional Proxy caller.
export const appendSignalPath = (
  path: readonly PropertyKey[],
  segment: PropertyKey,
): readonly PropertyKey[] => [...path, normalizePathSegment(segment)]

class PathNode implements SignalPathToken {
  readonly children = new Map<PropertyKey, PathNode>()
  aliases?: Set<PathNode>
  exact?: ReactiveNodeId
  descendants?: ReactiveNodeId
  constructor(
    readonly owner: object,
    readonly parent: PathNode | undefined,
    readonly path: readonly PropertyKey[],
    readonly key: PropertyKey = 'value',
  ) {}
}
const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'
export const getAtPath = (
  root: unknown,
  path: readonly PropertyKey[],
  start = 0,
  ancestors?: unknown[],
): unknown => {
  let current = root
  for (let index = start; index < path.length; index++) {
    ancestors?.push(current)
    const key = path[index]!
    if (current == null) return undefined
    try {
      current = (current as any)[key]
    } catch {
      return undefined
    }
  }
  return current
}
const isArrayIndexKey = (key: PropertyKey): key is string => {
  if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) return false
  const index = Number(key)
  return index >= 0 && index < 0xffff_ffff
}

const containerFor = (key: PropertyKey): object => (isArrayIndexKey(key) ? [] : {})

export abstract class PathSignalBase<T> extends SignalBase<T> {
  override set(next: T): void {
    this.write(next)
  }
  protected write(next: T): void {
    super.set(next)
    // A custom comparator can suppress notify even though set installed the new root.
    if (this.options.equals && this.objects) this.refreshBindings(this.rootPath, this._value)
  }
  protected readCachedValue(): T {
    return this._value
  }

  protected replaceCachedValue(next: T): void {
    this._value = next
  }
  override get(): T {
    this.beforeRead()
    return super.get()
  }
  override peek(): T {
    this.beforeRead()
    return super.peek()
  }
  override get value(): T {
    this.beforeRead()
    return this.shouldTrackValueRead() ? super.get() : super.value
  }
  override set value(next: T) {
    super.value = next
  }
  protected shouldTrackValueRead(): boolean {
    return false
  }

  get __isReadonly__(): boolean {
    return false
  }
  get __rue_ref__(): boolean {
    return false
  }
  toJSON(): T {
    this.beforeRead()
    return this.readCachedValue()
  }
  valueOf(): T {
    this.beforeRead()
    return this.readCachedValue()
  }
  toString(): string {
    this.beforeRead()
    try {
      const serialized = JSON.stringify(this.readCachedValue())
      return serialized === undefined ? '[object SignalHandle]' : serialized
    } catch {
      return '[object SignalHandle]'
    }
  }
  __rueInvalidateComputed(): boolean {
    return false
  }
  protected beforeRead(): void {}

  constructor(
    protected readonly runtime: ReactiveEffectRuntime,
    initial: T,
    protected readonly options: SignalOptions<T> = {},
    node = runtime.graph.createDependencyNode(),
    id = runtime.allocateSignalId(),
  ) {
    super(runtime.storage, initial, options, node, id)
  }

  #pathRoot?: PathNode
  protected get rootPath(): PathNode {
    return (this.#pathRoot ??= new PathNode(this, undefined, []))
  }
  #parsedPaths?: Map<string, PathNode>
  get #stringPaths(): Map<string, PathNode> {
    return (this.#parsedPaths ??= new Map())
  }
  #pathNodeCount = 0

  get pathNodeCount(): number {
    return this.#pathNodeCount
  }
  resolvePath(path: SignalPath): SignalPathToken {
    if (path instanceof PathNode) {
      if (path.owner !== this) throw new TypeError('Path token belongs to another signal')
      return path
    }
    if (typeof path === 'string') {
      const cached = this.#stringPaths.get(path)
      if (cached) return cached
      const resolved = this.resolvePath(path.split('.').filter(Boolean)) as PathNode
      if (!this.disposed) this.#stringPaths.set(path, resolved)
      return resolved
    }
    if (!Array.isArray(path)) throw new TypeError('Invalid signal path')
    let current = this.rootPath
    for (const segment of path) {
      const key = normalizePathSegment(segment)
      let child = current.children.get(key)
      if (!child) {
        child = new PathNode(this, current, [...current.path, key], key)
        if (!this.disposed) {
          current.children.set(key, child)
          this.#pathNodeCount++
        }
      }
      current = child
    }
    return current
  }

  protected objects?: WeakMap<object, Set<PathNode>>

  protected bind(node: PathNode, value: unknown): void {
    let aliases: Set<PathNode> | undefined
    if (isObjectLike(value)) {
      const objects = (this.objects ??= new WeakMap())
      aliases = objects.get(value)
      if (!aliases) objects.set(value, (aliases = new Set()))
    }
    if (node.aliases === aliases) return
    node.aliases?.delete(node)
    node.aliases = aliases
    aliases?.add(node)
  }

  protected refreshBindings(node: PathNode, value: unknown): void {
    if (node.aliases && node.aliases === this.aliasPaths(value)) return
    this.bind(node, value)
    for (const child of node.children.values()) {
      if (
        child.aliases ||
        child.children.size ||
        child.descendants !== undefined ||
        child.exact !== undefined
      )
        this.refreshBindings(child, getAtPath(value, [child.key]))
    }
  }

  protected aliasPaths(value: unknown): Set<PathNode> | undefined {
    return isObjectLike(value) ? this.objects?.get(value) : undefined
  }

  getPath(path: SignalPath): unknown {
    return this.readTrackedPath(path)
  }

  readTrackedPath(path: SignalPath, descendants = false, optional?: readonly boolean[]): unknown {
    let value: any = this.peek()
    const token = this.resolvePath(path) as PathNode
    const effectId = this.runtime.currentEffectId
    const tracking = !this.disposed && effectId !== undefined
    if (tracking) {
      this.#subscribe(token, descendants)
      if (
        !descendants &&
        token !== this.rootPath &&
        this.kernel.state.deepWatchEffectId === effectId
      )
        this.#subscribe(token, true)
    }
    let node = this.rootPath
    if (tracking) this.bind(node, value)
    for (let i = 0; i < token.path.length; i++) {
      const key = token.path[i]!
      if (optional) {
        if (value == null && optional[i]) return undefined
        value = value[key]
      } else {
        if (value == null) return undefined
        try {
          value = value[key]
        } catch {
          return undefined
        }
      }
      if (tracking) {
        node = node.children.get(key)!
        this.bind(node, value)
      }
    }
    return value
  }

  trackPath(path: SignalPath, includeDescendantChanges = false): void {
    if (!this.disposed && this.runtime.currentEffectId !== undefined)
      this.readTrackedPath(path, includeDescendantChanges)
  }

  #subscribe(token: PathNode, includeDescendantChanges: boolean): void {
    if (token === this.rootPath) {
      this.runtime.trackDependency(this.node)
      return
    }
    const kind = includeDescendantChanges ? 'descendants' : 'exact'
    token[kind] ??= this.runtime.graph.createDependencyNode()
    this.runtime.trackDependency(token[kind])
  }

  peekPath(path: SignalPath): unknown {
    this.beforeRead()
    return getAtPath(this.readCachedValue(), this.resolvePath(path).path)
  }

  /** Notify a native compiler write without re-evaluating its captured reference. */
  notifyPathMutation(
    path: SignalPath,
    oldValue: unknown,
    newValue: unknown,
    ancestors?: readonly unknown[],
  ): void {
    this.notifyPath(
      this.resolvePath(path) as PathNode,
      oldValue,
      newValue,
      undefined,
      undefined,
      ancestors,
    )
  }

  triggerPath(path: SignalPath): void {
    const token = this.resolvePath(path) as PathNode
    const ancestors: unknown[] = []
    const value = getAtPath(this.readCachedValue(), token.path, 0, ancestors)
    this.notifyPath(token, value, value, [...(this.aliasPaths(value) ?? [])], undefined, ancestors)
  }

  protected notifyPath(
    token: PathNode,
    oldValue: unknown,
    newValue: unknown,
    extraTokens?: readonly PathNode[],
    newContainers?: readonly PathNode[],
    ancestors?: readonly unknown[],
  ): void {
    if (!this.disposed) {
      const changed = new Set([token, ...(extraTokens ?? [])])
      const nodes = new Set<ReactiveNodeId>()
      let canonical: PathNode | undefined = this.#pathRoot
      for (let i = 0; ancestors && i < ancestors.length; i++) {
        for (const prefix of this.aliasPaths(ancestors[i]) ?? []) {
          if (prefix === canonical) continue
          // Each prefix is the same object. Follow only already-resolved trie edges.
          this.addDescendantObservers(prefix, nodes)
          let edge: PathNode | undefined = prefix
          for (let j = i; edge && j < token.path.length; j++) {
            if (edge.descendants !== undefined) nodes.add(edge.descendants)
            edge = edge.children.get(token.path[j]!)
          }
          if (edge) changed.add(edge)
        }
        canonical = canonical?.children.get(token.path[i]!)
      }
      for (const path of changed) {
        for (const id of this.affectedNodes(path, undefined, newContainers)) nodes.add(id)
        // Subscribers recollect these identities on their next read.
        if (oldValue !== newValue || ancestors) this.#forgetBindings(path)
      }
      notifySignalDependencies(this.kernel, nodes, {
        key: token.key,
        newValue,
        oldValue,
        path: token.path,
        target: this,
        type: 'set',
      })
    }
  }

  protected addDescendantObservers(prefix: PathNode, nodes: Set<ReactiveNodeId>): void {
    for (let node: PathNode | undefined = prefix; node; node = node.parent)
      if (node.descendants !== undefined) nodes.add(node.descendants)
  }

  #forgetBindings(node: PathNode): void {
    node.aliases?.delete(node)
    node.aliases = undefined
    for (const child of node.children.values()) this.#forgetBindings(child)
  }

  dispose(): void {
    if (this.disposed) return
    super.dispose()
    this.objects = undefined
    const release = (node: PathNode): void => {
      if (node.exact !== undefined) this.runtime.removeReactiveNode(node.exact)
      if (node.descendants !== undefined) this.runtime.removeReactiveNode(node.descendants)
      node.exact = node.descendants = undefined
      for (const child of node.children.values()) release(child)
      node.aliases?.delete(node)
      node.aliases = undefined
      node.children.clear()
    }
    if (this.#pathRoot) release(this.#pathRoot)
    this.#parsedPaths?.clear()
    this.#pathNodeCount = 0
  }

  protected override notify(oldValue: T, newValue: T): void {
    // Rebind traversed prefixes even when a replacement leaves the observed leaf equal.
    const compare = (token: PathNode): boolean => {
      let node = this.rootPath
      let previous: any = oldValue
      let next: any = newValue
      let changedChain = false
      this.bind(node, next)
      for (const key of token.path) {
        if (!changedChain && Object.is(previous, next)) return false
        changedChain ||= previous == null || next == null
        try {
          previous = previous?.[key]
        } catch {
          changedChain = true
          previous = undefined
        }
        try {
          next = next?.[key]
        } catch {
          changedChain = true
          next = undefined
        }
        node = node.children.get(key)!
        this.bind(node, next)
      }
      return changedChain || !Object.is(previous, next)
    }
    notifySignalDependencies(
      this.kernel,
      this.affectedNodes(this.#pathRoot, oldValue !== newValue ? compare : undefined),
      {
        key: 'value',
        newValue,
        oldValue,
        path: [],
        target: this,
        type: 'set',
      },
    )
  }
  protected affectedNodes(
    changed = this.#pathRoot,
    valueChanged?: (node: PathNode) => boolean,
    newContainers?: readonly PathNode[],
  ): ReactiveNodeId[] {
    const nodes = [this.node]
    if (!changed) return nodes
    const add = (token: PathNode, kind: 'exact' | 'descendants'): void => {
      const id = token[kind]
      if (id === undefined) return
      if (this.runtime.graph.subscriberCount(id) === 0) {
        this.runtime.removeReactiveNode(id)
        token[kind] = undefined
      } else if (valueChanged === undefined || valueChanged(token)) nodes.push(id)
    }
    const visit = (token: PathNode): void => {
      add(token, 'exact')
      add(token, 'descendants')
      for (const child of token.children.values()) visit(child)
    }
    if (newContainers) for (const container of newContainers) add(container, 'exact')
    visit(changed)
    for (let parent = changed.parent; parent; parent = parent.parent) add(parent, 'descendants')
    return nodes
  }
}
export class SignalHandle<T> extends PathSignalBase<T> {
  setPath(path: SignalPath, value: unknown): void {
    const token = this.resolvePath(path) as PathNode
    if (token === this.rootPath) {
      this.set(value as T)
      return
    }
    const root = this.peek()
    const equals = this.options.equals
    const copyPath = !!equals
    let extraTokens: PathNode[] | undefined
    let newContainers: PathNode[] | undefined
    const ancestors: unknown[] = []
    let previous: unknown

    const writeKey = (parent: object, child: PathNode, next: unknown): void => {
      const oldLength = Array.isArray(parent) ? parent.length : undefined
      const parents =
        oldLength === undefined || copyPath
          ? [child.parent!]
          : new Set([child.parent!, ...(this.aliasPaths(parent) ?? [])])
      // Keep only observed own indices: a hole inside the truncated range stays a hole.
      let indices: PathNode[] | undefined
      if (
        oldLength !== undefined &&
        child.key === 'length' &&
        !(typeof next === 'number' && next >= oldLength)
      ) {
        for (const prefix of parents)
          for (const index of prefix.children.values()) {
            if (
              isArrayIndexKey(index.key) &&
              (typeof next !== 'number' || Number(index.key) >= next) &&
              Object.hasOwn(parent, index.key)
            )
              (indices ??= []).push(index)
          }
      }
      const written = Reflect.set(parent, child.key, next)
      if (Array.isArray(parent) && parent.length !== oldLength) {
        for (const prefix of parents) {
          const length = prefix.children.get('length')
          if (length && length !== token) (extraTokens ??= []).push(length)
        }
        if (indices)
          for (const index of indices) {
            if (Number(index.key) >= parent.length) (extraTokens ??= []).push(index)
          }
        // A non-configurable index can stop native truncation after higher indices were removed.
        if (!written && !copyPath)
          this.notifyPath(token, previous, parent.length, extraTokens, undefined, ancestors)
      }
      if (!written) throw new TypeError('Cannot write signal path')
    }

    let current: unknown = root
    let node = this.rootPath
    // Attach copied or newly built containers only after the leaf write succeeds.
    let attach: { parent: object; child: PathNode }[] | undefined
    let container: object
    for (const key of token.path) {
      if (!isObjectLike(current)) {
        container = containerFor(key)
      } else if (copyPath) {
        container = Object.defineProperties(
          Array.isArray(current) ? [] : Object.create(Object.getPrototypeOf(current)),
          Object.getOwnPropertyDescriptors(current),
        )
        if (!Object.isExtensible(current)) Object.preventExtensions(container)
      } else {
        container = current
      }
      if (!copyPath) ancestors.push(container)
      if (container !== current && node.exact !== undefined) (newContainers ??= []).push(node)
      // A disposed handle no longer retains its path nodes.
      const child = node.children.get(key) ?? (this.resolvePath([...node.path, key]) as PathNode)
      const existing = Reflect.get(container, key)
      if (node.path.length + 1 === token.path.length) {
        previous = existing
        if (Object.is(previous, value) && Object.hasOwn(container, key)) return
        writeKey(container, child, value)
        break
      }
      if (copyPath || !isObjectLike(existing)) (attach ??= []).push({ parent: container, child })
      current = existing
      node = child
    }
    let next = container!
    if (attach)
      for (let i = attach.length - 1; i >= 0; i--) {
        const { parent, child } = attach[i]!
        writeKey(parent, child, next)
        if (!copyPath) {
          for (const prefix of this.aliasPaths(parent) ?? []) {
            const alias = prefix.children.get(child.key)
            if (alias?.exact !== undefined) (newContainers ??= []).push(alias)
          }
        }
        next = parent
      }
    if (equals || !isObjectLike(root)) {
      let equal = false
      try {
        if (equals) {
          equal =
            equals === Object.is
              ? Object.is(root, next)
              : this.runtime.untrack(() => equals(root, next as T))
        }
      } catch {}
      if (this.objects && copyPath) {
        this.bind(token.parent!, container!)
        for (const { parent, child } of attach ?? []) this.bind(child.parent!, parent)
        if (equal) this.refreshBindings(token, value)
      }
      this.replaceCachedValue(next as T)
      if (equal) return
    }
    this.notifyPath(token, previous, value, extraTokens, newContainers, ancestors)
  }

  updatePath(path: SignalPath, updater: (currentAtPath: unknown) => unknown): void {
    const token = this.resolvePath(path)
    this.setPath(token, updater(this.peekPath(token)))
  }

  mutatePath(path: SignalPath, mutator: (currentAtPath: unknown) => void): void {
    const token = this.resolvePath(path) as PathNode
    const ancestors: unknown[] = []
    const value = getAtPath(this.readCachedValue(), token.path, 0, ancestors)
    try {
      mutator(value)
    } finally {
      this.notifyPath(
        token,
        value,
        value,
        [...(this.aliasPaths(value) ?? [])],
        undefined,
        ancestors,
      )
    }
  }

  /** Snapshot only observed paths, never the array or an ancestor container. */
  mutateObservedPath<R>(
    path: SignalPath,
    mutate: () => R,
    currentAtPath = this.peekPath(path),
    ancestors?: readonly unknown[],
  ): R {
    if (this.disposed) return mutate()
    const token = this.resolvePath(path) as PathNode
    const prefixes = new Set([token, ...(this.aliasPaths(currentAtPath) ?? [])])
    const observed = new Set<PathNode>()
    const collect = (node: PathNode): boolean => {
      let active = [node.exact, node.descendants].some(
        id => id !== undefined && this.runtime.graph.subscriberCount(id) > 0,
      )
      for (const child of node.children.values()) if (collect(child)) active = true
      if (active) observed.add(node)
      return active
    }
    for (const prefix of prefixes) collect(prefix)

    const snapshot = (bind: boolean) => {
      const values = new Map<PathNode, unknown>()
      const visit = (node: PathNode, value: unknown): void => {
        if (values.has(node)) return
        values.set(node, value)
        if (bind) this.bind(node, value)
        for (const child of node.children.values()) {
          if (observed.has(child)) visit(child, getAtPath(value, [child.key]))
        }
      }
      for (const prefix of prefixes) if (observed.has(prefix)) visit(prefix, currentAtPath)
      return values
    }
    const before = snapshot(false)
    try {
      return mutate()
    } finally {
      const after = snapshot(true)
      const nodes = new Set<ReactiveNodeId>()
      for (const prefix of prefixes) {
        const changed = (node: PathNode): boolean =>
          node.path.length <= prefix.path.length || !Object.is(before.get(node), after.get(node))
        for (const id of this.affectedNodes(prefix, changed)) nodes.add(id)
      }
      for (const ancestor of ancestors ?? []) {
        for (const prefix of this.aliasPaths(ancestor) ?? [])
          this.addDescendantObservers(prefix, nodes)
      }
      notifySignalDependencies(this.kernel, nodes, {
        key: token.key,
        path: token.path,
        target: this,
        type: 'set',
        oldValue: currentAtPath,
        newValue: currentAtPath,
      })
    }
  }
}

export const createSignal = <T>(
  runtime: ReactiveEffectRuntime,
  initial: T,
  options?: SignalOptions<T> | null,
): SignalHandle<T> => new SignalHandle(runtime, initial, options ?? {})
