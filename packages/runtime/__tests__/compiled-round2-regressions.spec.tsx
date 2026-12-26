// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import * as runtime from '../src'
import { compileComponent } from './compiled-component-test-utils'
import {
  compilerCapabilities,
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const disposers: Array<() => void> = []

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.()
  document.body.replaceChildren()
  runtime.setReactiveScheduling('frame')
})

function mount(
  source: string,
  options: { exportName?: string; props?: Record<string, unknown> } = {},
) {
  const { exportName = 'View', props = {} } = options
  compilerCapabilities.reactive.setReactiveScheduling('sync')
  const code = compileComponent(source, 'compiled-round2-regressions.tsx')
  const module = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === '@rue-js/rue') return runtime
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      throw new Error(`Unexpected generated import: ${id}`)
    },
    module,
    module.exports,
  )
  const host = document.createElement('div')
  document.body.appendChild(host)
  const mounted = createMountedCompiledTestComponent(module.exports[exportName], host, props)
  disposers.push(mounted.dispose)
  return { code, exports: module.exports, host }
}

describe('compiled round-2 SWC & runtime regressions', () => {
  it('preserves SVG namespaced attributes (xlink:href / xml:lang)', () => {
    const { host } = mount(`
      export function View() {
        return <svg><use xlink:href="#icon" /><text xml:lang="en">x</text></svg>
      }
    `)
    const use = host.querySelector('use')!
    const text = host.querySelector('text')!
    expect(
      use.getAttribute('xlink:href') ?? use.getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
    ).toBe('#icon')
    expect(
      text.getAttribute('xml:lang') ??
        text.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang'),
    ).toBe('en')
  })

  it('omits static null, undefined, and false attribute literals', () => {
    const { host } = mount(`
      export function View() {
        return <div className={null} data-n={null} title={undefined} aria-label={null} dir={false}>x</div>
      }
    `)
    const div = host.querySelector('div')!
    expect(div.hasAttribute('class')).toBe(false)
    expect(div.hasAttribute('data-n')).toBe(false)
    expect(div.hasAttribute('title')).toBe(false)
    expect(div.hasAttribute('aria-label')).toBe(false)
    expect(div.hasAttribute('dir')).toBe(false)
  })

  it('decodes HTML entities in JSX attribute strings', () => {
    const { host } = mount(`
      export function View() {
        return <div title="a &amp; b &quot;c&quot;" data-x="&lt;tag&gt;">x</div>
      }
    `)
    const div = host.querySelector('div')!
    expect(div.getAttribute('title')).toBe('a & b "c"')
    expect(div.getAttribute('data-x')).toBe('<tag>')
  })

  it('keeps a later spread higher priority than an earlier dynamic attribute after updates', () => {
    const { host, exports } = mount(`
      import { ref } from '@rue-js/rue'
      export const cls = ref('a')
      export const extra = { class: 'from-spread' }
      export function View() {
        return <div class={cls.value} {...extra}>x</div>
      }
    `)
    const div = host.querySelector('div')!
    expect(div.getAttribute('class')).toBe('from-spread')
    exports.cls.value = 'b'
    expect(div.getAttribute('class')).toBe('from-spread')
  })

  it('restores an earlier static attribute when removing a key from a spread', () => {
    const { host, exports } = mount(`
      import { ref } from '@rue-js/rue'
      export const extra = ref<Record<string, string>>({ id: 'from-spread' })
      export function View() {
        return <div id="base" {...extra.value}>x</div>
      }
    `)
    const div = host.querySelector('div')!
    expect(div.id).toBe('from-spread')
    exports.extra.value = {}
    expect(div.id).toBe('base')
  })

  it('preserves later spread precedence across multiple spreads on update', () => {
    const { host, exports } = mount(`
      import { ref } from '@rue-js/rue'
      export const first = ref<Record<string, string>>({ id: 'a1', title: 't1' })
      export const second = ref<Record<string, string>>({ id: 'b1', title: 't2' })
      export function View() {
        return <div {...first.value} {...second.value}>x</div>
      }
    `)
    const div = host.querySelector('div')!
    expect(div.id).toBe('b1')
    expect(div.title).toBe('t2')
    exports.first.value = { id: 'a2' }
    expect(div.id).toBe('b1')
    expect(div.title).toBe('t2')
  })

  it('forwards an absent optional event prop without throwing or fabricating a function', () => {
    const errors: unknown[] = []
    const onWindowError = (event: ErrorEvent) => {
      errors.push(event.error)
      event.preventDefault()
    }
    window.addEventListener('error', onWindowError)
    try {
      const { host } = mount(`
        function Child(props) {
          return <span>{typeof props.onTap}</span>
        }
        export function View(props) {
          return (
            <div>
              <button onMouseDown={props.onDown}>x</button>
              <Child onTap={props.onTap} />
            </div>
          )
        }
      `)
      host.querySelector('button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(errors).toEqual([])
      expect(host.querySelector('span')!.textContent).toBe('undefined')
    } finally {
      window.removeEventListener('error', onWindowError)
    }
  })

  it('mounts a ref holding a JSX element instead of stringifying it', () => {
    const { host } = mount(`
      import { ref } from '@rue-js/rue'
      export function View() {
        const content = ref(<span>hello</span>)
        return <div>{content.value}</div>
      }
    `)
    expect(host.querySelector('span')?.textContent).toBe('hello')
  })

  it('mounts a helper returning a member expression with JSX instead of stringifying it', () => {
    const { host } = mount(`
      import { ref } from '@rue-js/rue'
      const getEl = (box) => box.el
      export function View() {
        const box = ref({ el: <b>bold</b> })
        return <div>{getEl(box.value)}</div>
      }
    `)
    expect(host.querySelector('b')?.textContent).toBe('bold')
  })

  it('omits null and undefined for vapor fallback dynamic attributes instead of stringifying them', () => {
    const { host } = mount(`
      import { ref } from '@rue-js/rue'
      export const val = ref<string | null>(null)
      export function View() {
        return <div dangerouslySetInnerHTML={{ __html: 'x' }} data-v={val.value} title={val.value} />
      }
    `)
    const div = host.querySelector('div')!
    expect(div.hasAttribute('data-v')).toBe(false)
    expect(div.hasAttribute('title')).toBe(false)
  })

  it('renders dynamic 0 && <JSX /> consistently inside component children', () => {
    const { host } = mount(`
      import { ref } from '@rue-js/rue'
      export const count = ref(0)
      function Box(props) {
        return <div>{props.children}</div>
      }
      export function View() {
        return <Box>{count.value && <span>yes</span>}</Box>
      }
    `)
    expect(host.textContent).toBe('0')
  })

  it('evaluates JSX expressions in a hoisted template in source order', () => {
    const { exports } = mount(`
      export const log = []
      const read = (name) => { log.push(name); return name }
      export function View() {
        return <div><span>{read('child')}</span><i title={read('attr')} /></div>
      }
    `)
    expect(exports.log).toEqual(['child', 'attr'])
  })

  it('lowers zero-arg arrow IIFE conditional branches to _$compiledBranchAt and preserves checkbox across same-branch updates', () => {
    const { host, exports, code } = mount(`
      import { signal } from '@rue-js/rue'
      export const mode = signal('text')
      export const tick = signal(0)
      export function View() {
        return (
          <div>
            {(() => {
              tick.get()
              return mode.get() === 'text' ? <input type="text" value="hello" /> : <input type="checkbox" />
            })()}
          </div>
        )
      }
    `)
    expect(code).toContain('_$compiledBranchAt')
    const textInput = host.querySelector<HTMLInputElement>('input[type="text"]')!
    textInput.focus()
    textInput.setSelectionRange(2, 4)

    exports.mode.set('checkbox')
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(checkbox).not.toBeNull()

    checkbox.checked = true
    exports.tick.set(1)
    expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')).toBe(checkbox)
    expect(checkbox.checked).toBe(true)
  })
})
