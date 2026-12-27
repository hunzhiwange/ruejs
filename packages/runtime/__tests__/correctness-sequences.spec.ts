import { afterEach, expect, it } from 'vitest'
import { batch, computed, nextTick, setReactiveScheduling, signal, watch } from '@rue-js/rue'
import { evaluateComponent } from './compiled-component-test-utils'
import { createMountedCompiledTestComponent } from './compiler-capability-test-runtime'
import {
  generateSequence,
  replaySequence,
  type Operation,
  type Sequence,
} from './correctness-model'
import { assertObservation, observeDOM } from './correctness-observations'

const { exports: view } = evaluateComponent(`
  export function View(props) {
    return <output>{props.read()}</output>
  }
`)

type Scheduler = 'sync' | 'frame'
afterEach(() => setReactiveScheduling('frame'))

async function run(sequence: Sequence, scheduler: Scheduler, corruptAt?: number) {
  const expected = replaySequence(sequence)
  setReactiveScheduling(scheduler)
  const state = signal({ ...structuredClone(sequence.initial), unrelated: 0 })
  const total = computed(() => {
    const items = state.getPath('items') as number[]
    return (
      Number(state.getPath('count')) +
      Number(state.getPath('profile.score')) +
      items.reduce((sum, _, index) => sum + Number(state.getPath(['items', index])), 0)
    )
  })
  let notifications = 0
  const subscription = watch(
    () => total.get(),
    () => {
      notifications++
    },
  )
  let reads = 0
  let unrelated = 0
  const other = watch(
    () => {
      reads++
      return state.getPath('unrelated')
    },
    () => {
      unrelated++
    },
  )
  const host = document.createElement('div')
  let renders = 0
  const app = createMountedCompiledTestComponent(view.View, host, {
    read() {
      renders++
      const { count, profile, items } = state.get()
      return [count, profile.score, items.join(','), total.get()].join('|')
    },
  })

  function apply(op: Operation): void {
    switch (op.kind) {
      case 'set':
        return state.setPath('count', op.value)
      case 'replace':
        return state.setPath('profile', { score: op.value })
      case 'update':
        return state.setPath(['items', op.index], op.value)
      case 'insert':
      case 'remove': {
        const items = [...state.peek().items]
        if (op.kind === 'insert') items.splice(op.index, 0, op.value)
        else items.splice(op.index, 1)
        return state.setPath('items', items)
      }
      case 'batch':
        return batch(() => op.writes.forEach(apply))
      case 'stop':
        return subscription.dispose()
    }
  }

  try {
    if (scheduler === 'frame') await nextTick()
    for (const [index, { step, operation }] of sequence.steps.entries()) {
      const reference = expected[index]!
      const { count, profile, items } = reference.state
      try {
        const previous = host.textContent
        apply(operation)
        if (scheduler === 'frame' && step === 1) expect(host.textContent).toBe(previous)
        if (scheduler === 'frame') await nextTick()
        if (step === corruptAt) host.textContent = 'synthetic'
        const root = state.peek()
        assertObservation(
          {
            scenario: 'reactive-sequence',
            scheduler,
            mode: 'compiled',
            seed: sequence.seed,
            step,
            phase: reference.phase,
          },
          {
            count,
            score: profile.score,
            items,
            total: reference.total,
            text: `${count}|${profile.score}|${items.join(',')}|${reference.total}`,
            notifications: reference.notifications,
            reads: 1,
            unrelated: 0,
          },
          {
            count: root.count,
            score: root.profile.score,
            items: root.items,
            total: total.get(),
            ...observeDOM(host),
            notifications,
            reads,
            unrelated,
          },
        )
      } catch (cause) {
        const prefix = { ...sequence, steps: sequence.steps.slice(0, index + 1) }
        throw new Error(`${String(cause)}\nReplay: ${JSON.stringify(prefix)}`, { cause })
      }
    }
    app.dispose()
    subscription.dispose()
    const before = { renders, notifications }
    state.setPath('count', state.peek().count + 1)
    state.setPath('unrelated', 1)
    if (scheduler === 'frame') await nextTick()
    expect({ renders, notifications }).toEqual(before)
    expect(unrelated).toBe(1)
  } finally {
    app.dispose()
    subscription.dispose()
    other.dispose()
    total.dispose()
    state.dispose()
  }
}

for (const scheduler of ['sync', 'frame'] as const) {
  it.each([1227, 2601, 6006])(`reactive sequence ${scheduler} seed %i`, async seed => {
    const sequence = generateSequence(seed)
    expect(sequence.steps).toHaveLength(32)
    await run(sequence, scheduler)
  })
}

it('replays the first mismatching commit from the reported static prefix', async () => {
  const sequence = generateSequence(1227)
  const failure = await run(sequence, 'sync', 6).catch((error: Error) => error)
  if (!failure) throw new Error('Expected a DOM mismatch')
  const [detail, json] = failure.message.split('\nReplay: ')
  expect(detail).toContain('"step":6')
  expect(detail).toContain('"field":"text"')
  expect(detail).toContain('"phase":"commit"')
  const prefix: Sequence = JSON.parse(json!)
  expect(prefix).toEqual({ ...sequence, steps: sequence.steps.slice(0, 6) })
  await run(prefix, 'sync')
  await expect(run(prefix, 'sync', 6)).rejects.toThrow(failure.message)
})
