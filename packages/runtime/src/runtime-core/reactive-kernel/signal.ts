import type { ReactiveNodeId } from './graph.js'
import type { ReactiveRuntimeServices as ReactiveEffectRuntime } from './runtime-services.js'
import { SignalBase, scalarBridge, type SignalOptions } from './signal-base.js'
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
export const getAtPath = (root: unknown, path: readonly PropertyKey[], start = 0): unknown => {
  let current = root
  for (let index = start; index < path.length; index++) {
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
// Compare the traversal as well as its result: a null intermediate is observably
// different from a valid chain whose last property is undefined.
const pathValuesDiffer = (previous: any, next: any, path: readonly PropertyKey[]): boolean => {
  for (const key of path) {
    if (Object.is(previous, next)) return false
    if (previous == null || next == null) return true
    try {
      previous = previous[key]
      next = next[key]
    } catch {
      return true
    }
  }
  return !Object.is(previous, next)
}

const isArrayIndexKey = (key: PropertyKey): key is string => {
  if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key)) return false
  const index = Number(key)
  return index >= 0 && index < 0xffff_ffff
}

const containerFor = (key: PropertyKey): object => (isArrayIndexKey(key) ? [] : {})

export class SignalHandle<T> extends SignalBase<T> {
  override set(next: T): void {
    this.write(next)
  }
  protected write(next: T): void {
    super.set(next)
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
    private readonly options: SignalOptions<T> = {},
    node = runtime.graph.createDependencyNode(),
    id = runtime.allocateSignalId(),
  ) {
    super(runtime.storage, initial, options, node, id)
  }

  #pathRoot?: PathNode
  get #rootPath(): PathNode {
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
    let current = this.#rootPath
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

  getPath(path: SignalPath): unknown {
    this.beforeRead()
    const token = this.resolvePath(path) as PathNode
    this.trackPath(token)
    return getAtPath(this.readCachedValue(), token.path)
  }

  trackPath(path: SignalPath, includeDescendantChanges = false): void {
    if (this.disposed || this.runtime.currentEffectId === undefined) return
    const token = this.resolvePath(path) as PathNode
    if (token === this.#rootPath) {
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

  setPath(path: SignalPath, value: unknown): void {
    this.writePath(path, value)
  }

  protected writePath(path: SignalPath, value: unknown, replaceRoot?: (next: T) => void): void {
    const token = this.resolvePath(path) as PathNode
    if (token === this.#rootPath) {
      this.set(value as T)
      return
    }
    const root = this.peek()
    const equals = this.options.equals
    const copyPath = !!equals || !!replaceRoot
    let extraTokens: PathNode[] | undefined
    let newContainers: PathNode[] | undefined
    let previous: unknown

    const writeKey = (parent: object, child: PathNode, next: unknown): void => {
      const oldLength = Array.isArray(parent) ? parent.length : undefined
      // Keep only observed own indices: a hole inside the truncated range stays a hole.
      let indices: PathNode[] | undefined
      if (
        oldLength !== undefined &&
        child.key === 'length' &&
        !(typeof next === 'number' && next >= oldLength)
      ) {
        for (const index of child.parent!.children.values()) {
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
        const length = child.parent!.children.get('length')
        if (length && length !== token) (extraTokens ??= []).push(length)
        if (indices)
          for (const index of indices) {
            if (Number(index.key) >= parent.length) (extraTokens ??= []).push(index)
          }
        // A non-configurable index can stop native truncation after higher indices were removed.
        if (!written && !copyPath) this.#notifyPath(token, previous, parent.length, extraTokens)
      }
      if (!written) throw new TypeError('Cannot write signal path')
    }

    let current: unknown = root
    let node = this.#rootPath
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
        next = parent
      }
    if (replaceRoot) {
      replaceRoot(next as T)
      return
    }
    if (equals || !isObjectLike(root)) {
      let equal = false
      try {
        equal = equals?.(root, next as T) ?? false
      } catch {}
      this.replaceCachedValue(next as T)
      if (equal) return
    }
    this.#notifyPath(token, previous, value, extraTokens, newContainers)
  }

  updatePath(path: SignalPath, updater: (currentAtPath: unknown) => unknown): void {
    const token = this.resolvePath(path)
    this.setPath(token, updater(this.peekPath(token)))
  }

  mutatePath(path: SignalPath, mutator: (currentAtPath: unknown) => void): void {
    const token = this.resolvePath(path) as PathNode
    const value = getAtPath(this.readCachedValue(), token.path)
    try {
      mutator(value)
    } finally {
      this.#notifyPath(token, value, value)
    }
  }

  /** Snapshot only observed paths, never the array or an ancestor container. */
  mutateObservedPath<R>(path: SignalPath, mutate: () => R, currentAtPath = this.peekPath(path)): R {
    if (this.disposed) return mutate()
    const token = this.resolvePath(path) as PathNode
    const before = new Map<readonly PropertyKey[], unknown>()
    const collect = (node: PathNode): void => {
      if (node.exact !== undefined || node.descendants !== undefined)
        before.set(node.path, getAtPath(currentAtPath, node.path, token.path.length))
      for (const child of node.children.values()) collect(child)
    }
    collect(token)
    try {
      return mutate()
    } finally {
      const changed = (path: readonly PropertyKey[]): boolean => {
        // Descendant subscriptions observe in-place collection mutations as well.
        if (path.length <= token.path.length) return true
        return !Object.is(before.get(path), getAtPath(currentAtPath, path, token.path.length))
      }
      this.runtime.triggerDependencies(this.#affectedNodes(token, changed), {
        key: token.key,
        path: token.path,
        target: this,
        type: 'set',
        oldValue: before.get(token.path),
        newValue: currentAtPath,
      })
      scalarBridge.__rue_s__?.(this, true)
    }
  }

  /** Notify a native compiler write without re-evaluating its captured reference. */
  notifyPathMutation(path: SignalPath, oldValue: unknown, newValue: unknown): void {
    this.#notifyPath(this.resolvePath(path) as PathNode, oldValue, newValue)
  }

  triggerPath(path: SignalPath): void {
    const token = this.resolvePath(path) as PathNode
    const value = getAtPath(this.readCachedValue(), token.path)
    this.#notifyPath(token, value, value)
  }

  #notifyPath(
    token: PathNode,
    oldValue: unknown,
    newValue: unknown,
    extraTokens?: readonly PathNode[],
    newContainers?: readonly PathNode[],
  ): void {
    if (!this.disposed) {
      this.runtime.triggerDependencies(
        this.#affectedNodes(token, undefined, extraTokens, newContainers),
        {
          key: token.key,
          newValue,
          oldValue,
          path: token.path,
          target: this,
          type: 'set',
        },
      )
      scalarBridge.__rue_s__?.(this, true)
    }
  }

  dispose(): void {
    if (this.disposed) return
    super.dispose()
    const release = (node: PathNode): void => {
      if (node.exact !== undefined) this.runtime.removeReactiveNode(node.exact)
      if (node.descendants !== undefined) this.runtime.removeReactiveNode(node.descendants)
      node.exact = node.descendants = undefined
      for (const child of node.children.values()) release(child)
      node.children.clear()
    }
    if (this.#pathRoot) release(this.#pathRoot)
    this.#parsedPaths?.clear()
    this.#pathNodeCount = 0
  }

  protected override notify(oldValue: T, newValue: T): void {
    this.runtime.triggerDependencies(
      this.#affectedNodes(
        this.#pathRoot,
        oldValue !== newValue ? path => pathValuesDiffer(oldValue, newValue, path) : undefined,
      ),
      {
        key: 'value',
        newValue,
        oldValue,
        path: [],
        target: this,
        type: 'set',
      },
    )
    scalarBridge.__rue_s__?.(this, true)
  }
  #affectedNodes(
    changed = this.#pathRoot,
    valueChanged?: (path: readonly PropertyKey[]) => boolean,
    extraTokens?: readonly PathNode[],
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
      } else if (valueChanged === undefined || valueChanged(token.path)) nodes.push(id)
    }
    const visit = (token: PathNode): void => {
      add(token, 'exact')
      add(token, 'descendants')
      for (const child of token.children.values()) visit(child)
    }
    if (newContainers) for (const container of newContainers) add(container, 'exact')
    visit(changed)
    if (extraTokens !== undefined) {
      for (const extra of extraTokens) visit(extra)
    }
    for (let parent = changed.parent; parent; parent = parent.parent) add(parent, 'descendants')
    return nodes
  }
}
export const createSignal = <T>(
  runtime: ReactiveEffectRuntime,
  initial: T,
  options?: SignalOptions<T> | null,
): SignalHandle<T> => new SignalHandle(runtime, initial, options ?? {})
