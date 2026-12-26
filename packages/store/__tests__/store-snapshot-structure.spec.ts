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
