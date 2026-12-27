// Keep the fixture and replay data independent of Vitest and the DOM for Chromium.
export function createRenderCase(edited: boolean) {
  const source = `export const View = p => <form>
    <span title={p.title}>{p.label}</span>
    <input defaultValue={p.baseline} value={p.live} onInput={p.record}/>
    <ul>{p.rows.map(row => <li key={row} data-key={row}>{row}</li>)}</ul>
  </form>`
  const initial = {
    label: 'A & B ' as string | number,
    title: 'a"b' as string | null,
    rows: ['a', 'b', 'c'],
    baseline: 'reset',
    live: 'live',
  }
  const mounted = {
    text: 'A & B abc',
    'attr:title': 'a"b',
    keys: ['a', 'b', 'c'],
    value: 'live',
    defaultValue: 'reset',
    events: 0,
  }
  const ready = {
    ...mounted,
    value: edited ? 'draft' : 'live',
    reused: true,
    rowsReused: true,
    inputReused: true,
  }
  const removed = { ...ready, 'attr:title': null, text: '0abc' }
  const restored = { ...removed, 'attr:title': 'again', value: 'controlled' }
  const reordered = { ...restored, text: '0cab', keys: ['c', 'a', 'b'] }
  const typed = { ...reordered, value: 'typed', events: 1 }
  return {
    id: edited ? 'render-02-dirty' : 'render-01-clean',
    source,
    initial,
    mounted,
    // HTML has just one value attribute until claim establishes the reset baseline.
    parsed: { ...mounted, defaultValue: 'live' },
    beforeClaim: edited ? 'draft' : null,
    ready,
    steps: [
      { action: 'update', patch: { title: null, label: 0 }, expected: removed },
      { action: 'update', patch: { title: 'again', live: 'controlled' }, expected: restored },
      { action: 'update', patch: { rows: ['c', 'a', 'b'] as string[] }, expected: reordered },
      { action: 'input', value: 'typed', expected: typed },
      { action: 'reset', expected: { ...typed, value: 'reset' } },
    ],
  } as const
}
