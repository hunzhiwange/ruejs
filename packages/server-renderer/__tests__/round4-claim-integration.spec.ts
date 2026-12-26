// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { createIslandContainerHtml, startRueIslandLoader } from '../../runtime/src/island'

afterEach(() => document.body.replaceChildren())

const formSource = `export const View = p => <form action={p.parent}>
  <input name="title" value="draft"/><button formAction={p.submit} onClick={p.click}>Send</button>
</form>`
const serverForm = compileNodePlan(formSource, 'server')
const clientForm = compileNodePlan(formSource, 'hydrate')

it.each(['native', 'function'])(
  'submits exactly once per click across island claim (%s)',
  async kind => {
    const action = Object.assign(vi.fn(), {
      $$typeof: Symbol.for('rue.server.reference'),
      $$id: 'save',
    })
    const props = {
      parent: vi.fn(),
      submit: kind === 'native' ? '/preview' : action,
      click: vi.fn(),
    }
    const html = await serverForm.renderToString(serverForm.View, { props })
    document.body.innerHTML = createIslandContainerHtml({
      id: 'form',
      component: 'Form',
      entry: 'local',
      hydrate: 'interaction',
      html,
    })
    const island = document.querySelector('rue-island')!
    const form = island.querySelector('form')!
    const button = form.querySelector('button')!
    const requests: Array<{ url: string | null; data: FormData }> = []
    island.addEventListener('submit', event => {
      if (!event.defaultPrevented) {
        const submitter = (event as SubmitEvent).submitter!
        expect(submitter).toBe(button)
        requests.push({
          url: submitter.getAttribute('formaction'),
          data: new FormData(form, submitter),
        })
        event.preventDefault()
      }
    })
    const stop = startRueIslandLoader({
      root: document.body,
      resolveModule: () => ({ default: clientForm.View }),
      hydrateRoot: el => clientForm.hydrateRoot(el, clientForm.View, { props }),
    })
    try {
      const ready = new Promise(resolve =>
        island.addEventListener('rue:hydrate', resolve, { once: true }),
      )
      button.click()
      await ready
      await Promise.resolve()
      expect(requests).toHaveLength(1)
      expect(requests[0].data.get('title')).toBe('draft')
      if (kind === 'native') expect(requests[0].url).toBe('/preview')
      else expect(requests[0].data.has('$RUE_ACTION_ID_save')).toBe(true)
      expect(action).toHaveBeenCalledTimes(0)
      expect(props.click).toHaveBeenCalledTimes(1)
      expect(island.querySelector('button')).toBe(button)
      button.click()
      expect(props.click).toHaveBeenCalledTimes(2)
      expect(requests).toHaveLength(kind === 'native' ? 2 : 1)
      expect(action).toHaveBeenCalledTimes(kind === 'function' ? 1 : 0)
      if (kind === 'function') expect(action.mock.calls[0][0].get('title')).toBe('draft')
      expect(props.parent).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  },
)

const cacheSource = `
  import { KeepAlive, Teleport, Suspense, signal, onUnmounted } from '@rue-js/rue'
  export { nextTick } from '@rue-js/rue'
  export const show = signal(true), pending = signal(false), count = signal(0), events = []
  export let reject
  const Slow = async () => { await new Promise((_, fail) => { reject = fail }); return <i/> }
  const Old = () => {
    onUnmounted(() => events.push('unmounted'))
    return <section><Teleport to="aside"><span>old</span></Teleport>
      <Suspense onReject={e => events.push(e.message)}>{pending.get() ? <Slow/> : <i/>}</Suspense>
    </section>
  }
  export const View = p => <KeepAlive max={p.max} cacheName={show.get() ? 'old' : 'new'}>
    {show.get() ? <Old/> : <button onClick={() => count.set(count.get()+1)}>{count.get()}</button>}
  </KeepAlive>`
const serverCache = compileNodePlan(cacheSource, 'server')

it.each(['evicted', 'parked', 'reactivated'])(
  'routes late failures when the old page is %s',
  async state => {
    const max = state === 'evicted' ? 1 : 2
    const client = compileNodePlan(cacheSource, 'hydrate')
    const host = document.body.appendChild(document.createElement('main'))
    const target = document.body.appendChild(document.createElement('aside'))
    const props = { max }
    host.innerHTML = await serverCache.renderToString(serverCache.View, { props })
    const root = client.hydrateRoot(host, client.View, { props })
    try {
      await root.ready
      expect(target.textContent).toBe('old')
      client.pending.set(true)
      await client.nextTick()
      expect(typeof client.reject).toBe('function')
      client.show.set(false)
      await client.nextTick()
      expect(client.events).toEqual(max === 1 ? ['unmounted'] : [])
      const button = host.querySelector('button')!
      expect(target.childNodes).toHaveLength(0)
      await root.ready
      if (state === 'reactivated') {
        client.show.set(true)
        await client.nextTick()
        expect(target.textContent).toBe('old')
        const error = new Error('active again')
        client.reject(error)
        await expect(root.ready).rejects.toBe(error)
        expect(client.events).toContain('active again')
        return
      }
      client.reject(new Error('late'))
      await new Promise(resolve => setTimeout(resolve, 0))
      await root.ready
      expect(client.events).toEqual(max === 1 ? ['unmounted'] : ['late'])
      button.click()
      await client.nextTick()
      expect(host.querySelector('button')).toBe(button)
      expect(button.textContent).toBe('1')
      expect(target.childNodes).toHaveLength(0)
    } finally {
      root.unmount()
    }
  },
)
