// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import swc from '@swc/core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as compiledRuntime from '../src/internal'
import * as runtimeRoot from '../src'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import NestedSetupRegionsDemo from '../../../app/pages/examples/home-demos/NestedSetupRegionsDemo'

type ControlFlowModule = {
  Region: (props: { phase: 'empty' | 'active' }) => compiledRuntime.CompiledComponentHandle<{
    phase: 'empty' | 'active'
  }>
  trace: {
    cleanupRuns: number
    setState(value: 'left' | 'right'): void
    setupRuns: number
  }
}

const pluginPath = resolve(process.cwd(), 'packages/swc-plugin-rue/swc-plugin-rue.wasm')

const source = `
import { onScopeDispose, ref } from '@rue-js/rue'

export const trace = {
  cleanupRuns: 0,
  setupRuns: 0,
  setState: value => {},
}

function createInitialState() {
  trace.setupRuns += 1
  onScopeDispose(() => trace.cleanupRuns += 1)
  return 'left'
}

export function Region(props) {
  if (props.phase === 'empty') return <p data-branch="empty">empty</p>

  const state = ref(createInitialState())
  trace.setState = value => state.value = value
  if (state.value === 'left') return <p data-branch="left">left</p>
  return <p data-branch="right">right</p>
}
`

const compile = (moduleType: 'es6' | 'commonjs', input = source): string => {
  expect(readFileSync(pluginPath).byteLength).toBeGreaterThan(0)
  return swc.transformSync(input, {
    filename: 'compiled-control-flow-setup.tsx',
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      target: 'es2020',
      transform: {
        react: {
          runtime: 'automatic',
          importSource: '@rue-js',
          development: false,
          throwIfNamespace: false,
        },
      },
      experimental: {
        plugins: [[pluginPath, {}]],
      },
    },
    module: { type: moduleType },
  }).code
}

const loadFixture = (input: string) => {
  const module = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', compile('commonjs', input))(
    (id: string) => {
      if (id === '@rue-js/rue') return runtimeRoot
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      throw new Error(`Unexpected generated import: ${id}`)
    },
    module,
    module.exports,
  )
  return module.exports
}

afterEach(() => {
  compiledRuntime.setReactiveScheduling('frame')
  runtimeRoot.setReactiveScheduling('frame')
  document.body.innerHTML = ''
})

describe('compiled control-flow setup regions', () => {
  it('updates, releases and reopens channels in the nested setup demo', () => {
    compiledRuntime.setReactiveScheduling('sync')
    const host = document.createElement('main')
    const mounted = createMountedCompiledTestComponent(NestedSetupRegionsDemo, host)
    try {
      const button = (label: string) => {
        const match = Array.from(host.querySelectorAll('button')).find(
          node => node.textContent === label,
        )
        expect(match).toBeDefined()
        match!.click()
      }
      button('更新版本')
      expect(host.textContent).toContain('通道 2 · 打开于第 1 版 · 当前第 2 版')
      button('关闭通道 2')
      expect(host.textContent).toContain('最近清理：通道 2')
      button('打开通道 2')
      expect(host.textContent).toContain('通道 2 · 打开于第 2 版 · 当前第 2 版')
      button('模拟断线')
      expect(host.querySelector('[role=status]')?.textContent).toBe('通道 2 已断开')
      button('更新版本')
      button('恢复连接')
      expect(host.textContent).toContain('通道 1 · 打开于第 1 版 · 当前第 3 版')
      expect(host.textContent).toContain('通道 2 · 打开于第 3 版 · 当前第 3 版')
    } finally {
      mounted.dispose()
    }
  })

  it('tracks nested iterations and switch fallthrough across prop updates and disposes exited sites', () => {
    compiledRuntime.setReactiveScheduling('sync')
    const source = `
      import { ref, onScopeDispose } from '@rue-js/rue'
      export const events = []
      function init(key) {
        events.push('+' + key)
        onScopeDispose(() => events.push('-' + key))
        return key
      }
      export function Rows(props) {
        let text = ''
        outer: for (const row of props.rows) {
          for (const cell of row) {
            switch (cell) {
              case 'skip': continue
              case 'end': break outer
              case 'extra': text += '*'
              default: {
                const saved = ref(init(cell))
                text += saved.value + props.label
              }
            }
          }
        }
        return <p>{text}</p>
      }`
    const { Rows, events } = loadFixture(source)
    const props = {
      rows: [
        ['skip', 'b'],
        ['extra', 'end', 'never'],
      ],
      label: '1',
    }
    const handle = Rows(props)
    const host = document.createElement('main')
    handle.__rue_compiled_mount(host)
    expect(host.textContent).toBe('b1*extra1')
    expect(events).toEqual(['+b', '+extra'])
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ ...props, label: '2' })
    expect(host.textContent).toBe('b2*extra2')
    expect(events).toEqual(['+b', '+extra'])
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ rows: [['a', 'changed']], label: '3' })
    expect(host.textContent).toBe('a3b3')
    expect(events).toEqual(['+b', '+extra', '+a', '-extra'])
    handle.dispose()
    handle.dispose()
    expect(events.slice(4).sort()).toEqual(['-a', '-b'])
  })

  it.each([
    'for (let i = 0; i < props.count; i++) { BODY }',
    'let i = 0; while (i < props.count) { BODY; i++ }',
    'let i = 0; if (props.count > 0) do { BODY; i++ } while (i < props.count)',
    'for (const i in Array.from({ length: props.count })) { BODY }',
  ])('disposes positional loop state when the loop shrinks: %s', loop => {
    compiledRuntime.setReactiveScheduling('sync')
    const source = `
      import { onScopeDispose as release } from '@rue-js/rue'
      export const disposed = []
      function track(id) { release(() => disposed.push(id)) }
      export const Loop = props => {
        let text = ''
        ${loop.replace('BODY', 'const id = Number(i); track(id); text += props.label')}
        if (!props.count) return
        return <p>{text}</p>
      }`
    const { Loop, disposed } = loadFixture(source)
    const handle = Loop({ count: 3, label: 'a' })
    const host = document.createElement('main')
    handle.__rue_compiled_mount(host)
    expect(host.textContent).toBe('aaa')
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ count: 2, label: 'b' })
    expect(host.textContent).toBe('bb')
    expect(disposed).toEqual([2])
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ count: 0, label: 'c' })
    expect(host.textContent).toBe('')
    expect(disposed.sort()).toEqual([0, 1, 2])
    handle.dispose()
    expect(disposed).toHaveLength(3)
  })

  it.each([
    ['export default function Panel(props)', 'default'],
    ['export default props =>', 'default'],
    ['export const Panel = function(props)', 'Panel'],
  ])('updates nested setup through %s', (declaration, name) => {
    compiledRuntime.setReactiveScheduling('sync')
    const mod = loadFixture(`
      import { ref, onScopeDispose } from '@rue-js/rue'
      export const released = []
      ${declaration} {
        switch (props.visible) {
          case true: {
            const first = ref(props.label)
            onScopeDispose(() => released.push(first.value))
            return <p>{first.value}/{props.label}</p>
          }
          default: return null
        }
      }`)
    const handle = mod[name]({ visible: true, label: 'first' })
    const host = document.createElement('main')
    handle.__rue_compiled_mount(host)
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ visible: true, label: 'next' })
    expect(host.textContent).toBe('first/next')
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ visible: false, label: 'last' })
    expect(mod.released).toEqual(['first'])
    handle.dispose()
    expect(mod.released).toEqual(['first'])
  })

  it('gives setup in a repeated test a position and keeps nested callbacks outside the selector', () => {
    compiledRuntime.setReactiveScheduling('sync')
    const { Header, released } = loadFixture(`
      import { ref, onScopeDispose } from '@rue-js/rue'
      export const released = []
      function initialize(index) {
        onScopeDispose(() => released.push(index))
        return index
      }
      export function Header(props) {
        let text = ''
        for (let i = 0; i < props.count && ref(initialize(i)).value === i; i++) {
          text += props.label
        }
        return <p>{text}</p>
      }`)
    const handle = Header({ count: 2, label: 'a' })
    const host = document.createElement('main')
    handle.__rue_compiled_mount(host)
    expect(host.textContent).toBe('aa')
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ count: 1, label: 'b' })
    expect(host.textContent).toBe('b')
    expect(released).toEqual([1])
    handle.dispose()
    expect(released).toEqual([1, 0])
  })

  it('preserves caught setup exceptions and finally overrides, including cleanup on a failed initializer', () => {
    compiledRuntime.setReactiveScheduling('sync')
    const source = `
      import { ref, onScopeDispose } from '@rue-js/rue'
      export const events = []
      function start(key, fail) {
        events.push('+' + key)
        onScopeDispose(() => events.push('-' + key))
        if (fail) throw new Error('bad')
        return key
      }
      export function Guard(props) {
        try {
          const value = ref(start('try', props.fail))
          return <p>{value.value}/{props.label}</p>
        } catch (err) {
          const error = ref(start(err.message, false))
          return <p>{error.value}/{props.label}</p>
        } finally {
          if (props.override) {
            onScopeDispose(() => events.push('-finally'))
            return <p>override</p>
          }
        }
      }`
    const { Guard, events } = loadFixture(source)
    const handle = Guard({ fail: true, label: 'a', override: false })
    const host = document.createElement('main')
    handle.__rue_compiled_mount(host)
    expect(host.textContent).toBe('bad/a')
    expect(events).toEqual(['+try', '-try', '+bad'])
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({
      fail: false,
      label: 'a',
      override: false,
    })
    expect(host.textContent).toBe('try/a')
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({
      fail: false,
      label: 'b',
      override: true,
    })
    expect(host.textContent).toBe('override')
    expect(events.slice(-2)).toEqual(['+try', '-bad'])
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({
      fail: false,
      label: 'c',
      override: false,
    })
    expect(host.textContent).toBe('try/c')
    handle.dispose()
    expect(events).toEqual(['+try', '-try', '+bad', '+try', '-bad', '-finally', '-try'])
  })

  it('keeps_compiled_only_branches_off_the_vapor_hook_path', () => {
    const output = compile(
      'es6',
      `
        export function PlainBranch(props) {
          if (props.active) return <p>active</p>
          return <p>idle</p>
        }
      `,
    )

    expect(output).toContain('from "@rue-js/rue/internal/component"')
    expect(output).toContain('_$compiledBranch(')
    expect(output).not.toContain('_$withCompiledHookScope(')
    expect(output).not.toContain('useSetup(')
    expect(output).not.toContain('watchEffect(')
    expect(output).not.toContain('@rue-js/runtime-vapor')
    expect(output).not.toContain('from "@rue-js/rue/vapor"')
    expect(output).not.toContain('@rue-js/jsx-runtime')
  })

  it('tracks setup once and commits each branch transition with one host insertion', () => {
    compiledRuntime.setReactiveScheduling('sync')
    runtimeRoot.setReactiveScheduling('sync')

    const esm = compile('es6')
    expect(esm).toContain('_$compiledBranch(')
    expect(esm).toContain('_$withCompiledHookScope(')
    expect(esm).toContain('_$compiledSetup(')
    expect(esm).not.toContain('vapor(')
    expect(esm).not.toContain('_$createElement')
    expect(esm).not.toContain('_$compiledMarkComponentRenderReactive')

    const compiled = loadFixture(source) as ControlFlowModule
    const handle = compiled.Region({ phase: 'empty' })
    const host = document.createElement('main')
    const insertBefore = vi.spyOn(host, 'insertBefore')
    document.body.appendChild(host)
    handle.__rue_compiled_mount(host)

    expect(host.querySelector('[data-branch]')?.textContent).toBe('empty')
    expect(compiled.trace).toMatchObject({ setupRuns: 0, cleanupRuns: 0 })
    expect(insertBefore).toHaveBeenCalledTimes(1)

    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ phase: 'active' })
    expect(host.querySelector('[data-branch]')?.textContent).toBe('left')
    expect(compiled.trace).toMatchObject({ setupRuns: 1, cleanupRuns: 0 })
    expect(insertBefore).toHaveBeenCalledTimes(2)

    compiled.trace.setState('right')
    expect(host.querySelectorAll('[data-branch]')).toHaveLength(1)
    expect(host.querySelector('[data-branch]')?.textContent).toBe('right')
    expect(compiled.trace).toMatchObject({ setupRuns: 1, cleanupRuns: 0 })
    expect(insertBefore).toHaveBeenCalledTimes(3)

    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ phase: 'empty' })
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ phase: 'active' })
    expect(host.querySelectorAll('[data-branch]')).toHaveLength(1)
    expect(host.querySelector('[data-branch]')?.textContent).toBe('right')
    expect(compiled.trace).toMatchObject({ setupRuns: 1, cleanupRuns: 0 })
    expect(insertBefore).toHaveBeenCalledTimes(5)

    handle.dispose()
    handle.dispose()
    expect(host.childNodes).toHaveLength(0)
    expect(compiled.trace.cleanupRuns).toBe(1)

    compiled.trace.setState('left')
    handle[compiledRuntime.RUE_COMPILED_UPDATE_PROPS_KEY]({ phase: 'empty' })
    expect(host.childNodes).toHaveLength(0)
    expect(compiled.trace).toMatchObject({ setupRuns: 1, cleanupRuns: 1 })
    expect(insertBefore).toHaveBeenCalledTimes(5)
  })
})
