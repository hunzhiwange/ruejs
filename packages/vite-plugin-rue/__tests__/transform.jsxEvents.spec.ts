import { expect, it } from 'vitest'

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

it('compiles JSX listeners while preserving expressions and literal attribute text', async () => {
  const result = await invokeTransform(
    `
      export const View = props => (
        <button
          data-state={1 > 0 ? 'ready' : 'idle'}
          title="contact@demo=1"
          onClickCapture={props.save}
          onKeyUp={event => {
            if (event.key === 'Enter') props.save(event)
          }}
        >Save</button>
      )
    `,
    '/app/JsxEvents.tsx',
  )
  const code = typeof result === 'string' ? result : String(result?.code ?? '')
  expect(code).toContain('.addEventListener("click"')
  expect(code).toContain('.removeEventListener("click"')
  expect(code).toContain('capture: true')
  expect(code).toContain('.addEventListener("keyup"')
  expect(code).toContain('contact@demo=1')
})

it.each([
  'Once',
  'Passive',
  'CaptureOnce',
  'PassiveCapture',
  'OncePassiveCapture',
  'CaptureCapture',
])('rejects the unsupported %s suffix on DOM listeners', async suffix => {
  await expect(
    invokeTransform(
      `export const View = () => <button onClick${suffix}={save} />`,
      '/app/InvalidJsxEvents.tsx',
    ),
  ).rejects.toThrow(/Unsupported DOM event prop/)
})

it('preserves component callback props with arbitrary names', async () => {
  const result = await invokeTransform(
    "import Panel from './Panel'; export const View = () => <Panel onSaveOnce={save} />",
    '/app/ComponentCallbacks.tsx',
  )
  const code = typeof result === 'string' ? result : String(result?.code ?? '')
  expect(code).toContain('onSaveOnce')
})
