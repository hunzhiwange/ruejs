// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { mountCompiledFixture } from '../../runtime/__tests__/compiled-component-test-utils'
import { setReactiveScheduling } from '../../runtime/src'

const rows = [
  { id: 'a', label: 'one' },
  { id: 'b', label: 'two' },
]
const changed = { ...rows[0], label: 'new' }
const callback = `(x,i) => {
  const {label} = x
  const position = i+1
  const upper = label.toUpperCase()
  return <div key={x.id} title={upper}><input/><button onClick={()=>p.hit(label)}>{x.label}</button><b>{upper}</b><i>{x.id}:{position}</i></div>
}`
const source = `
export {nextTick} from '@rue-js/rue'
import {onErrorCaptured} from '@rue-js/rue'
export const View = p => <section>{p.rows.map(${callback})}</section>
export const Counter = p => <section>{p.rows.map(x => {
  let count = x.label.length
  const read = () => count
  return <button key={x.id} onClick={() => {
    count += 1
    p.hit(++count, read())
  }}>{x.label}</button>
})}</section>
const List = p => <section>{p.rows.map(({id,label,hidden}, i, items) => {
  const local = p.derive(label)
  if (hidden) return <em key={p.keyOf(id)}>hidden</em>
  const click = () => p.hit(local)
  return <button key={p.keyOf(id)} title={p.observe(label,i,items[i].label,local)} onClick={click}>shown</button>
})}</section>
export const Boundary = p => { onErrorCaptured(p.capture); return <List {...p}/> }
`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')

async function mount(view: string) {
  const props = {
    rows,
    hit: vi.fn(),
    derive: vi.fn((label: string) => {
      if (label === 'fail') throw new Error('derive failed')
      return label.toUpperCase()
    }),
    keyOf: vi.fn((id: string) => id),
    observe: vi.fn((...args: unknown[]) => args.join('/')),
    capture: vi.fn((_e: Error) => false),
  }
  const host = document.createElement('main')
  host.innerHTML = await server.renderToString(server[view], { props })
  document.body.append(host)
  const first = host.querySelector('button')
  const root = client.hydrateRoot(host, client[view], { props })
  await root.ready
  expect(host.querySelector('button')).toBe(first)
  return {
    props,
    host,
    async update(next: (typeof changed & { hidden?: boolean })[]) {
      root.updateProps({ ...props, rows: next })
      await client.nextTick()
    },
    close() {
      root.unmount()
      host.remove()
    },
  }
}

async function check(
  host: HTMLElement,
  hit: ReturnType<typeof vi.fn>,
  update: (items: typeof rows) => Promise<void>,
) {
  const input = host.querySelector('input')!
  const button = host.querySelector('button')!
  const texts = (selector: string) =>
    Array.from(host.querySelectorAll(selector), n => n.textContent).join('')
  button.click()
  input.value = 'draft'
  input.focus()
  input.setSelectionRange(1, 3)
  await update([changed, rows[1]])
  expect(button.textContent).toBe('new')
  button.click()
  expect(hit.mock.calls.flat()).toEqual(['one', 'new'])
  expect(texts('b')).toBe('NEWTWO')
  expect(input.parentElement!.title).toBe('NEW')
  await update([rows[1], { ...changed, label: 'last' }])
  expect(texts('i')).toBe('b:1a:2')
  expect(host.querySelectorAll('button')[1]).toBe(button)
  expect(host.querySelectorAll('input')[1]).toBe(input)
  expect(input.value).toBe('draft')
  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  button.click()
  expect(hit.mock.calls.flat()).toEqual(['one', 'new', 'last'])
}
it('Y07 Y08 Y09 Y10 Y17 Y18 Y25 Y26 refreshes direct and captured values on retained nodes', async () => {
  const { host, props, update, close } = await mount('View')
  try {
    await check(host, props.hit, update)
  } finally {
    close()
  }
})
it('Z06 Z07 Z08 compares ordinary mount with the same callback', async () => {
  const hit = vi.fn()
  const fixture = mountCompiledFixture(
    `import {signal} from '@rue-js/rue'
 export const data = signal(${JSON.stringify(rows)})
 export const View = p => <section>{data.get().map(${callback})}</section>`,
    { props: { hit } },
  )
  try {
    await check(fixture.host, hit, async items => {
      fixture.exports.data.set(items)
      await fixture.flush()
    })
  } finally {
    fixture.dispose()
    setReactiveScheduling('frame')
  }
})
it('Y19 switches just the selected return and recovers after a failed computation', async () => {
  const { host, props, update, close } = await mount('Boundary')
  try {
    const [a, b] = host.querySelectorAll('button')
    props.observe.mockClear()
    props.derive.mockClear()
    props.keyOf.mockClear()
    await update([rows[1], changed])
    expect(props.observe.mock.calls).toEqual(
      expect.arrayContaining([
        ['new', 1, 'new', 'NEW'],
        ['two', 0, 'two', 'TWO'],
      ]),
    )
    expect(props.observe).toHaveBeenCalledTimes(2)
    expect(props.derive).toHaveBeenCalledTimes(2)
    expect(props.keyOf).toHaveBeenCalledTimes(2)
    await update([rows[0], { ...rows[1], label: 'fail' }])
    expect(props.capture.mock.calls[0][0].message).toBe('derive failed')
    a.click()
    expect(props.hit.mock.calls.flat()).toEqual(['NEW'])
    await update([{ ...changed, hidden: true }, rows[1]])
    expect(host.textContent).toBe('hiddenshown')
    expect(host.querySelector('button')).toBe(b)
    expect(a.isConnected).toBe(false)
    a.click()
    b.click()
    expect(props.hit.mock.calls.flat()).toEqual(['NEW', 'TWO'])
  } finally {
    close()
  }
})

it('keeps writes and nested closures on the same current row binding', async () => {
  const { host, props, update, close } = await mount('Counter')
  try {
    const button = host.querySelector('button')!
    button.click()
    button.click()
    await update([{ ...changed, label: 'four' }])
    button.click()
    expect(props.hit.mock.calls).toEqual([
      [5, 5],
      [7, 7],
      [6, 6],
    ])
  } finally {
    close()
  }
})
