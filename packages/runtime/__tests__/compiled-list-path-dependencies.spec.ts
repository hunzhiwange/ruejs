// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { nextTick } from '../src'
import {
  _$compiledPath,
  _$compiledReadPath,
  _$compiledRenderEffect,
  _$compiledStateSignal,
  _$compiledStateRoot,
  _$compiledStateMember,
  _$compiledStateMutator,
} from '../src/runtime-core/compiled'
import {
  _$mountCompiledKeyedSingleRowDirect,
  _$reconcileKeyed,
  type CompactCompiledKeyedMount,
  type CompactCompiledKeyedRow,
} from '../src/compiled-keyed-list'

it.each(['leaf', 'index'])('refreshes keyed rows after a %s write', async write => {
  type Row = { id: number; name: string }
  const state = _$compiledStateSignal<unknown>({
    rows: [
      { id: 1, name: 'A' },
      { id: 2, name: 'B' },
    ],
    other: 0,
  })
  const rowsPath = _$compiledPath(['rows'], [false])
  const namePath = _$compiledPath(['rows', '0', 'name'], [false, false, false])
  const list = document.createElement('ul')
  const text = document.createElement('b')
  const mount: CompactCompiledKeyedMount<Row> = (row, _index, target) => {
    const node = document.createElement('li')
    node.textContent = row.name
    return _$mountCompiledKeyedSingleRowDirect<Row>(
      () => [node, node],
      next => {
        node.textContent = next.name
      },
      undefined,
      target,
    )
  }
  let rows: CompactCompiledKeyedRow<Row, number>[] = []
  let runs = 0
  const listEffect = _$compiledRenderEffect(() => {
    runs++
    const items: Row[] = _$compiledReadPath(state, rowsPath, true)
    rows = _$reconcileKeyed(list, null, rows, items, row => row.id, mount, false, true)
  })
  let exactRuns = 0
  const exactEffect = _$compiledRenderEffect(() => {
    exactRuns++
    _$compiledReadPath(state, rowsPath)
  })
  const textEffect = _$compiledRenderEffect(() => {
    text.textContent = _$compiledReadPath(state, namePath)
  })
  try {
    const [a, b] = list.children
    expect(list.textContent).toBe('AB')
    state.setPath(['other'], 1)
    await nextTick()
    expect(runs).toBe(1)
    if (write === 'leaf') state.setPath(['rows', 0, 'name'], 'X')
    else state.setPath(['rows', 0], { id: 1, name: 'X' })
    await nextTick()
    expect(text.textContent).toBe('X')
    expect(list.textContent).toBe('XB')
    expect(runs).toBe(2)
    expect(exactRuns).toBe(1)
    expect(list.firstChild).toBe(a)
    const source = _$compiledStateMember(_$compiledStateRoot(state))('rows')
    _$compiledStateMutator(source, 'push')({ id: 3, name: 'C' })
    await nextTick()
    expect(list.textContent).toBe('XBC')
    expect(runs).toBe(3)
    _$compiledStateMutator(source, 'reverse')()
    await nextTick()
    expect(list.textContent).toBe('CBX')
    expect(list.lastChild).toBe(a)
    expect(list.children[1]).toBe(b)
    expect(runs).toBe(4)
  } finally {
    listEffect.dispose()
    exactEffect.dispose()
    textEffect.dispose()
    for (const row of rows) row.dispose()
    state.dispose()
  }
})
