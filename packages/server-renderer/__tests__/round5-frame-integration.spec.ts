// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import type { ServerFrame } from '../../runtime/src/compiler-runtime/rsc-frame'
import {
  decodeRuePayloadReadableStream,
  renderRuePayloadToReadableStream,
} from '../../rue-rsc/src/core/payload'

afterEach(() => document.body.replaceChildren())

const ui = `
import {Suspense,signal,onUnmounted} from '@rue-js/rue'
import {useActionState} from '@rue-js/runtime/internal/reactive'
export const calls=[], finished=[], disposed=[]
const save=Object.assign(async (n,data)=>{calls.push(data.get('row'));return n+1},{$$id:'rows#save'})
const Row=p=>{
  const [count,submit,pending]=useActionState(save,0)
  return <form action={submit}><button name="row" value={p.id}>{p.id}:{count}</button></form>
}
const gates={}
export function hold(id){let release; gates[id]=new Promise(r=>{release=r});return release}
const Late=async p=>{await gates[p.id];finished.push(p.id);return <Row id={p.id}/>}
export const Rows=p=><section>
  {p.ids.map(id=><Row key={id} id={id}/>)}
  <Suspense fallback={<Row id="temporary"/>}><Late id="first"/></Suspense>
  <Suspense fallback={<i>waiting</i>}><Late id="second"/></Suspense>
</section>
const Child=async p=>{await Promise.resolve();return <b>{p.label??'empty'}:{Object.keys(p).join(',')}:{String('label' in p)}</b>}
export const Editor=p=>{
  const count=signal(0)
  return <form><textarea defaultValue={p.initial}/><Child {...p.attrs}/>
  <button type="button" title={p.attrs.label} onClick={p.attrs.label?()=>count.set(count.get()+1):undefined}>{count.get()}</button></form>
}
export const Old=()=>{onUnmounted(()=>disposed.push('old'));return <i>old</i>}
`

function fixture(published = false) {
  const server = compileNodePlan(
    `
 import {Suspense} from '@rue-js/rue'
 import {createCompiledClientReference} from '@rue-js/runtime/server'
 export {renderServerFrame,renderServerFrameStream} from '@rue-js/runtime/internal/ssr'
 export * from './ui.js'
 const Rows=createCompiledClientReference('ui','Rows')
 const Editor=createCompiledClientReference('ui','Editor')
 const Old=createCompiledClientReference('ui','Old')
 const Missing=createCompiledClientReference('missing','Missing')
 export const List=p=><Rows ids={p.ids}/>
 export const Failure=()=> <main>
  <Suspense fallback={<i>unavailable</i>}><Rows ids={['lost']}/><Missing/></Suspense>
  <Rows ids={['live']}/>
 </main>
 export const Edit=p=><main><Editor initial={p.initial} attrs={p.attrs}/>{p.old?<Old/>:null}</main>
 `,
    'server',
    published,
    { './ui.js': ui },
  )
  const client = compileNodePlan(
    ui + "export {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'",
    'hydrate',
    published,
  )
  const missing = new Error('missing client')
  const resolve = (key: string, name: string) => {
    if (key === 'missing') throw missing
    return server[name]
  }
  const host = document.body.appendChild(document.createElement('div'))
  const hydrate = (frame: ServerFrame) => {
    host.innerHTML = frame.html
    return client.hydrateServerFrame(host, frame, (_: string, name: string) => client[name])
  }
  return { server, client, host, resolve, hydrate, missing }
}

async function transmit(frame: ServerFrame) {
  const decoded = await decodeRuePayloadReadableStream<ServerFrame>(
    renderRuePayloadToReadableStream(frame),
  )
  expect(decoded).toEqual(frame)
  return decoded
}

function fields(html: string) {
  const host = document.createElement('div')
  host.innerHTML = html
  return Array.from(host.querySelectorAll('form'), form => {
    const button = form.querySelector('button')!
    const data = new FormData(form, button)
    expect(data.get('row')).toBe(button.value)
    return JSON.parse(String(data.get('$RUE_ACTION_STATE')))
  })
}

it.each([false, true])(
  'keeps keyed submissions across reversed stream completion and RSC transport (published: %s)',
  async published => {
    const { server, client, host, resolve, hydrate } = fixture(published)
    const initial = await server.renderServerFrame(server.List, {
      props: { ids: ['a', 'b'] },
      resolve,
    })
    const [a, b, first, second] = fields(initial.html)
    expect(a).toMatchObject({ version: 1, actionId: 'rows#save', state: 0 })
    const formState = { ...a, state: 7 }
    server.finished.length = 0
    const releaseFirst = server.hold('first'),
      releaseSecond = server.hold('second')
    const { frame, stream } = await server.renderServerFrameStream(server.List, {
      props: { ids: ['b', 'a'] },
      resolve,
      formState,
    })
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let shell = ''
    try {
      await stream.shellReady
      while (!shell.includes('waiting')) {
        const chunk = await reader.read()
        expect(chunk.done).toBe(false)
        shell += decoder.decode(chunk.value)
      }
      expect(shell).toContain('temporary')
      releaseSecond()
      await vi.waitFor(() => expect(server.finished).toEqual(['second']))
    } finally {
      releaseFirst()
      releaseSecond()
    }
    while (!(await reader.read()).done) {
      // Consume both replacements before checking the committed snapshot.
    }
    const result = await transmit(await frame)
    expect(server.finished).toEqual(['second', 'first'])
    expect(fields(result.html)).toEqual([b, formState, first, second])
    expect(result.references).toHaveLength(1)
    expect(new Set(result.references[0].actionKeys).size).toBe(4)
    expect(result.references[0].actionKeys).toEqual([b.key, a.key, first.key, second.key])
    expect(result.references[0].actionStates).toEqual([0, 7, 0, 0])
    const root = await hydrate(result)
    try {
      const buttons = Array.from(host.querySelectorAll('button'))
      expect(buttons.map(el => el.textContent)).toEqual(['b:0', 'a:7', 'first:0', 'second:0'])
      buttons[1].click()
      await expect.poll(() => buttons[1].textContent).toBe('a:8')
      expect(client.calls).toEqual(['a'])
    } finally {
      root.unmount()
    }
    expect(host.childNodes).toHaveLength(0)
    const deleted = await transmit(
      await server.renderServerFrame(server.List, { props: { ids: ['b'] }, resolve, formState }),
    )
    expect(fields(deleted.html)).toEqual([b, first, second])
  },
)

it('discards a failed client subtree and keeps the surviving forms interactive', async () => {
  const { server, client, host, resolve, hydrate, missing } = fixture()
  const onError = vi.fn()
  const { frame, stream } = await server.renderServerFrameStream(server.Failure, {
    resolve,
    onError,
  })
  expect(await new Response(stream).text()).toContain('unavailable')
  const result = await transmit(await frame)
  expect(onError).toHaveBeenCalledTimes(1)
  expect(onError.mock.calls[0][0]).toBe(missing)
  expect(result.references).toHaveLength(1)
  expect(result.references[0].actionKeys).toEqual(fields(result.html).map(f => f.key))
  expect(result.references[0].actionStates).toEqual([0, 0, 0])
  expect(result.html).not.toContain('lost')
  const root = await hydrate(result)
  try {
    expect(host.querySelector('i')?.textContent).toBe('unavailable')
    const button = host.querySelector('button')!
    button.click()
    await expect.poll(() => button.textContent).toBe('live:1')
    expect(client.calls).toEqual(['live'])
  } finally {
    root.unmount()
  }
  expect(host.childNodes).toHaveLength(0)
})

it('retains edits and local state while replacing async child props and listeners (Q01/Q02/Q04/Q05/Q07/Q08/Q13/Q14)', async () => {
  const { server, client, host, resolve, hydrate } = fixture()
  const render = async (initial: string, attrs: Record<string, string>, old = false) =>
    transmit(
      await server.renderServerFrame(server.Edit, { props: { initial, attrs, old }, resolve }),
    )
  const start = await render('A', {}, true)
  const pending = hydrate(start)
  const area = host.querySelector('textarea')!,
    button = host.querySelector('button')!
  area.value = 'edited'
  const root = await pending
  try {
    expect(host.querySelector('b')?.textContent).toBe('empty::false')
    for (const [initial, label, count] of [
      ['B', 'one', '1'],
      ['C', '', '1'],
      ['D', 'two', '2'],
    ]) {
      await root.update(await render(initial, label ? { label } : {}))
      expect(host.querySelector('textarea')).toBe(area)
      expect(host.querySelector('button')).toBe(button)
      expect(host.querySelector('b')?.textContent).toBe(
        label ? label + ':label:true' : 'empty::false',
      )
      expect(button.getAttribute('title')).toBe(label || null)
      expect(area.value).toBe('edited')
      button.click()
      await expect.poll(() => button.textContent).toBe(count)
    }
    expect(client.disposed).toEqual(['old'])
    expect(host.querySelector('i')).toBeNull()
    area.form!.reset()
    expect(area.value).toBe('D')
  } finally {
    root.unmount()
  }
  expect(host.childNodes).toHaveLength(0)
})
