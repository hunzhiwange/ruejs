import { expect, it } from 'vitest'
import {
  _$compiledScalarCleanup as cleanup,
  _$compiledScalarEffect as effect,
  _$compiledScalarRoot as root,
  _$compiledScalarSignal as signal,
  _$compiledScalarText as bind,
} from '../src/compiler-runtime/scalar-reactivity'

it('delivers to live siblings before reporting subscriber errors', () => {
  const value = signal(0)
  const seen: number[] = []
  const stopped: number[] = []
  const failure = new Error('subscriber')
  const first = effect(() => {
    if (value.get() === 1) {
      last.dispose()
      throw failure
    }
  })
  const second = effect(() => seen.push(value.get()))
  const last = effect(() => stopped.push(value.get()))
  expect(() => value.set(1)).toThrow(failure)
  value.set(2)
  expect(seen).toEqual([0, 1, 2])
  expect(stopped).toEqual([0])
  first.dispose()
  second.dispose()
})

it('delivers nested writes to siblings without reentering the writer', () => {
  const value = signal(0)
  const seen: number[] = []
  const observer = effect(() => seen.push(value.get()))
  let depth = 0
  let maxDepth = 0
  const writes: number[] = []
  const writer = effect(() => {
    depth++
    maxDepth = Math.max(depth, maxDepth)
    const current = value.get()
    writes.push(current)
    if (current < 3) value.set(current + 1)
    depth--
  })
  value.set(4)
  expect(writes).toEqual([0, 4])
  expect(maxDepth).toBe(1)
  expect(seen).toEqual([0, 1, 4])
  writer.dispose()
  observer.dispose()
})

it('finishes teardown and removes the node when a cleanup throws', () => {
  const value = signal(0)
  const node = document.createTextNode('')
  const host = document.createElement('div')
  const failure = new Error('cleanup')
  const block = root(() => {
    cleanup(() => {
      throw failure
    })
    bind(node, () => value.get())
    return [node, node]
  })
  block.__rue_compiled_mount(host)
  expect(host.firstChild).toBe(node)
  expect(() => block.dispose()).toThrow(failure)
  block.dispose()
  value.set(1)
  expect(host.childNodes.length).toBe(0)
  expect(node.data).toBe('0')
})

it('releases bindings and preserves setup and cleanup failures during rollback', () => {
  const value = signal(0)
  const node = document.createTextNode('')
  const setupFailure = new Error('setup')
  const cleanupFailure = new Error('cleanup')
  const block = root(() => {
    cleanup(() => {
      throw cleanupFailure
    })
    bind(node, () => value.get())
    throw setupFailure
  })
  expect(() => block.__rue_compiled_mount(null)).toThrow(
    expect.objectContaining({ errors: [setupFailure, cleanupFailure] }),
  )
  block.dispose()
  value.set(1)
  expect(node.data).toBe('0')
})
