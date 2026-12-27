import { describe, expect, it } from 'vitest'

import { generateSequence, replaySequence, type Sequence } from './correctness-model'

describe('correctness model', () => {
  it.each([1227, 2601, 6006])('replays seed %i from JSON and any failure prefix', seed => {
    const sequence = generateSequence(seed)
    const { steps } = sequence
    expect(sequence).toMatchObject({ version: 'lcg32-v1', seed })
    expect(steps).toHaveLength(32)
    expect(steps.map(s => s.step)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1))
    expect(new Set(steps.map(s => s.operation.kind))).toEqual(
      new Set(['set', 'replace', 'insert', 'remove', 'update', 'batch', 'stop']),
    )
    const json = JSON.stringify(sequence)
    const records = replaySequence(sequence)
    expect(JSON.stringify(generateSequence(seed))).toBe(json)
    expect(replaySequence(JSON.parse(json))).toEqual(records)
    for (let length = 0; length <= steps.length; length++) {
      const prefix = { ...sequence, steps: steps.slice(0, length) }
      expect(replaySequence(JSON.parse(JSON.stringify(prefix)))).toEqual(records.slice(0, length))
    }
    expect(JSON.stringify(sequence)).toBe(json)
    expect(records[0]).toMatchObject({
      step: 1,
      state: { count: 2, profile: { score: 3 }, items: [4] },
      total: 9,
      notifications: 1,
    })
    const finalTotals: Record<number, number> = {
      1227: 78 + 30 + 58,
      2601: 72 + 49 + 20 + 49 + 83 + 94,
      6006: 66 + 16 + 81 + 68,
    }
    expect(records[31]).toMatchObject({
      step: 32,
      total: finalTotals[seed],
      notifications: 23,
      active: false,
    })
    const stopped = records.findIndex(record => !record.active)
    expect(records.slice(stopped + 1).some(record => record.total !== records[stopped].total)).toBe(
      true,
    )
    for (const record of records.slice(stopped))
      expect(record.notifications).toBe(records[stopped].notifications)
  })

  it('rejects invalid static indices instead of letting splice clamp them', () => {
    const sequence = generateSequence(1227)
    expect(() =>
      replaySequence({
        ...sequence,
        steps: [{ step: 1, operation: { kind: 'remove', index: -1 } }],
      }),
    ).toThrow(RangeError)
  })

  it('varies the operations across seeds', () => {
    const streams = [1227, 2601, 6006].map(seed => JSON.stringify(generateSequence(seed).steps))
    expect(new Set(streams).size).toBe(3)
  })

  it('observes only committed totals and continues evaluating after stop', () => {
    const sequence: Sequence = {
      version: 'lcg32-v1',
      seed: 0,
      initial: { count: 1, profile: { score: 2 }, items: [3] },
      steps: [
        { step: 1, operation: { kind: 'insert', index: 0, value: 4 } },
        {
          step: 2,
          operation: {
            kind: 'batch',
            writes: [
              { kind: 'set', value: 5 },
              { kind: 'replace', value: 6 },
            ],
          },
        },
        {
          step: 3,
          operation: {
            kind: 'batch',
            writes: [
              { kind: 'update', index: 1, value: 7 },
              { kind: 'remove', index: 0 },
            ],
          },
        },
        { step: 4, operation: { kind: 'stop' } },
        { step: 5, operation: { kind: 'set', value: 0 } },
      ],
    }
    const records = replaySequence(sequence)
    expect(records.map(r => [r.phase, r.total, r.notifications, r.active])).toEqual([
      ['operation', 10, 1, true],
      ['commit', 18, 2, true],
      ['commit', 18, 2, true],
      ['operation', 18, 2, false],
      ['operation', 13, 2, false],
    ])
    expect(records[0].state).toEqual({ count: 1, profile: { score: 2 }, items: [4, 3] })
    expect(records[4].state).toEqual({ count: 0, profile: { score: 6 }, items: [7] })
    sequence.initial.items.push(99)
    sequence.initial.profile.score = 99
    expect(records[0].state).toEqual({ count: 1, profile: { score: 2 }, items: [4, 3] })
  })
})
