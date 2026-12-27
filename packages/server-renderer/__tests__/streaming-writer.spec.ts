import { expect, it, vi } from 'vitest'
import {
  renderToReadableStream,
  renderToString,
} from '../../runtime/src/compiler-runtime/ssr-writer'
import { onOwnerCleanup } from '../../runtime/src/runtime-core/compiled'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('streams compiled shell before an async child and keeps the string marker grammar', async () => {
  const server = compileNodePlan(
    `
    export {renderToReadableStream} from '@rue-js/runtime/server';
    export let release;
    const pending = new Promise(resolve => { release = resolve });
    const Child = async () => { await pending; return <p>ready</p> };
    export const View = () => <main><header>shell</header><Child/></main>;
  `,
    'server',
  )
  let stream: ReadableStream<Uint8Array> | undefined
  const pending = server
    .renderToReadableStream(server.View)
    .then((value: ReadableStream<Uint8Array>) => {
      stream = value
    })
  await new Promise(resolve => setTimeout(resolve, 20))
  try {
    expect(stream, 'the response must be available while Child is pending').toBeDefined()
  } finally {
    // A failing baseline must not strand the asynchronous component.
    if (!stream) server.release()
  }
  await pending
  const reader = stream!.getReader()
  const first = await reader.read()
  expect(first.done).toBe(false)
  server.release()
  const decoder = new TextDecoder()
  let html = decoder.decode(first.value)
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    html += decoder.decode(part.value)
  }
  expect(html).toBe(await server.renderToString(server.View))
  expect(html).toContain('shell')
  expect(html).toContain('ready')
})

it('reports late writer errors through the reader and allReady', async () => {
  const server = compileNodePlan(
    `
    export {renderToReadableStream} from '@rue-js/runtime/server';
    const Child = async () => { throw new Error('late failure'); return <p/> };
    export const View = () => <main><Child/></main>;
  `,
    'server',
  )
  const stream = await server.renderToReadableStream(server.View)
  await expect(new Response(stream).text()).rejects.toThrow('late failure')
  await expect(stream.allReady).rejects.toThrow('late failure')
})

it('cancels a pending compiled render and releases its request context', async () => {
  const server = compileNodePlan(
    `
    import {createContext} from '@rue-js/rue';
    export {renderToReadableStream} from '@rue-js/runtime/server';
    export const Context=createContext('none');
    export let release;
    const gate=new Promise(resolve=>{release=resolve});
    const Child=async()=>{await gate;return <p>late</p>};
    export const View=()=> <Context.Provider value="request"><Child/></Context.Provider>;
  `,
    'server',
  )
  const stream = await server.renderToReadableStream(server.View)
  const reader = stream.getReader()
  await reader.read()
  await expect.poll(() => server.Context.values.size).toBe(1)
  await reader.cancel('gone')
  expect(server.Context.values.size).toBe(0)
  await expect(stream.allReady).rejects.toBe('gone')
  server.release()
  await expect(reader.read()).resolves.toEqual({ done: true, value: undefined })
})

it('streams a server frame before completion and executes its component only once', async () => {
  const server = compileNodePlan(
    `
    export {renderServerFrameStream} from '@rue-js/runtime/internal/ssr';
    export let executions = 0;
    export let release;
    const pending = new Promise(resolve => { release = resolve });
    const Child = async () => { await pending; return <p>ready</p> };
    export const View = () => { executions++; return <main><header>shell</header><Child/></main> };
  `,
    'server',
  )
  const result = await server.renderServerFrameStream(server.View, {
    resolve: () => {
      throw new Error('unexpected client reference')
    },
  })
  const reader = result.stream.getReader()
  const first = await reader.read()
  expect(first.done).toBe(false)
  expect(server.executions).toBe(1)
  server.release()
  const decoder = new TextDecoder()
  let html = decoder.decode(first.value)
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    html += decoder.decode(part.value)
  }
  expect(await result.frame).toEqual({ version: 1, html, references: [] })
  expect(html).toContain('ready')
  expect(server.executions).toBe(1)
})

it('streams a Suspense fallback while keeping the final hydration snapshot free of resume scripts', async () => {
  const server = compileNodePlan(
    `import {Suspense} from '@rue-js/rue';export {renderToReadableStream} from '@rue-js/runtime/server';export let release;const pending=new Promise(resolve=>{release=resolve});const Child=async()=>{await pending;return <p>resolved child</p>};export const View=()=> <main><Suspense fallback={<p>loading child</p>}><Child/></Suspense></main>`,
    'server',
  )
  const stream = await server.renderToReadableStream(server.View, { nonce: 'test-nonce' })
  const reader = stream.getReader(),
    decoder = new TextDecoder()
  let wire = ''
  try {
    while (!wire.includes('loading child')) {
      const item = await reader.read()
      expect(item.done).toBe(false)
      wire += decoder.decode(item.value, { stream: true })
    }
    expect(wire).not.toContain('resolved child')
  } finally {
    server.release()
  }
  for (;;) {
    const item = await reader.read()
    if (item.done) break
    wire += decoder.decode(item.value, { stream: true })
  }
  expect(wire).toContain('data-rue-resume=')
  expect(wire).toContain('nonce="test-nonce"')
  const html = await stream.html
  expect(html).toContain('resolved child')
  expect(html).not.toContain('loading child')
  expect(html).not.toContain('data-rue-resume')
  expect(html).not.toContain('<script')
})

it.each(['success', 'failure', 'cancel'])(
  'settles a streamed Suspense boundary on %s',
  async outcome => {
    const server = compileNodePlan(
      `
    import {Suspense} from '@rue-js/rue';
    export {renderToReadableStream} from '@rue-js/runtime/server';
    export let resolve, reject;
    const gate = new Promise((yes, no) => { resolve = yes; reject = no });
    const Child = async () => { await gate; return <b>done</b> };
    export const View = () => <main><Suspense fallback={<i>waiting</i>}><Child/></Suspense></main>;
    `,
      'server',
    )
    const onError = vi.fn(() => 'digest')
    const stream = await server.renderToReadableStream(server.View, { onError })
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let wire = ''
    await stream.shellReady
    while (!wire.includes('<!--/r:s:0-->')) {
      const item = await reader.read()
      expect(item.done).toBe(false)
      wire += decoder.decode(item.value)
    }
    expect(wire).toContain('waiting')
    expect(wire).not.toContain('done')
    const failure = new Error('late')
    if (outcome === 'cancel') {
      const reason = new Error('gone')
      await reader.cancel(reason)
      server.reject(failure)
      await new Promise(resolve => setTimeout(resolve, 0))
      await expect(reader.read()).resolves.toEqual({ done: true, value: undefined })
      await expect(stream.allReady).rejects.toBe(reason)
      await expect(stream.html).rejects.toBe(reason)
      expect(onError).not.toHaveBeenCalled()
      return
    }
    if (outcome === 'success') server.resolve()
    else server.reject(failure)
    for (;;) {
      const item = await reader.read()
      if (item.done) break
      wire += decoder.decode(item.value)
    }
    await stream.allReady
    const html = await stream.html
    const host = document.createElement('main')
    host.innerHTML = html
    expect(html).not.toContain('<script')
    expect(html).not.toContain('data-rue-resume')
    if (outcome === 'success') {
      expect(wire).toContain('data-rue-resume="0"')
      expect(host.textContent).toBe('done')
      expect(html).not.toContain('r:s:')
      expect(onError).not.toHaveBeenCalled()
    } else {
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
      expect(host.textContent).toBe('waiting')
      expect(html).toBe(wire)
      expect(html.match(/data-rue-client-render="0" data-dgst="digest"/g)).toHaveLength(1)
    }
  },
)

const renderingKey = '__rue_is_server_rendering__'

it('releases a string render when its root cleanup throws', async () => {
  const failure = new Error('string cleanup')
  try {
    expect(Reflect.has(globalThis, renderingKey)).toBe(false)
    await expect(
      renderToString(() => {
        onOwnerCleanup(() => {
          throw failure
        })
        return () => {}
      }),
    ).rejects.toBe(failure)
    expect(Reflect.has(globalThis, renderingKey)).toBe(false)
  } finally {
    Reflect.deleteProperty(globalThis, renderingKey)
  }
})

it('reports stream cleanup failure to the reader and completion promises', async () => {
  const failure = new Error('stream cleanup')
  try {
    const stream = await renderToReadableStream(() => {
      onOwnerCleanup(() => {
        throw failure
      })
      return () => {}
    })
    await stream.shellReady
    await expect(stream.getReader().read()).rejects.toBe(failure)
    await expect(stream.allReady).rejects.toBe(failure)
    await expect(stream.html).rejects.toBe(failure)
    expect(Reflect.has(globalThis, renderingKey)).toBe(false)
  } finally {
    Reflect.deleteProperty(globalThis, renderingKey)
  }
})

it('cancels once and preserves the overlapping render count when pending work resumes', async () => {
  let finishString!: () => void
  const pendingString = new Promise<void>(resolve => {
    finishString = resolve
  })
  let resumeStream!: () => void
  const pendingStream = new Promise<void>(resolve => {
    resumeStream = resolve
  })
  const failure = new Error('cancel cleanup')
  const cleanup = vi.fn(() => {
    throw failure
  })
  const string = renderToString(() => async () => {
    await pendingString
  })
  try {
    const renderFailure = new Error('string render')
    await expect(
      renderToString(() => {
        onOwnerCleanup(() => {
          throw failure
        })
        throw renderFailure
      }),
    ).rejects.toMatchObject({ errors: [renderFailure, failure] })
    expect(Reflect.get(globalThis, renderingKey)).toBe(1)
    const stream = await renderToReadableStream(async () => {
      onOwnerCleanup(cleanup)
      await pendingStream
      return () => {}
    })
    expect(Reflect.get(globalThis, renderingKey)).toBe(2)
    await expect(stream.getReader().cancel('gone')).rejects.toBe(failure)
    await expect(stream.shellReady).rejects.toBe('gone')
    await expect(stream.allReady).rejects.toBe('gone')
    await expect(stream.html).rejects.toBe('gone')
    expect(Reflect.get(globalThis, renderingKey)).toBe(1)
    resumeStream()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(Reflect.get(globalThis, renderingKey)).toBe(1)
    finishString()
    await string
    expect(Reflect.has(globalThis, renderingKey)).toBe(false)
  } finally {
    resumeStream()
    finishString()
    await string
    Reflect.deleteProperty(globalThis, renderingKey)
  }
})
