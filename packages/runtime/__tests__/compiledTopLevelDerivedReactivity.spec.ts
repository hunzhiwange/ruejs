// @vitest-environment jsdom

import { resolve } from 'node:path'

import swc from '@swc/core'
import { afterEach, describe, expect, it } from 'vitest'

import * as runtimeRoot from '../src'
import TopLevelDerivedReactivityDemo from '../../../app/pages/examples/home-demos/TopLevelDerivedReactivityDemo'
import {
  lightingSignal,
  studioRecipeRef,
} from '../../../app/pages/examples/home-demos/TopLevelDerivedStore'
import {
  compilerCapabilities,
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const pluginPath = resolve(process.cwd(), 'packages/swc-plugin-rue/swc-plugin-rue.wasm')

const compileTsx = (source: string, filename = 'top-level-derived-reactivity.tsx') =>
  swc.transformSync(source, {
    filename,
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      target: 'es2022',
      experimental: { plugins: [[pluginPath, {}]] },
    },
    module: { type: 'commonjs' },
  }).code

const evaluateWithModules = (
  code: string,
  extraModules: Record<string, unknown> = {},
): Record<string, any> => {
  const mod = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id in extraModules) return extraModules[id]
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      if (id === '@rue-js/rue') return runtimeRoot
      throw new Error(`Unexpected import in test: ${id}`)
    },
    mod,
    mod.exports,
  )
  return mod.exports
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const disposals: Array<() => void> = []

afterEach(() => {
  while (disposals.length > 0) {
    disposals.pop()?.()
  }
  compilerCapabilities.reactive.setReactiveScheduling('frame')
  document.body.innerHTML = ''
})

describe('top-level derived const & varied authoring reactivity', () => {
  it('keeps a filtered picker, its summary and the submitted selection in sync through local helpers', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const filter = runtimeRoot.signal({ group: 'a' })
    const submitted: unknown[] = []
    const code = compileTsx(`
      import { ref } from '@rue-js/rue'
      import { filter, submit } from './store'
      export function Picker() {
        const rows = [{ id: 1, group: 'a' }, { id: 2, group: 'b' }, { id: 3, group: 'b' }]
        const group = filter.get().group
        const initial = ref(group)
        const matches = row => row.group === group
        const visible = rows.filter(matches)
        function summarize() { return { count: visible.length, first: visible[0]?.id } }
        const { count, first = '-' } = summarize()
        const format = () => group + ':' + count
        const title = format()
        return <section>
          <span>{initial.value}</span>
          <button onClick={() => submit({ title, first })}>{title}</button>
          {visible.map(row => <i key={row.id}>{row.id}</i>)}
        </section>
      }
    `)
    const { Picker } = evaluateWithModules(code, {
      './store': { filter, submit: (value: unknown) => submitted.push(value) },
    })
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Picker, host)
    disposals.push(() => {
      mounted.dispose()
      filter.dispose()
    })
    const button = host.querySelector('button')!
    for (const [group, ids] of [
      ['a', [1]],
      ['b', [2, 3]],
      ['none', []],
      ['a', [1]],
    ] as const) {
      filter.set({ group })
      const title = group + ':' + ids.length
      expect(Array.from(host.querySelectorAll('i'), row => row.textContent)).toEqual(
        ids.map(String),
      )
      expect(host.querySelector('span')?.textContent).toBe('a')
      expect(button.textContent).toBe(title)
      button.click()
      expect(submitted.splice(0)).toEqual([{ title, first: ids[0] ?? '-' }])
    }
  })

  it('switches detail sources across destructuring, helper aliases and a hoisted formatter', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const useDraft = runtimeRoot.signal(false)
    const draft = runtimeRoot.signal({ price: 4 })
    const published = runtimeRoot.signal({ price: 10 })
    const code = compileTsx(`
      import { useDraft, draft, published } from './store'
      export function Quote() {
        const { price } = useDraft.get() ? draft.get() : published.get()
        const calculate = () => ({ total: price * 2 })
        const getQuote = calculate
        const { total } = getQuote()
        const text = format()
        function format() { return '$' + total }
        return <output>{text}</output>
      }
    `)
    const { Quote } = evaluateWithModules(code, { './store': { useDraft, draft, published } })
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Quote, host)
    disposals.push(() => {
      mounted.dispose()
      useDraft.dispose()
      draft.dispose()
      published.dispose()
    })
    expect(host.textContent).toBe('$20')
    useDraft.set(true)
    expect(host.textContent).toBe('$8')
    published.set({ price: 12 })
    expect(host.textContent).toBe('$8')
    draft.set({ price: 0 })
    expect(host.textContent).toBe('$0')
    useDraft.set(false)
    expect(host.textContent).toBe('$24')
  })

  it('tracks locale changes only for missing labels in a fixed field schema', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const locale = runtimeRoot.signal('en')
    const code = compileTsx(`
      import { locale, fields } from './store'
      export function Form() {
        const labels = { en: 'Name', zh: '姓名' }
        const language = locale.get()
        const translated = labels[language]
        const getLabel = () => { return translated }
        const fallback = getLabel()
        const { label = fallback } = fields[0]
        const { label: custom = fallback } = fields[1]
        return <form><label>{label}</label><label>{custom}</label></form>
      }
    `)
    const { Form } = evaluateWithModules(code, {
      './store': { locale, fields: [{}, { label: 'ID' }] },
    })
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Form, host)
    disposals.push(() => {
      mounted.dispose()
      locale.dispose()
    })
    expect(host.textContent).toBe('NameID')
    locale.set('zh')
    expect(host.textContent).toBe('姓名ID')
    locale.set('en')
    expect(host.textContent).toBe('NameID')
  })

  it('evaluates native iterator destructuring and defaulted getters once per source change', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const values = runtimeRoot.signal(new Set(['a', 'b', 'c']))
    let reads = 0
    const record = (value?: string) => ({
      get item() {
        reads++
        return value
      },
    })
    const data = runtimeRoot.signal(record('first'))
    const code = compileTsx(`
      import { values, data } from './store'
      export function Panel() {
        const [first, , ...tail] = values.get()
        const { item = 'fallback' } = data.get()
        return <p>{first}/{tail.join(',')}/{item}</p>
      }
    `)
    const { Panel } = evaluateWithModules(code, { './store': { values, data } })
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Panel, host)
    disposals.push(() => {
      mounted.dispose()
      values.dispose()
      data.dispose()
    })
    expect(host.textContent).toBe('a/c/first')
    expect(reads).toBe(1)
    values.set(new Set(['x', 'y', 'z', 'w']))
    data.set(record())
    expect(host.textContent).toBe('x/z,w/fallback')
    expect(reads).toBe(2)
  })

  it('closes a partially consumed iterator and lets defaults read earlier bindings', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const trace: string[] = []
    function* pair(first: string) {
      try {
        yield first
        yield undefined
        throw new Error('read beyond the pattern')
      } finally {
        trace.push(first)
      }
    }
    const values = runtimeRoot.signal(pair('a'))
    const { Panel } = evaluateWithModules(
      compileTsx(`
      import { values } from './store'
      export function Panel() {
        const [first, second = first] = values.get()
        return <p>{first}/{second}</p>
      }
    `),
      { './store': { values } },
    )
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Panel, host)
    disposals.push(() => {
      mounted.dispose()
      values.dispose()
    })
    expect(host.textContent).toBe('a/a')
    values.set(pair('b'))
    expect(host.textContent).toBe('b/b')
    expect(trace).toEqual(['a', 'b'])
  })

  it('retains native patterns in reactive map prefixes', () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    let reads = 0
    const values = runtimeRoot.signal(new Set(['red', 'blue']))
    const data = runtimeRoot.signal({
      get label() {
        reads++
        return 'row'
      },
    })
    const { Panel } = evaluateWithModules(
      compileTsx(`
      import { data, values } from './store'
      export function Panel() {
        return <div>{[1].map(id => {
          const [first, ...tail] = values.get()
          const { label = 'default' } = data.get()
          return <p key={id}>{first}/{tail.length}/{label}</p>
        })}</div>
      }
    `),
      { './store': { values, data } },
    )
    const host = document.createElement('div')
    const mounted = createMountedCompiledTestComponent(Panel, host)
    disposals.push(() => {
      mounted.dispose()
      values.dispose()
      data.dispose()
    })
    expect(host.textContent).toBe('red/1/row')
    expect(reads).toBe(1)
    values.set(new Set(['green']))
    expect(host.textContent).toBe('green/0/row')
  })

  it('keeps cross-module store refs, chained derived consts, destructuring, helpers, and .map prefixes reactive while preserving input focus and ref snapshots', async () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')

    const recipeRef = runtimeRoot.ref({
      archetype: 'anime_female',
      visibility: { head: true, outfit: true } as Record<string, boolean>,
      nested: { badge: undefined as string | undefined },
    })
    const archetypesRef = runtimeRoot.ref([
      { id: 'anime_female', label: '二次元少女母版' },
      { id: 'western_female', label: '欧美写实女性母版' },
    ])
    const tagsRef = runtimeRoot.ref(['PBR', '4K', 'Modular'])
    const themeSig = runtimeRoot.signal('studio-dark')
    const countSig = runtimeRoot.signal(1)
    const studioBag = {
      recipeRef,
      getPath: (key: string) => (key === 'count' ? countSig.get() : 0),
    }

    const source = `
      import { ref, signal, useState, type FC } from '@rue-js/rue'
      import { recipeRef, archetypesRef, tagsRef, themeSig, studioBag } from './studioStore'

      const moduleZoomSig = signal(100)
      const moduleNoteRef = ref('ready')

      export const StudioPanel: FC = () => {
        const current = recipeRef.value.archetype
        const currentMeta = archetypesRef.value.find(a => a.id === current)
        const { visibility: vis, nested: { badge = '默认徽章' } } = studioBag.recipeRef.value
        const [firstTag, secondTag = '备用', ...restTags] = tagsRef.value

        function formatHeader() {
          return \`\${currentMeta?.label ?? current} [\${themeSig.get()}] #\${studioBag.getPath('count')}\`
        }
        const headerText = formatHeader()
        const viewportLabel = \`\${moduleZoomSig.get()}% / \${moduleNoteRef.value}\`

        // Explicit snapshot state must keep its initial value when store mutates
        const initialArchetypeSnapshot = ref(current)

        // Mutated local copy must remain a plain mutable array rather than a computed wrapper
        const localTagsCopy = tagsRef.value.slice()
        localTagsCopy.push('local-tail')

        const [localState, setLocalState] = useState({ pinned: 'anime_female' })

        return (
          <section data-theme={themeSig.get()} data-viewport={viewportLabel}>
            <h2 id="header">{headerText}</h2>
            <p id="badge">{badge}</p>
            <p id="tags">{firstTag}|{secondTag}|{restTags.length}|{localTagsCopy.length}</p>
            <p id="snapshot">{initialArchetypeSnapshot.value}</p>
            <input id="editor-input" defaultValue="keep-focus" />
            <div id="arch-list">
              {archetypesRef.value.map(arch => {
                const active = arch.id === current
                return (
                  <button
                    key={arch.id}
                    data-arch={arch.id}
                    className={active ? 'arch-card is-active' : 'arch-card'}
                    onClick={() => {
                      recipeRef.value = { ...recipeRef.value, archetype: arch.id }
                    }}
                  >
                    {arch.label}
                  </button>
                )
              })}
            </div>
            <div id="destruct-map">
              {archetypesRef.value.map(arch => {
                const { archetype } = studioBag.recipeRef.value
                const active = arch.id === archetype
                return <span key={arch.id} data-darch={arch.id} className={active ? 'on' : 'off'}>{arch.id}</span>
              })}
            </div>
            <div id="state-map">
              {archetypesRef.value.map(arch => {
                const pinned = arch.id === localState.pinned
                return (
                  <i
                    key={arch.id}
                    data-pinned={arch.id}
                    className={pinned ? 'pinned' : 'unpinned'}
                    onClick={() => setLocalState({ pinned: arch.id })}
                  />
                )
              })}
            </div>
            <div id="vis-list">
              {[{ key: 'head', label: '头部' }, { key: 'outfit', label: '服装' }].map(part => {
                const on = vis[part.key] !== false
                return (
                  <b key={part.key} data-part={part.key} className={on ? 'part-on' : 'part-off'}>
                    {part.label}
                  </b>
                )
              })}
            </div>
            <button id="zoom-btn" onClick={() => { moduleZoomSig.set(moduleZoomSig.get() + 25); moduleNoteRef.value = 'zoomed' }}>zoom</button>
          </section>
        )
      }
    `

    const code = compileTsx(source)
    const exports = evaluateWithModules(code, {
      './studioStore': { recipeRef, archetypesRef, tagsRef, themeSig, studioBag },
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const mounted = createMountedCompiledTestComponent(exports.StudioPanel, host, {})
    disposals.push(() => {
      mounted.dispose()
      themeSig.dispose()
      countSig.dispose()
    })

    const input = host.querySelector('#editor-input') as HTMLInputElement
    input.focus()
    expect(document.activeElement).toBe(input)

    expect(host.querySelector('#header')?.textContent).toBe('二次元少女母版 [studio-dark] #1')
    expect(host.querySelector('#badge')?.textContent).toBe('默认徽章')
    expect(host.querySelector('#tags')?.textContent).toBe('PBR|4K|1|4')
    expect(host.querySelector('#snapshot')?.textContent).toBe('anime_female')
    expect(host.querySelector('[data-arch="anime_female"]')?.className).toContain('is-active')
    expect(host.querySelector('[data-arch="western_female"]')?.className).not.toContain('is-active')
    expect(host.querySelector('[data-darch="western_female"]')?.className).toBe('off')
    expect(host.querySelector('[data-part="outfit"]')?.className).toBe('part-on')

    // Click western_female button + update nested store fields, tags, and signals
    ;(host.querySelector('[data-arch="western_female"]') as HTMLButtonElement).click()
    recipeRef.value = {
      ...recipeRef.value,
      visibility: { head: true, outfit: false },
      nested: { badge: '4K写实' },
    }
    tagsRef.value = ['RealHuman']
    themeSig.set('studio-light')
    countSig.set(2)
    ;(host.querySelector('#zoom-btn') as HTMLButtonElement).click()
    ;(host.querySelector('[data-pinned="western_female"]') as HTMLElement).click()
    await flush()

    expect(host.querySelector('#header')?.textContent).toBe('欧美写实女性母版 [studio-light] #2')
    expect(host.querySelector('#badge')?.textContent).toBe('4K写实')
    expect(host.querySelector('#tags')?.textContent).toBe('RealHuman|备用|0|4')
    expect(host.querySelector('#snapshot')?.textContent).toBe('anime_female')
    expect(host.querySelector('section')?.getAttribute('data-viewport')).toBe('125% / zoomed')
    expect(host.querySelector('[data-arch="anime_female"]')?.className).not.toContain('is-active')
    expect(host.querySelector('[data-arch="western_female"]')?.className).toContain('is-active')
    expect(host.querySelector('[data-darch="western_female"]')?.className).toBe('on')
    expect(host.querySelector('[data-pinned="western_female"]')?.className).toBe('pinned')
    expect(host.querySelector('[data-pinned="anime_female"]')?.className).toBe('unpinned')
    expect(host.querySelector('[data-part="outfit"]')?.className).toBe('part-off')

    // Input element identity and focus are preserved across fine-grained updates
    expect(host.querySelector('#editor-input')).toBe(input)
    expect(document.activeElement).toBe(input)
  })

  it('keeps top-level derived consts reactive in default-exported and function-expression components', async () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    const storeRef = runtimeRoot.ref({ mode: 'alpha', count: 3 })

    const defaultFnCode = compileTsx(`
      import { storeRef } from './store'
      export default function DefaultPage() {
        const { mode, count } = storeRef.value
        const summary = \`\${mode}:\${count * 10}\`
        return <div id="default-out">{summary}</div>
      }
    `)
    const fnExprCode = compileTsx(`
      import { type FC } from '@rue-js/rue'
      import { storeRef } from './store'
      export const FnExprComp: FC = function () {
        const currentMode = storeRef.value.mode
        return <span id="fn-expr-out">{currentMode.toUpperCase()}</span>
      }
    `)

    const defaultExports = evaluateWithModules(defaultFnCode, { './store': { storeRef } })
    const fnExprExports = evaluateWithModules(fnExprCode, { './store': { storeRef } })

    const hostA = document.createElement('div')
    const hostB = document.createElement('div')
    document.body.append(hostA, hostB)

    const owner = compilerCapabilities.reactive.createOwner()
    const blockA = compilerCapabilities.reactive.runWithOwner(owner, () =>
      defaultExports.default({}),
    ) as any
    compilerCapabilities.reactive.runWithOwner(owner, () => blockA.__rue_compiled_mount(hostA))

    const mountedB = createMountedCompiledTestComponent(fnExprExports.FnExprComp, hostB, {})
    disposals.push(() => {
      blockA.dispose?.()
      compilerCapabilities.reactive.disposeOwner(owner)
      mountedB.dispose()
    })

    expect(hostA.querySelector('#default-out')?.textContent).toBe('alpha:30')
    expect(hostB.querySelector('#fn-expr-out')?.textContent).toBe('ALPHA')

    storeRef.value = { mode: 'omega', count: 7 }
    await flush()

    expect(hostA.querySelector('#default-out')?.textContent).toBe('omega:70')
    expect(hostB.querySelector('#fn-expr-out')?.textContent).toBe('OMEGA')
  })

  it('mounts and interactively updates the TopLevelDerivedReactivityDemo example component', async () => {
    compilerCapabilities.reactive.setReactiveScheduling('sync')
    studioRecipeRef.value = {
      archetype: 'anime_female',
      visibility: { head: true, outfit: true, weapon: true },
      meta: { badge: undefined },
    }
    lightingSignal.set('三点柔光')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const mounted = createMountedCompiledTestComponent(TopLevelDerivedReactivityDemo as any, host)
    disposals.push(() => mounted.dispose())

    expect(host.querySelector('[data-testid="derived-summary"]')?.textContent).toContain(
      '二次元卡通母版',
    )
    expect(host.textContent).toContain('标准工程预设')

    const buttons = Array.from(host.querySelectorAll('button'))
    const westernBtn = buttons.find(btn => btn.textContent?.includes('欧美写实真人母版'))!
    westernBtn.click()
    await flush()

    expect(host.querySelector('[data-testid="derived-summary"]')?.textContent).toContain(
      '欧美写实真人母版',
    )
    expect(host.textContent).toContain('4K PBR 真人贴图')
    expect(westernBtn.className).toContain('btn-primary')

    const outfitBtn = Array.from(host.querySelectorAll('button')).find(btn =>
      btn.textContent?.includes('主服装'),
    )!
    outfitBtn.click()
    await flush()
    expect(outfitBtn.textContent).toContain('隐藏')
  })
})
