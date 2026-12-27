// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import * as rue from '../../rue/src'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from '../../runtime/__tests__/compiler-capability-test-runtime'
import { compileComponent } from '../../runtime/__tests__/compiled-component-test-utils'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { setReactiveScheduling } from '../../runtime/src'

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

const initial = [
  { id: 'a', label: 'one', visible: true },
  { id: 'b', label: 'two', visible: true },
]
const list = `
import {Fragment, signal} from '@rue-js/rue'
export const rows = signal(${JSON.stringify(initial)})
export const View = p => <Fragment ref={p.target}>
 {rows.get().map((row,i,items)=>{
   const label = row.label.toUpperCase()
   return row.visible ? <div key={p.keyOf(items,i,row)} data-id={row.id}>
    <input/><button onClick={function(e){p.save(this===e.currentTarget,row.id,label)}}>{label}</button>
   </div> : null
 })}
</Fragment>`

const bindings = `
import {ref} from '@rue-js/rue'
export const attrs=ref({value:{name:'given'},record:{children:5},extra:'first'})
export const defaults=[]
function make(){const value={name:'default'};defaults.push(value);return value}
function Item({value=make(),children,...rest}) {
 return <section><i>{value.name}:{value===({value}).value?'same':'different'}</i><b>{rest.record.children}:{rest.extra}</b>{children}</section>
}
export const View=()=> <main><Item {...attrs.value}><em>{attrs.value.extra}</em></Item><Item record={{children:0}} extra="other"><em>slot</em></Item></main>`

for (const mode of ['mount', 'hydrate', 'published'] as const) {
  async function start(
    source: string,
    props: Record<string, unknown>,
    checkSSR: (host: HTMLElement, app: Record<string, any>) => void,
  ) {
    const host = document.body.appendChild(document.createElement('main'))
    if (mode === 'mount') {
      setReactiveScheduling('sync')
      const app: Record<string, any> = {}
      new Function('require', 'exports', compileComponent(source))(
        (id: string) => (id === '@rue-js/rue' ? rue : resolveCompilerCapability(id)),
        app,
      )
      const mounted = createMountedCompiledTestComponent(app.View, host, props)
      return { host, app, flush: rue.nextTick, close: mounted.dispose }
    }
    const server = compileNodePlan(source, 'server', mode === 'published')
    host.innerHTML = await server.renderToString(server.View, { props })
    checkSSR(host, server)
    const elements = Array.from(host.querySelectorAll('*'))
    const client = compileNodePlan(
      source + "\nexport {nextTick} from '@rue-js/rue'",
      'hydrate',
      mode === 'published',
    )
    const root = client.hydrateRoot(host, client.View, { props })
    await root.ready
    elements.forEach((node, i) => expect(host.querySelectorAll('*')[i]).toBe(node))
    return { host, app: client, flush: () => client.nextTick(), close: () => root.unmount() }
  }

  it(`Y02 Y09 Y20 Z06 U19 E01 E09 keeps edits and reads current rows in ${mode}`, async () => {
    const target = { current: null as Element[] | null }
    const events: string[] = []
    const keyOf = vi.fn((items: typeof initial, i: number, row: (typeof initial)[number]) => {
      expect(items[i]).toBe(row)
      return row.id
    })
    function checkKeys(rows: typeof initial) {
      expect(
        keyOf.mock.calls.map(([items, i]) => {
          expect(items).toBe(rows)
          return items[i].id
        }),
      ).toEqual(rows.filter(row => row.visible).map(row => row.id))
      keyOf.mockClear()
    }
    const { host, app, flush, close } = await start(
      list,
      {
        target,
        keyOf,
        save: (ok: boolean, id: string, label: string) => events.push([ok, id, label].join(':')),
      },
      (host, server) => {
        expect(host.textContent).toBe('ONETWO')
        expect(target.current).toBeNull()
        checkKeys(server.rows.get())
      },
    )
    const refs = target.current!
    function check() {
      const rows: typeof initial = app.rows.get()
      checkKeys(rows)
      expect(target.current).toBe(refs)
      expect(refs.map(el => el.getAttribute('data-id'))).toEqual(
        rows.filter(row => row.visible).map(row => row.id),
      )
      expect(host.children).toHaveLength(refs.length)
      refs.forEach((el, i) => expect(el).toBe(host.children[i]))
    }
    async function update(rows: typeof initial) {
      app.rows.set(rows)
      await flush()
      check()
    }
    const [a, b] = initial
    const changed = { ...a, label: 'new' }
    const input = host.querySelector('input')!
    const button = host.querySelector('button')!
    try {
      check()
      button.addEventListener('click', () => events.push('native'))
      input.value = 'draft'
      input.focus()
      input.setSelectionRange(1, 4)
      await update([b, a])
      await update([b, changed])
      expect(refs[1].querySelector('input')).toBe(input)
      expect(refs[1].querySelector('button')).toBe(button)
      expect(input.value).toBe('draft')
      expect(document.activeElement).toBe(input)
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
      expect(button.textContent).toBe('NEW')
      button.click()
      await update([{ ...b, visible: false }, changed])
      expect(refs[0].querySelector('input')).toBe(input)
      await update([b, changed])
      refs[1].querySelector('button')!.click()
      expect(events).toEqual(['true:a:NEW', 'native', 'true:a:NEW', 'native'])
    } finally {
      close()
    }
    expect(target.current).toBeNull()
    expect(refs).toHaveLength(0)
    button.click()
    expect(events).toHaveLength(5)
  })

  it(`U01 U11 U15 U23 U25 isolates defaults, rest and slots in ${mode}`, async () => {
    function check(host: HTMLElement, app: Record<string, any>) {
      expect(host.textContent).toBe('given:same5:firstfirstdefault:same0:otherslot')
      expect(app.defaults).toHaveLength(1)
    }
    const { host, app, flush, close } = await start(bindings, {}, check)
    try {
      check(host, app)
      app.attrs.value = { record: { children: 7 }, extra: 'next' }
      await flush()
      expect(host.textContent).toBe('default:same7:nextnextdefault:same0:otherslot')
      expect(app.defaults).toHaveLength(2)
      expect(app.defaults[0]).not.toBe(app.defaults[1])
    } finally {
      close()
    }
  })
}

it('Round 7 retains the edited form and action state of the submitted key across moves', async () => {
  const source = `
 import {useActionState} from '@rue-js/runtime/internal/reactive'
 export {nextTick} from '@rue-js/rue'
 const Row=p=>{
 const [count,submit,pending]=useActionState(p.save,0)
 return <form action={submit}><input name="draft"/><button name="row" value={p.id}>{p.id}:{count}</button></form>
 }
 export const View=p=><main>{p.ids.map(id=><Row key={id} id={id} save={p.save}/>)}</main>`
  const save = Object.assign(
    vi.fn(async (n: number, data: FormData) => {
      expect(data.get('row')).toBe('a')
      expect(data.get('draft')).toBe('edit')
      return n + 1
    }),
    { $$id: 'rows#save' },
  )
  const props = { ids: ['a', 'b'], save }
  const host = document.body
  const server = compileNodePlan(source, 'server')
  host.innerHTML = await server.renderToString(server.View, { props })
  const input = host.querySelector<HTMLInputElement>('input[name=draft]')!
  input.value = 'edit'
  const form = input.form!
  const client = compileNodePlan(source, 'hydrate')
  const root = client.hydrateRoot(host, client.View, { props })
  try {
    await root.ready
    const button = form.querySelector('button')!
    button.click()
    await expect.poll(() => button.textContent).toBe('a:1')
    root.updateProps({ ...props, ids: ['b', 'a'] })
    await client.nextTick()
    expect(host.querySelectorAll('form')[1]).toBe(form)
    expect(form.querySelector('[name=draft]')).toBe(input)
    expect(input.value).toBe('edit')
    expect(host.textContent).toBe('b:0a:1')
    button.click()
    await expect.poll(() => button.textContent).toBe('a:2')
    expect(save.mock.calls.map(([n]) => n)).toEqual([0, 1])
  } finally {
    root.unmount()
  }
})
