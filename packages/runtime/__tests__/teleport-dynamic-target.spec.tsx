// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import * as runtime from '../src'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import type { BlockRecord } from '../src/compiler-runtime/block'

function evaluateTeleportFixture<T extends Record<string, unknown>>(source: string): T {
  const code = compileComponent(source, 'teleport-dynamic-target-fixture.tsx')
  const module = { exports: {} as T }
  new Function('require', 'module', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? runtime : resolveCompilerCapability(id)),
    module,
    module.exports,
  )
  return module.exports
}

afterEach(() => {
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
})

describe('Teleport dynamic target cleanup and late sibling target resolution', () => {
  it('detaches teleported DOM from previous container when target becomes null or missing', () => {
    setReactiveScheduling('sync')
    document.body.innerHTML = '<main></main><aside id="box-a"></aside><aside id="box-b"></aside>'

    const app = evaluateTeleportFixture<{
      target: { set(value: string | ParentNode | null): void }
      disabled: { set(value: boolean): void }
      group: { current: readonly Element[] | null }
      state: { mounts: number; unmounts: number; count: { get(): number } }
      View: () => BlockRecord
    }>(`
      import { Fragment, Teleport, onUnmounted, signal, useRef } from '@rue-js/rue'

      export const target = signal('#box-a')
      export const disabled = signal(false)
      export const group = useRef(null)
      export const state = { mounts: 0, unmounts: 0, count: signal(0) }

      function StatefulPortalChild() {
        state.mounts++
        onUnmounted(() => {
          state.unmounts++
        })
        return (
          <button
            type="button"
            className="portal-btn"
            onClick={() => state.count.set(state.count.get() + 1)}
          >
            <input value="initial" />
            <span>{state.count.get()}</span>
          </button>
        )
      }

      export function View() {
        return (
          <Fragment ref={group}>
            <Teleport to={target.get()} disabled={disabled.get()}>
              <StatefulPortalChild />
            </Teleport>
          </Fragment>
        )
      }
    `)

    const main = document.querySelector('main')!
    const boxA = document.querySelector('#box-a')!
    const boxB = document.querySelector('#box-b')!
    const mounted = createMountedCompiledTestComponent(app.View, main)

    const button = boxA.querySelector('button.portal-btn') as HTMLButtonElement
    const input = boxA.querySelector('input') as HTMLInputElement
    expect(button).not.toBeNull()
    expect(input).not.toBeNull()
    expect(boxB.childNodes).toHaveLength(0)
    expect(app.group.current).toEqual([])
    expect(app.state.mounts).toBe(1)
    expect(app.state.unmounts).toBe(0)

    input.value = 'preserved'
    button.click()
    expect(button.querySelector('span')!.textContent).toBe('1')

    // #box-a -> null: previous container must be cleared immediately while keeping state parked
    app.target.set(null)
    expect(boxA.querySelector('button.portal-btn')).toBeNull()
    expect(boxA.childNodes).toHaveLength(0)
    expect(boxB.childNodes).toHaveLength(0)
    expect(document.querySelector('button.portal-btn')).toBeNull()
    expect(app.group.current).toEqual([])
    expect(app.state.unmounts).toBe(0)

    // null -> #box-b: remounts the exact same stateful DOM nodes into #box-b
    app.target.set('#box-b')
    expect(boxA.childNodes).toHaveLength(0)
    expect(boxB.querySelector('button.portal-btn')).toBe(button)
    expect(input.value).toBe('preserved')
    expect(button.querySelector('span')!.textContent).toBe('1')
    expect(app.group.current).toEqual([])
    expect(app.state.mounts).toBe(1)
    expect(app.state.unmounts).toBe(0)

    // #box-b -> #missing: previous container must be cleared immediately
    app.target.set('#missing')
    expect(boxB.querySelector('button.portal-btn')).toBeNull()
    expect(boxB.childNodes).toHaveLength(0)
    expect(document.querySelector('button.portal-btn')).toBeNull()
    expect(app.group.current).toEqual([])
    expect(app.state.unmounts).toBe(0)

    // #missing + disabled=true: restores inline inside <main> and syncs outer <Fragment ref>
    app.disabled.set(true)
    expect(main.querySelector('button.portal-btn')).toBe(button)
    expect(input.value).toBe('preserved')
    expect(button.querySelector('span')!.textContent).toBe('1')
    expect(app.group.current).toEqual([button])

    // disabled=false (still #missing): detaches back from <main> and syncs outer <Fragment ref>
    app.disabled.set(false)
    expect(main.querySelector('button.portal-btn')).toBeNull()
    expect(document.querySelector('button.portal-btn')).toBeNull()
    expect(app.group.current).toEqual([])
    expect(app.state.unmounts).toBe(0)

    // Unmounting Teleport while parked must dispose the parked block cleanly
    mounted.dispose()
    expect(app.state.unmounts).toBe(1)
    expect(document.querySelector('button.portal-btn')).toBeNull()
    expect(app.group.current).toBeNull()
  })

  it('resolves late sibling target selector declared after Teleport in the same component tree', async () => {
    setReactiveScheduling('sync')
    document.body.innerHTML = '<main></main>'

    const app = evaluateTeleportFixture<{
      View: () => BlockRecord
    }>(`
      import { Teleport } from '@rue-js/rue'

      export function View() {
        return (
          <>
            <Teleport to="#after">
              <span className="teleported">late-sibling</span>
            </Teleport>
            <div id="after" />
          </>
        )
      }
    `)

    const main = document.querySelector('main')!
    const mounted = createMountedCompiledTestComponent(app.View, main)

    await Promise.resolve()
    const after = document.querySelector('#after')
    expect(after).not.toBeNull()
    expect(after!.querySelector('.teleported')?.textContent).toBe('late-sibling')

    mounted.dispose()
    expect(document.querySelector('#after')).toBeNull()
    expect(document.querySelector('.teleported')).toBeNull()
  })

  it('does not mount or leak when disposed before deferred sibling target resolution runs', async () => {
    setReactiveScheduling('sync')
    document.body.innerHTML = '<main></main>'

    const app = evaluateTeleportFixture<{
      state: { mounts: number; unmounts: number }
      View: () => BlockRecord
    }>(`
      import { Teleport, onUnmounted } from '@rue-js/rue'

      export const state = { mounts: 0, unmounts: 0 }

      function EphemeralChild() {
        state.mounts++
        onUnmounted(() => {
          state.unmounts++
        })
        return <span className="ephemeral">should-not-mount</span>
      }

      export function View() {
        return (
          <>
            <Teleport to="#after">
              <EphemeralChild />
            </Teleport>
            <div id="after" />
          </>
        )
      }
    `)

    const main = document.querySelector('main')!
    const mounted = createMountedCompiledTestComponent(app.View, main)
    mounted.dispose()

    // Even if a matching container exists when the queued microtask fires, nothing may mount
    const lingering = document.createElement('div')
    lingering.id = 'after'
    document.body.appendChild(lingering)

    await Promise.resolve()
    await Promise.resolve()

    expect(app.state.mounts).toBe(0)
    expect(app.state.unmounts).toBe(0)
    expect(lingering.childNodes).toHaveLength(0)
    expect(document.querySelector('.ephemeral')).toBeNull()
  })
})
