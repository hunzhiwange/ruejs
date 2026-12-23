import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { verifyOutcome } from '../control-outcomes.mjs'

const expectations = JSON.parse(readFileSync('scripts/control-expectations.json', 'utf8'))

describe('static control outcomes', () => {
  it('rejects an unrelated mutation or a wrong value even after the expected callback', () => {
    const increment = expectations['/examples/use-state-counter']['6']
    const check = (delta: unknown[]) =>
      verifyOutcome(increment, { calls: ['click'], trace: ['click'], delta }).ok
    expect(check([['div.text', 0, '0', '1']])).toBe(true)
    expect(check([])).toBe(false)
    expect(check([['div.text', 0, '0', '2']])).toBe(false)
    expect(check([['div.text', 1, '0', '1']])).toBe(false)
    expect(check([['button.classes', 0, '', 'btn-primary']])).toBe(false)
  })

  it('rejects an extra removal even when all requested changes are present', () => {
    const close = expectations['/design/alert']['22']
    expect(verifyOutcome(close, { delta: close[3] }).ok).toBe(true)
    expect(
      verifyOutcome(close, { delta: [...close[3], ['div.text', 2, ['other alert'], []]] }).ok,
    ).toBe(false)
  })

  it('requires a declared stable state and rejects side effects on a neighbour', () => {
    const npm = expectations['/']['0']
    const input = { initial: npm[3], final: npm[3], delta: [] }
    expect(verifyOutcome(npm, input).ok).toBe(true)
    expect(verifyOutcome(npm, { ...input, final: null }).ok).toBe(false)
    expect(verifyOutcome(npm, { ...input, delta: [['span.text', 0, 'a', 'b']] }).ok).toBe(false)
  })

  it('never accepts undeclared behaviour or an empty update', () => {
    const rows = Object.values(expectations).flatMap(group =>
      Object.values(group as Record<string, unknown[]>),
    )
    expect(rows.length).toBe(2756)
    for (const row of rows) {
      if (row[2] === 'update') expect(row[3]).not.toHaveLength(0)
    }
    expect(verifyOutcome(['button', '', 'unknown', null], { delta: [] }).ok).toBe(false)
  })
})
