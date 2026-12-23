import { describe, expect, it } from 'vitest'

import VitePluginRue from '../index.mjs'

if (!(globalThis as any).document) {
  ;(globalThis as any).document = { body: { innerHTML: '' } }
}

const createPlugin = () => VitePluginRue({ include: ['/app/'] })

const invokeTransform = async (source: string, id: string) => {
  const plugin = createPlugin()
  const transformHook = plugin.transform

  if (!transformHook) {
    return null
  }

  if (typeof transformHook === 'function') {
    return transformHook.call({} as any, source, id)
  }

  return transformHook.handler.call({} as any, source, id)
}

describe('vite-plugin-rue template syntax transform', () => {
  it.each([
    ['v-if="visible.value"', 'v-if requires a JSX expression'],
    ['r-if={visible.value}', 'Use v-if instead'],
    ['r-for="item in items"', 'Use v-for instead'],
  ])('rejects obsolete syntax %s', async (attr, message) => {
    const source = `export const View = () => <div><span ${attr} /></div>`
    await expect(invokeTransform(source, '/app/View.tsx')).rejects.toThrow(message)
  })

  it('lowers lowercase template v-if / v-for / #slot syntax into existing runtime paths', async () => {
    const source = `
      import { type FC, Slot, ref } from '@rue-js/rue'

      const Panel: FC = () => (
        <section>
          <header><Slot name="title">Fallback</Slot></header>
          <main><Slot>Body</Slot></main>
        </section>
      )

      const Demo: FC = () => {
        const show = ref(true)
        const items = ref([
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ])

        return (
          <Panel>
            <template #title>
              <strong>Named title</strong>
            </template>
            <div>
              <template v-if={show.value}>
                <span>Summary A</span>
                <span>Summary B</span>
              </template>
            </div>
            <ul>
              <template v-for="item in items.value" key={item.id}>
                <li>{item.label}</li>
                <li>{item.label}-meta</li>
              </template>
            </ul>
          </Panel>
        )
      }

      export default Demo
    `

    const result = await invokeTransform(
      source,
      '/Users/Shared/work/dir/data/codes/rue/app/test-fixtures/TemplateSyntax.tsx',
    )

    const code = typeof result === 'string' ? result : String(result?.code ?? '')

    expect(code).toContain('/* RUE_TRANSFORMED */')
    expect(code).not.toContain('#title')
    expect(code).not.toContain('v-if=')
    expect(code).not.toContain('v-for=')
    expect(code).not.toContain('_$createElement("template")')
    expect(code).toContain('Template')
    expect(code).toContain('@rue-js/rue/internal')
    expect(code).toContain('_$mountCompiledSlotFactory')
    expect(code).toContain('_$compiledBranchAt')
    expect(code).toContain('_$reconcileKeyed')
  })
})
