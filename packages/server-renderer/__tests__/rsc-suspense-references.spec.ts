// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import type { ServerFrame } from '../../runtime/src/compiler-runtime/rsc-frame'

const parts = `import {signal} from '@rue-js/rue'
export const Panel = p => <section>{p.children}</section>
export const Button = p => {
  const count = signal(0)
  return <button onClick={() => count.set(count.get()+1)}>{p.label}:{count.get()}</button>
}`

const server = compileNodePlan(
  `
import {Suspense} from '@rue-js/rue'
import {createCompiledClientReference} from '@rue-js/runtime/server'
export {renderServerFrame,renderServerFrameStream} from '@rue-js/runtime/internal/ssr'
export {Panel as Box,Button as Counter} from './parts.js'
const Panel=createCompiledClientReference('panel','Panel')
const Button=createCompiledClientReference('button','Button')
const Missing=createCompiledClientReference('missing','Button')
const Fail=async p=>{await p.wait;throw Error('late');return <i/>}
export const Rejected=()=> <main>
  <Suspense fallback={<i>waiting</i>}><Missing/></Suspense>
  <Button label="other"/>
</main>
export const Interleaved=p=> <main>
  <Panel>
    <Suspense fallback={<i>waiting</i>}>
      <Panel><Button label="lost"/></Panel><Fail wait={p.wait}/>
    </Suspense>
    <Suspense fallback={<Button label="temporary"/>}><Button label="inside"/></Suspense>
    <Button label="last"/>
  </Panel>
  <Suspense fallback={<i/>}><Button label="outside"/></Suspense>
</main>
export const Nested=()=> <main>
  <Suspense fallback={<i>waiting</i>}>
    <Panel><Button label="lost"/><Missing/></Panel>
  </Suspense>
  <Button label="other"/>
</main>`,
  'server',
  false,
  { './parts.js': parts },
)
const client = compileNodePlan(
  parts +
    `
export {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'`,
  'hydrate',
)
const resolve = async (key: string) => {
  if (key === 'missing') throw Error('missing')
  return key === 'panel' ? server.Box : server.Counter
}
const hydrate = (host: HTMLElement, frame: ServerFrame) =>
  client.hydrateServerFrame(host, frame, (key: string) =>
    key === 'panel' ? client.Panel : client.Button,
  )

function markers(frame: ServerFrame): string[] {
  return frame.references.flatMap(({ id, children }) => [
    `<!--r:b:rsc:${id}-->`,
    ...(children ? markers(children) : []),
    `<!--/r:b:rsc:${id}-->`,
  ])
}

function checkFrame(frame: ServerFrame, labels: string[]) {
  expect(frame.references.map(ref => ref.props.label ?? ref.referenceKey)).toEqual(labels)
  expect(frame.html.match(/<!--\/?r:b:rsc:\d+-->/g)).toEqual(markers(frame))
}

async function clickButtons(frame: ServerFrame, labels: string[]) {
  const host = document.body.appendChild(document.createElement('div'))
  host.innerHTML = frame.html
  const buttons = Array.from(host.querySelectorAll('button'))
  const root = await hydrate(host, frame)
  try {
    for (const button of buttons) button.click()
    await expect
      .poll(() => buttons.map(button => button.textContent))
      .toEqual(labels.map(label => label + ':1'))
  } finally {
    root.unmount()
    host.remove()
  }
}

it.each(['Rejected', 'Nested'])(
  'drops rejected references in %s and hydrates the surviving button',
  async name => {
    const frame = await server.renderServerFrame(server[name], { resolve })
    checkFrame(frame, ['other'])
    expect(frame.html).not.toContain('lost')
    await clickButtons(frame, ['other'])
  },
)
it('discards a completed slot on late failure and preserves sibling frame order', async () => {
  let release!: () => void
  const wait = new Promise<void>(done => {
    release = done
  })
  const result = await server.renderServerFrameStream(server.Interleaved, {
    resolve,
    props: { wait },
  })
  const reader = result.stream.getReader()
  await result.stream.shellReady
  // Keep the first branch open until the other two have delivered their content.
  let resumes = 0
  const decoder = new TextDecoder()
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    if (decoder.decode(chunk.value).includes('data-rue-resume=') && ++resumes === 2) release()
  }
  expect(resumes).toBe(2)
  const frame = await result.frame
  checkFrame(frame, ['panel', 'outside'])
  const child = frame.references[0].children
  checkFrame(child, ['inside', 'last'])
  expect(child.html).not.toMatch(/lost|temporary/)
  await clickButtons(frame, ['inside', 'last', 'outside'])
})
it('rejects the frame when cancelled with a pending slot', async () => {
  let release!: () => void
  const wait = new Promise<void>(done => {
    release = done
  })
  const result = await server.renderServerFrameStream(server.Interleaved, {
    resolve,
    props: { wait },
  })
  await result.stream.shellReady
  const reason = Error('stop')
  await result.stream.cancel(reason)
  release()
  await expect(result.frame).rejects.toBe(reason)
})
it('still reports a missing committed boundary', async () => {
  const frame = await server.renderServerFrame(server.Rejected, { resolve })
  const host = document.createElement('div')
  host.innerHTML = frame.html.replace(`<!--r:b:rsc:${frame.references[0].id}-->`, '')
  await expect(hydrate(host, frame)).rejects.toThrow(/hydration mismatch at client boundary/)
})
