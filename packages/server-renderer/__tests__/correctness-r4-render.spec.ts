// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { mountCompiledFixture } from '../../runtime/__tests__/compiled-component-test-utils'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { setReactiveScheduling } from '../../runtime/src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

it('refreshes computed indices and join without changing array length', ({ onTestFinished }) => {
  const {
    exports: api,
    host,
    dispose,
  } = mountCompiledFixture(`
    import {useState} from '@rue-js/rue'
    export let write, replace, read
    export function View() {
      const [s] = useState({items:['A','B']})
      const i = 0, index = () => 0
      write = () => { s.items[i] = 'C' }
      replace = () => { s.items[0] = 'D' }
      read = () => [s.items[i], s.items[index()], s.items.join('-')]
      return <div><i>{s.items[i]}</i><i>{s.items[index()]}</i><i>{s.items.join('-')}</i></div>
    }`)
  onTestFinished(dispose)
  const check = (first: string) => {
    const expected = [first, first, first + '-B']
    expect(api.read()).toEqual(expected)
    expect(Array.from(host.querySelectorAll('i'), el => el.textContent)).toEqual(expected)
  }
  check('A')
  api.write()
  check('C')
  api.replace()
  check('D')
})

it('updates key count on addition alone and follows a formerly null parent', ({
  onTestFinished,
}) => {
  const {
    exports: api,
    host,
    dispose,
  } = mountCompiledFixture(`
    import {useState} from '@rue-js/rue'
    export let add, fill
    export function View() {
      const [s] = useState({info:{a:1}, obj:null})
      add = () => { s.info.b = 2 }
      fill = () => { s.obj = {n:'B'} }
      return <div>{Object.keys(s.info).length}:{s.obj?.n ?? 'none'}</div>
    }`)
  onTestFinished(dispose)
  expect(host.textContent).toBe('1:none')
  api.add()
  expect(host.textContent).toBe('2:none')
  api.fill()
  expect(host.textContent).toBe('2:B')
})

it('binds nested state methods to the current receiver in actions and text', ({
  onTestFinished,
}) => {
  const {
    exports: api,
    host,
    dispose,
  } = mountCompiledFixture(`
    import {useState} from '@rue-js/rue'
    export let read, edit, replace, run
    export function View() {
      const [s] = useState({obj:{tag:'one',read(){return this.tag}},
        tool:{suffix:'!', reverse(arg){return arg + this.suffix}}, result:''})
      read = () => s.obj.read()
      edit = () => { s.obj.tag = 'two' }
      replace = () => { s.obj = {tag:'three', read(){return this.tag}} }
      run = () => { s.result = s.tool.reverse('yes') }
      return <div>{s.obj.read()}:{s.result}</div>
    }`)
  onTestFinished(dispose)
  expect([api.read(), host.textContent]).toEqual(['one', 'one:'])
  api.edit()
  expect([api.read(), host.textContent]).toEqual(['two', 'two:'])
  api.replace()
  expect([api.read(), host.textContent]).toEqual(['three', 'three:'])
  api.run()
  expect(host.textContent).toBe('three:yes!')
})

it('patches custom and removed styles after triggering the same object', ({ onTestFinished }) => {
  const {
    exports: api,
    host,
    dispose,
  } = mountCompiledFixture(`
    import {shallowRef, triggerRef} from '@rue-js/rue'
    const styles = shallowRef({'--n':'one',color:'red'})
    export function change() {
      delete styles.value.color
      styles.value['--n'] = 'two'
      triggerRef(styles)
    }
    export const View = () => <div style={styles.value}/>`)
  onTestFinished(dispose)
  const { style } = host.querySelector('div')!
  expect([style.getPropertyValue('--n'), style.color]).toEqual(['one', 'red'])
  api.change()
  expect([style.getPropertyValue('--n'), style.color]).toEqual(['two', ''])
})

it('keeps pre-claim edits until a controlled value changes', async () => {
  const source = `export {nextTick} from '@rue-js/rue'
    export const View = p => <form><textarea value={p.value}/>
      <input value={p.value}/><input type="checkbox" checked={p.checked} title={p.title}/></form>`
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const props = { value: 'A&B', checked: true, title: 'before' }
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  expect(host.querySelector('textarea')!.value).toBe('A&B')
  const [text, box] = host.querySelectorAll('input')
  text.value = 'draft'
  box.checked = false
  const root = client.hydrateRoot(host, client.View, { props })
  try {
    await root.ready
    expect([text.value, box.checked]).toEqual(['draft', false])
    root.updateProps({ ...props, title: 'after' })
    await client.nextTick()
    expect([text.value, box.checked, box.title]).toEqual(['draft', false, 'after'])
    root.updateProps({ ...props, value: 'next' })
    await client.nextTick()
    expect(text.value).toBe('next')
    expect(host.querySelector('input')).toBe(text)
  } finally {
    root.unmount()
  }
})

it('removes the claimed root even when onUnmounted throws', async () => {
  const source = `import {onUnmounted} from '@rue-js/rue'
    export function View() {
      onUnmounted(() => { throw Error('cleanup failed') })
      return <p>old page</p>
    }`
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View)
  const root = client.hydrateRoot(host, client.View)
  await root.ready
  expect(host.textContent).toBe('old page')
  expect(() => root.unmount()).toThrow('cleanup failed')
  expect(host.childNodes).toHaveLength(0)
})

it('keeps the old frame visible and focused until a deferred sibling commits', async () => {
  const components = `export const Item = p => <button>{p.label}</button>
    export const Extra = () => <b>extra</b>`
  const server = compileNodePlan(
    `
    import {createCompiledClientReference} from '@rue-js/runtime/server'
    export {renderServerFrame} from '@rue-js/runtime/internal/ssr'
    export {Item,Extra} from './parts.js'
    const Item = createCompiledClientReference('item','Item')
    const Extra = createCompiledClientReference('extra','Extra')
    export const View = p => <main><h2>{p.label}</h2><Item label={p.label}/>{p.show ? <Extra/> : null}</main>`,
    'server',
    false,
    { './parts.js': components },
  )
  const client = compileNodePlan(
    components +
      `
    export {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'`,
    'hydrate',
  )
  const frame = (label: string, show: boolean) =>
    server.renderServerFrame(server.View, {
      props: { label, show },
      resolve: (_: string, name: string) => server[name],
    })
  const first = await frame('old', false)
  const next = await frame('new', true)
  const host = document.createElement('div')
  document.body.append(host)
  host.innerHTML = first.html
  let start!: () => void, release!: () => void
  const started = new Promise<void>(resolve => {
    start = resolve
  })
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const deferred = async (props: unknown) => {
    const plan = client.Extra(props)
    start()
    await gate
    return plan
  }
  const root = await client.hydrateServerFrame(host, first, (key: string) =>
    key === 'item' ? client.Item : deferred,
  )
  try {
    const button = host.querySelector('button')!
    button.focus()
    expect(document.activeElement).toBe(button)
    const update = root.update(next)
    await started
    expect(host.textContent).toBe('oldold')
    expect(document.activeElement).toBe(button)
    release()
    await update
    expect(host.textContent).toBe('newnewextra')
    expect(host.querySelector('button')).toBe(button)
    expect(document.activeElement).toBe(button)
  } finally {
    release()
    root.unmount()
  }
})
