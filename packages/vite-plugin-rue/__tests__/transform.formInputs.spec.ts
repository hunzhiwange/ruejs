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

describe('JSX form bindings', () => {
  it('preserves explicit input conversions and component callbacks', async () => {
    const result = await invokeTransform(
      `
      import { ref } from '@rue-js/rue'
      import Field from './Field'
      const text = ref('Rue')
      const age = ref(18)
      export const Demo = () => (
        <section>
          <p>编辑用户</p>
          <input value={text.value} onInput={event => { text.value = event.target.value.trim() }} />
          <input type="number" value={age.value} onChange={event => { age.value = Number(event.target.value) }} />
          <Field userName={text.value} onUserNameChange={value => { text.value = value }} />
        </section>
      )
    `,
      '/app/FormInputs.tsx',
    )
    const code = typeof result === 'string' ? result : String(result?.code ?? '')
    expect(code).toContain('text.value = event.target.value.trim()')
    expect(code).toContain('age.value = Number(event.target.value)')
    expect(code).toContain('onUserNameChange')
    expect(code).toContain('text.value = value')
  })
})
