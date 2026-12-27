import { runWithOwner } from '../runtime-core/compiled'
import { escapeAttribute } from './node-plan'
import type { ServerPlan, Writer } from './ssr-writer'

export const writeStreamingSuspense = async (
  writer: Writer,
  state: NonNullable<Writer['stream']>,
  read: () => Record<string, unknown>,
  children: ServerPlan,
) => {
  // Deferred children can introduce additional submitters after the form closes.
  if (writer.form) {
    writer.form.submitters = Infinity
    writer.form.hasOverride = true
  }
  const index = state.snapshot.length
  state.snapshot.push('')
  const content: string[] = []
  const frameEffects = writer.frameEffects?.fork()
  const actionState =
    writer.actionState && frameEffects
      ? { ...writer.actionState, effects: frameEffects }
      : writer.actionState
  const pending = Promise.resolve().then(() =>
    children({ ...writer, actionState, frameEffects, chunks: content, stream: undefined }),
  )
  void pending.catch(() => {})
  const boundary = String(state.nextId++)
  const fallbackChunks: string[] = []
  const emitFallback = (html: string) => {
    state.output(html)
    fallbackChunks.push(html)
  }
  emitFallback(`<!--r:s:${boundary}-->`)
  const fallback = runWithOwner(writer.owner, read)?.fallback as ServerPlan | undefined
  if (fallback)
    await fallback({
      ...writer,
      stream: undefined,
      transient: true,
      actionState: { scope: '' },
      frameEffects: undefined,
      chunks: {
        push(...pieces) {
          emitFallback(pieces.join(''))
          return pieces.length
        },
      },
    })
  emitFallback(`<!--/r:s:${boundary}-->`)
  const done = pending.then(
    () => {
      if (state.cancelled) return
      const body = content.join('')
      state.snapshot[index] = body
      const nonce = state.nonce ? ` nonce="${escapeAttribute(state.nonce)}"` : ''
      if (writer.svg) {
        state.enqueueResume(
          `<template data-rue-resume="${boundary}" data-rue-svg="1"><svg>${body}</svg></template><script${nonce}>(()=>{const s=document.currentScript,t=s.previousElementSibling,w=document.createTreeWalker(document,128);let a,b;while(w.nextNode()){if(w.currentNode.data==='r:s:${boundary}')a=w.currentNode;if(w.currentNode.data==='/r:s:${boundary}')b=w.currentNode}if(a&&b&&a.parentNode===b.parentNode){let n=a.nextSibling;while(n&&n!==b){const next=n.nextSibling;n.remove();n=next}const g=t.content.firstChild;if(g)b.before(...g.childNodes);a.remove();b.remove()}t.remove();s.remove()})()</script>`,
        )
      } else {
        state.enqueueResume(
          `<template data-rue-resume="${boundary}">${body}</template><script${nonce}>(()=>{const s=document.currentScript,t=s.previousElementSibling,w=document.createTreeWalker(document,128);let a,b;while(w.nextNode()){if(w.currentNode.data==='r:s:${boundary}')a=w.currentNode;if(w.currentNode.data==='/r:s:${boundary}')b=w.currentNode}if(a&&b&&a.parentNode===b.parentNode){let n=a.nextSibling;while(n&&n!==b){const next=n.nextSibling;n.remove();n=next}b.before(t.content);a.remove();b.remove()}t.remove();s.remove()})()</script>`,
        )
      }
    },
    error => {
      frameEffects?.finish(false)
      if (state.cancelled) return
      const reported = state.onError?.(error)
      const digest = typeof reported === 'string' ? reported : ''
      const message = error instanceof Error ? error.message : String(error)
      const recovery = `<template data-rue-client-render="${boundary}" data-dgst="${escapeAttribute(digest)}" data-msg="${escapeAttribute(message)}">Switched to client rendering</template>`
      if (state.cancelled) return
      state.snapshot[index] = fallbackChunks.join('')
      state.recovery.push(recovery)
      state.enqueueResume(recovery)
    },
  )
  void done.catch(() => {})
  state.pending.push(done)
}
