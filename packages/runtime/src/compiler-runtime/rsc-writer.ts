import { type ActionFormState, type ActionStateEnvironment } from './action-state'
import { runWithOwner } from '../runtime-core/compiled'
import {
  _$writeComponent,
  FrameEffects,
  renderToReadableStream,
  type ServerComponent,
  type ServerPlan,
  type ServerStream,
  type Writer,
  type ClientReferenceWriter,
} from './ssr-writer'
import type { ServerFrame, ClientBoundary, ComponentResolver } from './rsc-frame'

export interface ServerFrameStream {
  stream: ServerStream
  frame: Promise<ServerFrame>
}

/** HTML and transport metadata share one execution of the compiled component tree. */
export async function renderServerFrameStream(
  component: ServerComponent,
  options: {
    formState?: ActionFormState
    nonce?: string
    onError?: (error: unknown) => unknown
    props?: Record<string, unknown>
    resolve: ComponentResolver<ServerComponent>
  },
): Promise<ServerFrameStream> {
  let nextId = 0
  const frameEffects = new FrameEffects()
  const createReferenceWriter =
    (references: ClientBoundary[]): ClientReferenceWriter =>
    async (writer, referenceKey, exportName, props) => {
      const id = String(nextId++)
      const { children, ...data } = props
      const boundary: ClientBoundary = {
        id,
        identity: `${writer.path ?? ''}/${referenceKey}#${exportName}`,
        referenceKey,
        exportName,
        props: data,
      }
      writer.frameEffects?.add(() => references.push(boundary))
      const target = await options.resolve(referenceKey, exportName)
      if (typeof target !== 'function')
        throw new Error(`Rue missing compiled server export ${referenceKey}#${exportName}`)
      let written = false
      const slot: ServerPlan | null = children
        ? async targetWriter => {
            if (written) throw new Error('Rue RSC server slot must have one compiled placement')
            written = true
            const childFrame: ServerFrame = { version: 1, html: '', references: [] }
            const chunks: string[] = []
            const snapshot = targetWriter.stream?.snapshot
            const start = snapshot?.length ?? 0
            const slotWriter: Writer = {
              ...targetWriter,
              clientReference: createReferenceWriter(childFrame.references),
              chunks: {
                push(...pieces) {
                  chunks.push(...pieces)
                  return targetWriter.chunks.push(...pieces)
                },
              },
            }
            await runWithOwner(targetWriter.owner, () => (children as ServerPlan)(slotWriter))
            const end = snapshot?.length ?? 0
            targetWriter.frameEffects?.add(() => {
              boundary.children = childFrame
              childFrame.html = snapshot ? snapshot.slice(start, end).join('') : chunks.join('')
            })
          }
        : null
      const keys: string[] = []
      const states: unknown[] = []
      const actionState: ActionStateEnvironment = {
        scope: boundary.identity!,
        effects: writer.frameEffects,
        collect: writer.transient ? undefined : { keys, states },
        formState: writer.transient ? undefined : options.formState,
      }
      await _$writeComponent({ ...writer, actionState }, `rsc:${id}`, target, () => data, slot)
      // Suspense may mount the first form after the shell has been written.
      writer.frameEffects?.add(() => {
        if (states.length) {
          boundary.actionKeys = keys
          boundary.actionStates = states
        }
      })
    }
  const frame: ServerFrame = { version: 1, html: '', references: [] }
  const source = await renderToReadableStream(component, {
    props: options.props,
    nonce: options.nonce,
    onError: options.onError,
    frameEffects,
    clientReference: createReferenceWriter(frame.references),
  })
  const result = source.html.then(html => {
    frame.html = html
    frameEffects.finish(true)
    return frame
  })
  void result.catch(() => frameEffects.finish(false))
  return { stream: source, frame: result }
}

/** Executes only compiler-generated writer plans; the RSC transport receives data, never closures. */
export async function renderServerFrame(
  component: ServerComponent,
  options: {
    formState?: ActionFormState
    nonce?: string
    props?: Record<string, unknown>
    resolve: ComponentResolver<ServerComponent>
  },
): Promise<ServerFrame> {
  const result = await renderServerFrameStream(component, options)
  await new Response(result.stream).text()
  return result.frame
}
