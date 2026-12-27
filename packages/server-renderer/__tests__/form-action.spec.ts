// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('writes a progressive action and claims existing inputs before handling client submissions', async () => {
  const source = `export const View=props=><form action={props.action}><input name="name" defaultValue="initial"/><button type="submit">Send</button></form>`
  const server = compileNodePlan(source, 'server')
  const browser = compileNodePlan(source, 'hydrate')
  const action = Object.assign(vi.fn(), {
    $$typeof: Symbol.for('rue.server.reference'),
    $$id: 'test-action',
  })
  const container = document.createElement('div')
  container.innerHTML = await server.renderToString(server.View, { props: { action } })
  const form = container.querySelector('form')!
  const input = container.querySelector<HTMLInputElement>('input[name=name]')!
  expect(form.method).toBe('post')
  expect(form.enctype).toBe('multipart/form-data')
  expect(new FormData(form).has('$RUE_ACTION_ID_test-action')).toBe(true)
  input.value = 'typed before hydration'
  const root = browser.hydrateRoot(container, browser.View, { props: { action } })
  await root.ready
  expect(container.querySelector('input[name=name]')).toBe(input)
  expect(input.value).toBe('typed before hydration')
  const event = new SubmitEvent('submit', {
    bubbles: true,
    cancelable: true,
    submitter: form.querySelector('button'),
  })
  form.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  expect(action).toHaveBeenCalledTimes(1)
  expect(Array.from((action.mock.calls[0]![0] as FormData).entries())).toEqual([
    ['name', 'typed before hydration'],
  ])
  root.unmount()
})

it('honors submitter actions and user cancellation', async () => {
  const source = `export {nextTick} from '@rue-js/rue';export const View=props=><form action={props.action} onSubmit={props.onSubmit}><input name="message" value="hello"/><button type="submit" formAction={props.override}>Send</button></form>`
  const browser = compileNodePlan(source, 'hydrate')
  const action = vi.fn(),
    override = vi.fn()
  const container = document.createElement('div')
  const root = browser.mountClaimRoot(container, browser.View, { props: { action, override } })
  await root.ready
  const form = container.querySelector('form')!
  const submit = () =>
    form.dispatchEvent(
      new SubmitEvent('submit', {
        bubbles: true,
        cancelable: true,
        submitter: form.querySelector('button'),
      }),
    )
  submit()
  expect(override).toHaveBeenCalledTimes(1)
  expect(action).not.toHaveBeenCalled()
  root.updateProps({ action, override, onSubmit: (event: Event) => event.preventDefault() })
  await browser.nextTick()
  submit()
  expect(override).toHaveBeenCalledTimes(1)
  root.unmount()
})

function boundAction(id: string, data: FormData) {
  return Object.assign(vi.fn(), {
    $$FORM_ACTION: () => ({ name: `$RUE_ACTION_ID_${id}`, method: 'POST', data }),
  })
}

it('submits escaped repeated bound fields before hydration and releases them on claim', async () => {
  const source = `export {nextTick} from '@rue-js/rue';export const View=p=><form action={p.parent}><input name="title"/><button name="mode" value="save" formAction={p.action}><span>Save</span></button></form>`
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const data = new FormData()
  data.append('$RUE_ACTION_STATE', 'pending-draft')
  data.append('a"&', '<one>')
  data.append('a"&', '"two"')
  const action = boundAction('save', data)
  const parent = vi.fn()
  const props = { action, parent }
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  const form = host.querySelector('form')!
  const button = form.querySelector('button')!
  const span = button.firstElementChild
  const before = new FormData(form, button)
  expect(before.has('$RUE_ACTION_ID_save')).toBe(true)
  expect(before.get('$RUE_ACTION_STATE')).toBe('pending-draft')
  expect(before.getAll('a"&')).toEqual(['<one>', '"two"'])
  const root = client.hydrateRoot(host, client.View, { props })
  await root.ready
  const submit = () =>
    form.dispatchEvent(new SubmitEvent('submit', { cancelable: true, submitter: button }))
  expect(button.firstElementChild).toBe(span)
  expect(submit()).toBe(false)
  expect([...action.mock.calls[0]![0]]).toEqual([['title', '']])
  for (const url of ['/preview', '']) {
    root.updateProps({ action: url, parent })
    await client.nextTick()
    expect(button.getAttribute('formaction')).toBe(url)
    expect(submit()).toBe(true)
  }
  expect(parent).not.toHaveBeenCalled()
  root.updateProps({ action: null, parent })
  await client.nextTick()
  expect(button.hasAttribute('formaction')).toBe(false)
  expect(submit()).toBe(false)
  expect([...parent.mock.calls[0]![0]]).toEqual([
    ['title', ''],
    ['mode', 'save'],
  ])
  expect(action).toHaveBeenCalledTimes(1)
  root.unmount()
})

it('keeps submitter IDs distinct when no-script actions share a bound field name', async () => {
  const source = `export const View=p=><form action={p.parent}><button formAction={p.save}>save</button><input type="submit" formAction={p.post}/></form>`
  const server = compileNodePlan(source, 'server')
  const make = (id: string) => {
    const data = new FormData()
    data.append('$RUE_ACTION_STATE', id)
    return boundAction(id, data)
  }
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, {
    props: { parent: make('parent'), save: make('save'), post: make('post') },
  })
  const form = host.querySelector('form')!
  for (const [selector, id] of [
    ['button', 'save'],
    ['input[type=submit]', 'post'],
  ]) {
    const data = new FormData(form, form.querySelector(selector))
    expect([...data.keys()]).toEqual([`$RUE_ACTION_ID_${id}`, '$RUE_ACTION_ID_parent'])
  }
})

it('rejects binary progressive submitter fields during server rendering', async () => {
  const server = compileNodePlan(
    'export const View=p=><form><input type="submit" formAction={p.action}/></form>',
    'server',
  )
  const data = new FormData()
  data.append('file', new Blob(['draft']))
  await expect(
    server.renderToString(server.View, { props: { action: boundAction('save', data) } }),
  ).rejects.toThrow('progressive form fields must be strings')
})

it('keeps native form fields in sync with successful queued actions only', async () => {
  const client = compileNodePlan(
    `import {useActionState} from '@rue-js/runtime/internal/reactive'
    export {nextTick} from '@rue-js/rue'
    export const View = p => {
      const [count, submit, pending] = useActionState(p.action, 0)
      p.capture(submit)
      return <form action={submit}><p>{count}</p>
        <input name="tag" value="a"/><input name="tag" value="b"/>
        <button name="mode" value="add">Add</button>
        <button formAction={p.preview}>Preview</button>
      </form>
    }`,
    'hydrate',
  )
  const action = Object.assign(
    vi.fn(async (n: number, _data: FormData) => n + 1),
    {
      $$id: 'counter#add',
    },
  )
  const preview = vi.fn()
  type Dispatch = ((data: FormData) => Promise<void>) & { $$FORM_ACTION(): { data: FormData } }
  let dispatch!: Dispatch
  const host = document.createElement('div')
  const root = client.mountClaimRoot(host, client.View, {
    props: { action, preview, capture: (fn: Dispatch) => (dispatch = fn) },
  })
  await root.ready
  const form = host.querySelector('form')!
  const add = form.querySelector('button')!
  const submit = (button = add) => {
    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button })
    form.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }
  const field = '$RUE_ACTION_STATE'
  const key = JSON.parse(String(new FormData(form, add).get(field))).key
  expect(key).toBeTruthy()
  const check = (state: number, calls: number) => {
    const data = new FormData(form, add)
    expect(host.querySelector('p')!.textContent).toBe(String(state))
    expect(data.getAll(field).map(value => JSON.parse(String(value)))).toEqual([
      { version: 1, key, actionId: action.$$id, state },
    ])
    expect(data.getAll('$RUE_ACTION_ID_counter#add')).toEqual([''])
    expect(data.getAll('tag')).toEqual(['a', 'b'])
    expect(action).toHaveBeenCalledTimes(calls)
  }
  check(0, 0)
  submit()
  await expect.poll(() => host.querySelector('p')!.textContent).toBe('1')
  check(1, 1)
  expect([...action.mock.calls[0]![1]]).toEqual([
    ['tag', 'a'],
    ['tag', 'b'],
    ['mode', 'add'],
  ])
  submit(form.querySelectorAll('button')[1]!)
  await client.nextTick()
  expect(preview).toHaveBeenCalledTimes(1)
  check(1, 1)

  action.mockRejectedValueOnce(new Error('retry'))
  await expect(dispatch(new FormData(form, add))).rejects.toThrow('retry')
  await client.nextTick()
  check(1, 2)

  let finish!: (value: number) => void
  const pause = () =>
    new Promise<number>(resolve => {
      finish = resolve
    })
  action.mockImplementationOnce(async n => n + 1).mockImplementationOnce(pause)
  submit()
  submit()
  await expect.poll(() => action.mock.calls.length).toBe(4)
  check(2, 4)
  finish(3)
  await expect.poll(() => host.querySelector('p')!.textContent).toBe('3')
  check(3, 4)
  expect(action.mock.calls.map(([n]) => n)).toEqual([0, 1, 1, 2])

  action.mockImplementationOnce(pause)
  const late = dispatch(new FormData(form, add))
  await expect.poll(() => action.mock.calls.length).toBe(5)
  check(3, 5)
  root.unmount()
  finish(4)
  await late
  expect(JSON.parse(String(dispatch.$$FORM_ACTION().data.get(field))).state).toBe(3)
})
