import { effect, onOwnerCleanup, untrack } from './runtime-core/compiled'
import { applyDOMRef, cleanupDOMPropLifecycle, patchDOMProps } from './dom/props'

type SpreadValue = Record<string, unknown> | null | undefined

type LegacySpreadRecord = {
  keys: string[]
  values: Record<string, unknown>
  source?: object
  signature: string
}

type LegacySpreadState = {
  cursor: number
  resetScheduled: boolean
  merged: Record<string, unknown>
  records: LegacySpreadRecord[]
  sources: WeakMap<object, LegacySpreadRecord>
}

const legacySpreadStates = new WeakMap<Element, LegacySpreadState>()

const spreadSignature = (keys: string[]) => keys.slice().sort().join('\u0000')

const mergeSpreadRecords = (records: LegacySpreadRecord[]) => {
  const merged: Record<string, unknown> = {}
  for (const record of records) Object.assign(merged, record.values)
  return merged
}

const createSpreadSources = (records: LegacySpreadRecord[]) => {
  const sources = new WeakMap<object, LegacySpreadRecord>()
  for (const record of records) if (record.source) sources.set(record.source, record)
  return sources
}

const getLegacySpreadState = (element: Element) => {
  let state = legacySpreadStates.get(element)
  if (!state) {
    state = {
      cursor: 0,
      resetScheduled: false,
      merged: {},
      records: [],
      sources: new WeakMap(),
    }
    legacySpreadStates.set(element, state)
  }

  if (!state.resetScheduled) {
    state.resetScheduled = true
    queueMicrotask(() => {
      if (state!.cursor < state!.records.length) {
        state!.records = state!.records.slice(0, state!.cursor)
        state!.sources = createSpreadSources(state!.records)
        const next = mergeSpreadRecords(state!.records)
        patchDOMProps(element, next, state!.merged)
        state!.merged = next
      }
      state!.cursor = 0
      state!.resetScheduled = false
    })
  }
  return state
}

const resolveLegacySpreadRecord = (
  state: LegacySpreadState,
  source: Record<string, unknown>,
  keys: string[],
) => {
  const sourceObject = source && typeof source === 'object' ? source : undefined
  const signature = spreadSignature(keys)
  let record = sourceObject ? state.sources.get(sourceObject) : undefined

  if (!record && state.cursor >= state.records.length) {
    record = { keys: [], values: {}, source: sourceObject, signature }
    state.records.push(record)
  }
  if (!record) {
    const matches = state.records.filter(candidate => candidate.signature === signature)
    if (matches.length === 1) record = matches[0]
  }
  record ??= state.records[state.cursor]
  if (!record) {
    record = { keys: [], values: {}, source: sourceObject, signature }
    state.records.push(record)
  }
  if (sourceObject) {
    record.source = sourceObject
    state.sources.set(sourceObject, record)
  }
  state.cursor += 1
  return record
}

type CompiledSpreadEntry = {
  values: Record<string, unknown>
}

type CompiledSpreadState = {
  binding?: { target: unknown; release?: () => void }
  entries: CompiledSpreadEntry[]
  merged: Record<string, unknown>
}

const updateSpreadRef = (element: Element, state: CompiledSpreadState, target: unknown) => {
  const previous = state.binding
  if (Object.is(previous?.target, target)) return
  const binding: CompiledSpreadState['binding'] = target == null ? undefined : { target }
  state.binding = binding
  untrack(() => {
    try {
      previous?.release?.()
      if (!binding || state.binding !== binding) return
      const cleanup = applyDOMRef(target, element)
      const release =
        typeof cleanup === 'function' ? () => cleanup() : () => applyDOMRef(target, null)
      // A user callback can synchronously dispose or replace its own binding.
      if (state.binding === binding) binding.release = release
      else release()
    } catch (error) {
      if (state.binding === binding) state.binding = undefined
      throw error
    }
  })
}

const compiledSpreadStates = new WeakMap<Element, CompiledSpreadState>()

const normalizeSpreadKey = (key: string): string =>
  key === 'class' ? 'className' : key === 'for' ? 'htmlFor' : key

const createExcludedSet = (excluded: readonly string[]): Set<string> => {
  const set = new Set<string>()
  for (const key of excluded) {
    set.add(key)
    set.add(normalizeSpreadKey(key))
  }
  return set
}

const collectNormalizedSpread = (
  source: SpreadValue,
  excludedKeys: Set<string>,
  base?: SpreadValue,
): Record<string, unknown> => {
  const next: Record<string, unknown> = {}
  const applyLayer = (layer: SpreadValue) => {
    if (!layer || typeof layer !== 'object') return
    for (const key of Object.keys(layer)) {
      if (key === 'key' || excludedKeys.has(key)) continue
      const normalized = normalizeSpreadKey(key)
      if (excludedKeys.has(normalized)) continue
      next[normalized] = layer[key]
    }
  }
  applyLayer(base)
  applyLayer(source)
  return next
}

const mergeCompiledSpreadEntries = (entries: CompiledSpreadEntry[]): Record<string, unknown> => {
  const merged: Record<string, unknown> = {}
  for (const entry of entries) Object.assign(merged, entry.values)
  return merged
}

/** Compatibility spread entry; incremental state lives beside the compiled binding lifecycle. */
export const spreadAttributes = (
  element: Element,
  props: SpreadValue,
  excludedKeys: readonly string[] = [],
): void => {
  const next = props && typeof props === 'object' ? props : {}
  const state = getLegacySpreadState(element)
  const excluded = excludedKeys.length > 0 ? createExcludedSet(excludedKeys) : undefined
  const normalized = collectNormalizedSpread(next, excluded ?? new Set())
  const keys = Object.keys(normalized)
  const record = resolveLegacySpreadRecord(state, next, keys)
  record.keys = keys
  record.values = normalized
  record.signature = spreadSignature(keys)

  const merged = mergeSpreadRecords(state.records)
  patchDOMProps(element, merged, state.merged)
  state.merged = merged
}

/** Apply a compiler-owned native spread binding without a generic DOM adapter. */
export const _$compiledSpreadAttributes = (
  element: Element,
  sourceOrRead: SpreadValue | (() => SpreadValue),
  excluded: readonly string[] = [],
  base?: SpreadValue,
): (() => void) => {
  const excludedKeys = createExcludedSet(excluded)
  let state = compiledSpreadStates.get(element)
  if (!state) {
    state = { entries: [], merged: {} }
    compiledSpreadStates.set(element, state)
  }
  const entry: CompiledSpreadEntry = { values: {} }
  state.entries.push(entry)

  const sync = () => {
    const merged = mergeCompiledSpreadEntries(state!.entries)
    const ref = merged.ref
    if ('ref' in merged) delete merged.ref
    patchDOMProps(element, merged, state!.merged)
    state!.merged = merged
    updateSpreadRef(element, state!, ref)
  }

  const apply = () => {
    const source = typeof sourceOrRead === 'function' ? sourceOrRead() : sourceOrRead
    entry.values = collectNormalizedSpread(source, excludedKeys, base)
    sync()
  }
  let stop: ReturnType<typeof effect> | undefined
  let disposed = false

  onOwnerCleanup(() => {
    disposed = true
    stop?.dispose()
    const index = state!.entries.indexOf(entry)
    if (index !== -1) state!.entries.splice(index, 1)
    if (state!.entries.length === 0) {
      for (const [key, value] of Object.entries(state!.merged)) {
        cleanupDOMPropLifecycle(element, key, value)
      }
      compiledSpreadStates.delete(element)
      updateSpreadRef(element, state!, undefined)
      return
    }
    sync()
  })
  stop = effect(apply)
  if (disposed) stop.dispose()
  return apply
}
