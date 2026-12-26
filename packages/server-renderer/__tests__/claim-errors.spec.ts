// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { hydrateRoot, hydrateRange } from '../../runtime/src/compiler-runtime/hydrate-claim'
import { onOwnerCleanup } from '../../runtime/src/runtime-core/compiled'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('captures a compiled child setup failure and resets only its boundary', async () => {
  const source = `import {signal,onErrorCaptured} from '@rue-js/rue';
    let fail=true;
    const Child=()=>{if(fail)throw new Error('child failed');return <p>recovered</p>};
    export const View=props=>{const error=signal(null);onErrorCaptured(value=>{error.set(value);return false});return error.get()?<button onClick={()=>{fail=false;error.set(null)}}>retry</button>:<Child/>};`
  const browser = compileNodePlan(source, 'hydrate')
  const root = document.createElement('div')
  const handle = browser.mountClaimRoot(root, browser.View)
  await handle.ready
  await expect.poll(() => root.textContent).toBe('retry')
  root.querySelector('button')!.click()
  await expect.poll(() => root.textContent).toBe('recovered')
  handle.unmount()
  expect(root.textContent).toBe('')
})

it('does not let a business boundary swallow a hydration mismatch', () => {
  const browser = compileNodePlan(
    `import {onErrorCaptured} from '@rue-js/rue'; const Child=()=> <p>expected</p>; export const View=()=>{onErrorCaptured(()=>false);return <Child/>}`,
    'hydrate',
  )
  const root = document.createElement('div')
  root.innerHTML = '<p>wrong markers</p>'
  expect(() => browser.hydrateRoot(root, browser.View)).toThrow('hydration mismatch')
  expect(root.textContent).toBe('wrong markers')
})

it('mounts an explicit compiled document error page with a working reset action', async () => {
  const original = document.documentElement
  const browser = compileNodePlan(
    `export {mountDocumentRoot} from '@rue-js/runtime/internal/hydrate'; export const View=props=> <html lang="en"><body><p>{props.error.message}</p><button onClick={props.reset}>retry</button></body></html>`,
    'hydrate',
  )
  let resets = 0
  const root = await browser.mountDocumentRoot(browser.View, {
    props: { error: new Error('document failure'), reset: () => resets++ },
  })
  try {
    expect(document.body.textContent).toContain('document failure')
    document.querySelector('button')!.click()
    expect(resets).toBe(1)
  } finally {
    root.unmount()
    document.replaceChild(original, document.documentElement)
  }
})

it('discards a stale document error page while a navigation has already recovered', async () => {
  const original = document.documentElement
  const browser = compileNodePlan(
    `export {mountDocumentRoot} from '@rue-js/runtime/internal/hydrate'; export const View=async props=>{await props.gate;return <html><body>stale error</body></html>}`,
    'hydrate',
  )
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const abort = new AbortController()
  const pending = browser.mountDocumentRoot(browser.View, { props: { gate }, signal: abort.signal })
  abort.abort()
  release()
  const root = await pending
  expect(root.disposed).toBe(true)
  expect(document.documentElement).toBe(original)
})

it('releases ready when an async child leaves and ignores its later rejection', async () => {
  const browser = compileNodePlan(
    `import { signal } from '@rue-js/rue'
    export const show = signal(true)
    const Child = async props => { await props.gate; return <i>old</i> }
    export const View = props => {
      const count = signal(0)
      return <div>{show.get() ? <Child gate={props.gate}/> : <button onClick={() => count.set(count.get()+1)}>{count.get()}</button>}</div>
    }`,
    'hydrate',
  )
  const host = document.createElement('div')
  let reject!: (error: Error) => void
  const gate = new Promise<void>((_, fail) => {
    reject = fail
  })
  const handle = browser.mountClaimRoot(host, browser.View, { props: { gate } })
  try {
    browser.show.set(false)
    await handle.ready
    reject(new Error('obsolete'))
    const button = host.querySelector('button')!
    button.click()
    await expect.poll(() => button.textContent).toBe('1')
    expect(handle.disposed).toBe(false)
  } finally {
    handle.unmount()
  }
})

it('settles an unmounted async root before its container is reused', async () => {
  const host = document.createElement('div')
  const onMismatch = vi.fn()
  let reject!: (error: Error) => void
  const old = hydrateRoot(
    host,
    () =>
      new Promise((_, fail) => {
        reject = fail
      }),
    { onMismatch },
  )
  old.unmount()
  host.textContent = 'new page'
  await old.ready
  reject(new Error('old root'))
  await Promise.resolve()
  expect(onMismatch).not.toHaveBeenCalled()
  expect(host.textContent).toBe('new page')
})

it('delivers a post-commit async child failure once across sibling waits', async () => {
  const browser = compileNodePlan(
    `import { signal, onError } from '@rue-js/rue'
    export const show = signal(false)
    export const errors = []
    onError(error => errors.push(error))
    const Child = async props => { await props.gate; return <b>done</b> }
    export const View = props => <div>{show.get() ? <section><Child gate={props.bad}/><Child gate={props.slow}/></section> : <i/>}</div>`,
    'hydrate',
  )
  const host = document.createElement('div')
  let reject!: (error: Error) => void
  const bad = new Promise<void>((_, fail) => {
    reject = fail
  })
  const onMismatch = vi.fn()
  const handle = browser.mountClaimRoot(host, browser.View, {
    onMismatch,
    props: { bad, slow: new Promise(() => {}) },
  })
  await handle.ready
  browser.show.set(true)
  await expect.poll(() => host.querySelector('section')).toBeTruthy()
  const error = new Error('active child')
  reject(error)
  await expect(handle.ready).rejects.toBe(error)
  expect(browser.errors).toEqual([error])
  expect(onMismatch).toHaveBeenCalledTimes(1)
  expect(handle.disposed).toBe(true)
})

it.each([true, false])('honors range unmount(%s) when cleanup throws', removeDOM => {
  const host = document.createElement('div')
  host.innerHTML = 'before<!--start--><b>old page</b><!--end-->after'
  const [start, end] = [host.childNodes[1], host.childNodes[3]] as Comment[]
  const error = new Error('cleanup')
  const root = hydrateRange(start, end, () => {
    onOwnerCleanup(() => {
      throw error
    })
    return context => {
      context.next = end
    }
  })
  expect(() => root.unmount(removeDOM)).toThrow(error)
  expect(host.innerHTML).toBe(
    'before<!--start-->' + (removeDOM ? '' : '<b>old page</b>') + '<!--end-->after',
  )
  expect(() => root.unmount()).not.toThrow()
})
