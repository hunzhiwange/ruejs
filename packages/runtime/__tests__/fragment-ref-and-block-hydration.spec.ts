// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import * as runtime from '../src'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import { _$compiledBranch, _$compiledRoot, type BlockRecord } from '../src/compiler-runtime/block'
import { _$compiledFragmentRef } from '../src/compiler-runtime/fragment-ref'
import { hydrateBlocks, resumeElement } from '../src/compiler-runtime/block-hydration'
import { appendChild, createElement, createTextNode } from '../src/compiler-runtime/dom.browser'
import {
  _$compiledText,
  createOwner,
  disposeOwner,
  runWithOwner,
  signal,
} from '../src/runtime-core/compiled'

const create = (tag: string) => document.createElement(tag)

describe('Fragment ref hydration, native ref() support and mixed text block hydration', () => {
  it('populates Fragment ref with claimed elements and bounds end marker locally during block hydration', async () => {
    const host = create('main')
    host.innerHTML =
      '<section data-rb="a">A</section><article data-rb="b">B</article><footer data-rb="c">C</footer>'
    document.body.append(host)
    const section = host.querySelector('section')!
    const article = host.querySelector('article')!
    const footer = host.querySelector('footer')!

    const showExtra = signal(false)
    const group = runtime.useRef<readonly Element[] | null>(null)
    const rueGroup = runtime.ref<readonly Element[] | null>(null)
    const mountedSnapshots: Array<readonly Element[] | null> = []

    const owner = createOwner()
    let block: BlockRecord | undefined
    try {
      hydrateBlocks(host, () => {
        block = runWithOwner(owner, () =>
          _$compiledFragmentRef(group, parent => {
            runtime.onMounted(() => {
              mountedSnapshots.push(group.current ? [...group.current] : null)
              mountedSnapshots.push(rueGroup.value ? [...rueGroup.value] : null)
            })
            const inner = _$compiledFragmentRef(rueGroup, innerParent => {
              appendChild(innerParent, resumeElement('a', createElement, 'section', innerParent))
              appendChild(innerParent, resumeElement('b', createElement, 'article', innerParent))
              const branch = _$compiledBranch(() =>
                showExtra.get()
                  ? {
                      __rue_compiled_branch_key: 'extra',
                      create: () =>
                        _$compiledRoot(p => {
                          const aside = createElement('aside', p)
                          aside.textContent = 'extra'
                          appendChild(p!, aside)
                          return [aside, aside]
                        }),
                    }
                  : {
                      __rue_compiled_branch_key: 'empty',
                      create: () => _$compiledRoot(() => [null, null]),
                    },
              )
              branch.__rue_compiled_mount(innerParent)
            })
            inner.__rue_compiled_mount(parent)
          }),
        )
        runWithOwner(owner, () => block!.__rue_compiled_mount(host))
      })

      expect(mountedSnapshots).toEqual([
        [section, article],
        [section, article],
      ])
      expect(group.current).toEqual([section, article])
      expect(rueGroup.value).toEqual([section, article])
      expect(section.isConnected).toBe(true)
      expect(article.isConnected).toBe(true)
      expect(footer.isConnected).toBe(true)

      const comments = Array.from(host.childNodes).filter(
        (node): node is Comment => node.nodeType === 8 && node.nodeValue === 'rue:fragment:end',
      )
      expect(comments).toHaveLength(2)
      const outerEnd = comments.at(-1)!
      expect(outerEnd.nextSibling).toBe(footer)

      showExtra.set(true)
      await runtime.nextTick()
      const aside = host.querySelector('aside')!
      expect(aside).toBeTruthy()
      expect(group.current).toEqual([section, article, aside])
      expect(rueGroup.value).toEqual([section, article, aside])
      expect(outerEnd.nextSibling).toBe(footer)

      block!.dispose()
      disposeOwner(owner)
      expect(group.current).toBeNull()
      expect(rueGroup.value).toBeNull()
      expect(footer.parentNode).toBe(host)
    } finally {
      block?.dispose()
      disposeOwner(owner)
      host.remove()
    }
  })

  it('supports Rue native ref() object with .value on mount, updates and disposal', async () => {
    const code = compileComponent(
      `import { Fragment, ref, onMounted } from '@rue-js/rue'
       export const state = { mounted: null }
       export function Example() {
         const group = ref(null)
         const ids = ref([1, 2])
         state.group = group
         state.set = values => { ids.value = values }
         onMounted(() => { state.mounted = group.value ? [...group.value] : null })
         return <Fragment ref={group}>
           {ids.value.map(id => <article key={id}>{id}</article>)}
         </Fragment>
       }`,
      'fragment-native-ref.tsx',
    )
    const exports = {} as {
      Example(): BlockRecord
      state: {
        group: { value: readonly Element[] | null }
        mounted: readonly Element[] | null
        set(ids: number[]): void
      }
    }
    new Function('require', 'exports', code)(
      (id: string) => (id === '@rue-js/rue' ? runtime : resolveCompilerCapability(id)),
      exports,
    )

    const host = create('main')
    const { dispose } = createMountedCompiledTestComponent(exports.Example, host)
    try {
      const elements = exports.state.group.value!
      expect(Array.isArray(elements)).toBe(true)
      expect(elements.map(el => el.textContent)).toEqual(['1', '2'])
      expect(exports.state.mounted).toEqual(elements)

      for (const ids of [[2, 3, 1], [3], [], [4, 5]]) {
        exports.state.set(ids)
        await runtime.nextTick()
        expect(exports.state.group.value).toBe(elements)
        expect(elements.map(el => el.textContent)).toEqual(ids.map(String))
        expect(elements).toEqual(Array.from(host.children))
      }

      dispose()
      expect(exports.state.group.value).toBeNull()
      expect(elements).toEqual([])
      expect(host.childNodes).toHaveLength(0)
    } finally {
      dispose()
    }
  })

  it('preserves sibling order for leading empty dynamic text and keeps same-value reactive Text live after block hydration', async () => {
    const host = create('main')
    host.innerHTML =
      '<h1 data-rb="title">Hello<span data-rb="bang">!</span></h1><h2 data-rb="heading">Hello<span data-rb="mark">!</span></h2>'
    document.body.append(host)
    const originalH1 = host.querySelector('h1')!
    const originalBang = host.querySelector('h1 span')!
    const originalH2 = host.querySelector('h2')!
    const originalMark = host.querySelector('h2 span')!

    const prefix = signal('')
    const label = signal('Hello')
    const owner = createOwner()

    try {
      let prefixText!: Text
      let labelText!: Text
      hydrateBlocks(host, () => {
        runWithOwner(owner, () => {
          const h1 = resumeElement('title', createElement, 'h1', host)
          expect(h1).toBe(originalH1)
          prefixText = createTextNode('')
          _$compiledText(prefixText, () => prefix.get())
          appendChild(h1, prefixText)
          appendChild(h1, createTextNode('Hello'))
          const bang = resumeElement('bang', createElement, 'span', h1)
          expect(bang).toBe(originalBang)
          appendChild(h1, bang)

          const h2 = resumeElement('heading', createElement, 'h2', host)
          expect(h2).toBe(originalH2)
          labelText = createTextNode('')
          _$compiledText(labelText, () => label.get())
          appendChild(h2, labelText)
          const mark = resumeElement('mark', createElement, 'span', h2)
          expect(mark).toBe(originalMark)
          appendChild(h2, mark)
        })
      })

      expect(originalH1.textContent).toBe('Hello!')
      expect(originalH1.lastChild).toBe(originalBang)
      expect(originalH2.textContent).toBe('Hello!')
      expect(labelText.isConnected).toBe(true)

      prefix.set('Say: ')
      label.set('World')
      await runtime.nextTick()

      expect(originalH1.textContent).toBe('Say: Hello!')
      expect(originalH1.lastChild).toBe(originalBang)
      expect(originalH2.textContent).toBe('World!')
      expect(originalH2.lastChild).toBe(originalMark)
    } finally {
      disposeOwner(owner)
      host.remove()
    }
  })
})
