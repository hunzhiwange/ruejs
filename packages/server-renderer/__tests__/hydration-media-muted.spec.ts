// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it.each(['muted={props.attrs.muted}', '{...props.attrs}'])(
  'syncs live media mute only when the binding changes with %s',
  async binding => {
    const source = `export const View = props => (
      <section>
        <video title={props.title} ${binding} />
        <audio title={props.title} ${binding} />
        <div ${binding} />
      </section>
    )`
    const server = compileNodePlan(source, 'server')
    const client = compileNodePlan(source, 'hydrate')
    const props = { attrs: { muted: false }, title: 'initial' }
    const host = document.createElement('main')
    host.innerHTML = await server.renderToString(server.View, { props })
    const section = host.querySelector('section')!
    const media = [section.querySelector('video')!, section.querySelector('audio')!]
    const div = section.querySelector('div')!
    const check = (attribute: boolean, live: boolean) => {
      for (const node of media) {
        expect(section.querySelector(node.localName)).toBe(node)
        expect([node.hasAttribute('muted'), node.defaultMuted, node.muted]).toEqual([
          attribute,
          attribute,
          live,
        ])
      }
      expect(div.hasAttribute('muted')).toBe(attribute)
      expect('muted' in div).toBe(false)
      expect('defaultMuted' in div).toBe(false)
    }
    for (const node of media) node.muted = true
    const root = client.hydrateRoot(host, client.View, { props })
    const update = async (title: string, attrs: { muted?: boolean | null }) => {
      root.updateProps({ title, attrs })
      await vi.waitFor(() => {
        for (const node of media) expect(node.title).toBe(title)
      })
    }
    try {
      await root.ready
      check(false, false)
      await update('mute', { muted: true })
      check(true, true)
      for (const node of media) node.muted = false
      await update('rename', { muted: true })
      check(true, false)
      for (const node of media) node.muted = true
      await update('unmute', { muted: false })
      check(false, false)
      await update('restore', { muted: true })
      check(true, true)
      await update('remove', {})
      check(false, false)
      for (const node of media) node.muted = true
      await update('unbound', { muted: null })
      check(false, true)
      await update('bind false', { muted: false })
      check(false, false)
    } finally {
      root.unmount()
    }
  },
)
