export interface ModelState {
  count: number
  profile: { score: number }
  items: number[]
}

type Write =
  | { kind: 'set'; value: number }
  | { kind: 'replace'; value: number }
  | { kind: 'insert' | 'update'; index: number; value: number }
  | { kind: 'remove'; index: number }

export type Operation = Write | { kind: 'batch'; writes: Write[] } | { kind: 'stop' }

export interface Sequence {
  version: 'lcg32-v1'
  seed: number
  initial: ModelState
  steps: { step: number; operation: Operation }[]
}

export function generateSequence(seed: number): Sequence {
  let cursor = seed >>> 0
  function next(limit: number) {
    cursor = (Math.imul(cursor, 1664525) + 1013904223) >>> 0
    return Math.floor((cursor / 0x100000000) * limit)
  }

  const initial = { count: 1, profile: { score: 3 }, items: [4] }
  const operations: Operation[] = [
    { kind: 'set', value: 2 },
    { kind: 'replace', value: 5 },
    { kind: 'insert', index: 1, value: 6 },
    { kind: 'update', index: 0, value: 7 },
    { kind: 'remove', index: 1 },
    {
      kind: 'batch',
      writes: [
        { kind: 'set', value: 8 },
        { kind: 'replace', value: 9 },
      ],
    },
  ]

  // The prefix restores the initial length. Track it even between writes in a batch.
  let length = initial.items.length
  function write(): Write {
    const value = next(100)
    switch (next(length === 0 ? 3 : 5)) {
      case 0:
        return { kind: 'set', value }
      case 1:
        return { kind: 'replace', value }
      case 2: {
        const index = next(length + 1)
        length++
        return { kind: 'insert', index, value }
      }
      case 3:
        return { kind: 'update', index: next(length), value }
      default: {
        const index = next(length)
        length--
        return { kind: 'remove', index }
      }
    }
  }
  while (operations.length < 23)
    operations.push(next(4) === 0 ? { kind: 'batch', writes: [write(), write()] } : write())
  operations.push({ kind: 'stop' }, { kind: 'set', value: 100 })
  while (operations.length < 32) operations.push(write())
  return {
    version: 'lcg32-v1',
    seed,
    initial,
    steps: operations.map((operation, i) => ({ step: i + 1, operation })),
  }
}

function applyWrite(state: ModelState, write: Write) {
  if (write.kind === 'set') state.count = write.value
  else if (write.kind === 'replace') state.profile = { score: write.value }
  else {
    const { index } = write
    const limit = state.items.length + (write.kind === 'insert' ? 1 : 0)
    if (!Number.isInteger(index) || index < 0 || index >= limit)
      throw new RangeError(`Invalid ${write.kind} index ${index}`)
    if (write.kind === 'insert') state.items.splice(index, 0, write.value)
    else if (write.kind === 'remove') state.items.splice(index, 1)
    else state.items[index] = write.value
  }
}

function totalOf({ count, profile, items }: ModelState) {
  return count + profile.score + items.reduce((sum, item) => sum + item, 0)
}

// One non-immediate watch on the total, sampled once per top-level operation.
export function replaySequence({ initial, steps }: Sequence) {
  let state = initial
  let total = totalOf(state)
  let notifications = 0
  let active = true
  return steps.map(({ step, operation }) => {
    state = { count: state.count, profile: { ...state.profile }, items: [...state.items] }
    if (operation.kind === 'stop') active = false
    else if (operation.kind === 'batch') {
      for (const write of operation.writes) applyWrite(state, write)
    } else applyWrite(state, operation)

    const previous = total
    total = totalOf(state)
    if (active && total !== previous) notifications++
    const phase = operation.kind === 'batch' ? 'commit' : 'operation'
    return { step, phase, state, total, notifications, active }
  })
}
