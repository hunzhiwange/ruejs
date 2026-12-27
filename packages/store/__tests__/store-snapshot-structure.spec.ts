import { afterEach, expect, it } from 'vitest'
import { createStore, defineStore, type StateTree } from '../src'

let root: ReturnType<typeof createStore>
afterEach(() => root.dispose())

it('preserves sparse and cyclic arrays through reset, callback patch and subscription', () => {
  root = createStore()
  const slots: string[] = []
  slots.length = 5
  slots[2] = 'C'
  const nested: unknown[] = []
  nested.length = 6
  nested[1] = undefined
  nested[2] = slots
  nested[3] = slots
  nested[4] = nested
  const empty: unknown[] = []
  empty.length = 4
  const state = () => ({ slots, nested, empty, count: 0 })
  const store = defineStore('arrays', { state })(root)

  function checkArrays(value: StateTree) {
    expect(value.slots.length).toBe(5)
    expect(Object.keys(value.slots)).toEqual(['2'])
    expect(value.slots[2]).toBe('C')
    expect(value.empty.length).toBe(4)
    expect(Object.keys(value.empty)).toEqual([])
    expect(value.nested.length).toBe(6)
    expect(Object.keys(value.nested)).toEqual(['1', '2', '3', '4'])
    expect(value.nested[1]).toBeUndefined()
    expect(value.nested[2]).toBe(value.slots)
    expect(value.nested[3]).toBe(value.slots)
    expect(value.nested[4]).toBe(value.nested)
  }

  store.slots = []
  store.$reset()
  checkArrays(store.$state)
  store.$patch(draft => {
    draft.count++
  })
  expect(store.count).toBe(1)
  checkArrays(store.$state)
  let snapshot!: StateTree
  store.$subscribe(
    (_, value) => {
      snapshot = value
    },
    { immediate: true },
  )
  checkArrays(snapshot)
  expect(snapshot.slots).not.toBe(store.slots)
})

it('preserves Date aliases within each snapshot and isolates the initial template', () => {
  root = createStore()
  const date = new Date(123)
  const store = defineStore('dates', { state: () => ({ first: date, second: date }) })(root)
  const snapshots: { first: Date; second: Date }[] = []
  for (let i = 0; i < 2; i++) {
    store.$subscribe((_, value) => snapshots.push({ first: value.first, second: value.second }), {
      immediate: true,
    })
  }
  const [first, second] = snapshots
  expect(first.first).toBe(first.second)
  expect(second.first).toBe(second.second)
  expect(first.first).not.toBe(second.first)
  expect(first.first).not.toBe(date)
  expect(first.first.getTime()).toBe(123)
  first.first.setTime(456)
  expect(second.first.getTime()).toBe(123)
  expect(store.first.getTime()).toBe(123)
  date.setTime(789)
  store.$reset()
  expect(store.first).toBe(store.second)
  expect(store.first).not.toBe(date)
  expect(store.first.getTime()).toBe(123)
})

it('round 6 T07–T09 keeps overlapping views linked within each isolated snapshot', () => {
  root = createStore()
  const buffer = new ArrayBuffer(12)
  const bytes = new Uint8Array(buffer, 2, 4)
  bytes[0] = 5
  const view = new DataView(buffer, 1, 5)
  const words = new Uint16Array(buffer, 2, 2)
  const store = defineStore('views', {
    state: () => ({ bytes, again: bytes, view, words, buffer, count: 0 }),
  })(root)

  function checkViews(copy: StateTree) {
    expect(copy.buffer).not.toBe(buffer)
    expect(copy.bytes).toBe(copy.again)
    expect(copy.bytes.buffer).toBe(copy.buffer)
    expect(copy.view.buffer).toBe(copy.buffer)
    expect(copy.words.buffer).toBe(copy.buffer)
    expect([copy.bytes.byteOffset, copy.bytes.length]).toEqual([2, 4])
    expect([copy.view.byteOffset, copy.view.byteLength]).toEqual([1, 5])
    expect([copy.words.byteOffset, copy.words.length]).toEqual([2, 2])
    expect(copy.bytes[0]).toBe(5)
    copy.bytes[0] = 9
    expect(copy.view.getUint8(1)).toBe(9)
    expect(bytes[0]).toBe(5)
  }

  store.$patch(draft => {
    draft.count++
  })
  checkViews(store.$state)
  store.$reset()
  checkViews(store.$state)
  store.$reset()
  const snapshots: StateTree[] = []
  for (let i = 0; i < 2; i++) {
    store.$subscribe((_, copy) => snapshots.push(copy), { immediate: true })
  }
  checkViews(snapshots[0])
  snapshots[0].view.setUint8(1, 18)
  expect(snapshots[0].bytes[0]).toBe(18)
  expect(snapshots[1].bytes[0]).toBe(5)
  expect(store.bytes[0]).toBe(5)
})

it('round 6 T10–T12 preserves aliases and Map keys through callback patches', () => {
  root = createStore()
  const link = new URL('https://example.org/')
  const date = new Date(123)
  const obj = { n: 1 }
  const params = new URLSearchParams('a=1')
  const pattern = /x/g
  pattern.lastIndex = 2
  const map = new Map<object, number>([
    [link, 8],
    [date, 7],
    [params, 6],
    [pattern, 5],
  ])
  const store = defineStore('keys', {
    state: () => ({ link, date, params, pattern, map, obj, alias: obj, count: 0 }),
  })(root)
  store.$patch(draft => {
    draft.count++
  })
  expect(store.obj).toBe(store.alias)
  expect(store.obj).not.toBe(obj)
  expect(store.link).not.toBe(link)
  expect(store.map.get(store.link)).toBe(8)
  expect(store.map.get(store.date)).toBe(7)
  expect(store.map.get(store.params)).toBe(6)
  expect(store.map.get(store.pattern)).toBe(5)
  expect(store.pattern.lastIndex).toBe(2)
})

it('round 6 T13/T20 shares replacement values only within one deep patch', () => {
  root = createStore()
  const store = defineStore('patch', { state: () => ({ nested: { keep: true } }) })(root)
  const obj = { n: 5 }
  store.$patch({ x: obj, y: obj, nested: { z: obj }, pair: { a: obj, b: obj } })
  expect(store.x).toBe(store.y)
  expect(store.x).not.toBe(obj)
  expect(store.nested.keep).toBe(true)
  expect(store.nested.z).toBe(store.x)
  expect(store.pair.a).toBe(store.pair.b)
  expect(store.pair.a).toBe(store.x)
  store.$patch({ other: obj })
  store.x.n = 9
  expect(store.other.n).toBe(5)
  expect(obj.n).toBe(5)
})
