// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { _$compiledBranch, _$compiledRoot } from '../src/compiler-runtime/block'
import { _$compiledComponent } from '../src/compiler-runtime/component'
import { onErrorCaptured } from '../src/compiler-runtime/component-errors'
import {
  _$disposeCompiledKeyedRows,
  _$mountCompiledKeyedRow,
  _$reconcileKeyed,
  type CompactCompiledKeyedRow,
} from '../src/compiler-runtime/compact-keyed-list'
import { _$mountCompiledSlotFactory } from '../src/compiler-runtime/block-factory'
import { _$compiledFragmentRef } from '../src/compiler-runtime/fragment-ref'
import { nextTick } from '../src/runtime-core/reactive.browser'
import {
  createOwner,
  disposeOwner,
  onOwnerCleanup,
  renderEffect,
  runWithOwner,
  setReactiveScheduling,
  signal,
} from '../src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('branch and keyed list error recovery', () => {
  it('remounts safe branch and syncs Fragment ref after branch mount throws and rolls back in onErrorCaptured', async () => {
    setReactiveScheduling('sync')
    const mode = signal<'safe' | 'mount-boom' | 'create-boom'>('safe')
    const group: { current: readonly Element[] | null } = { current: null }
    const capturedErrors: string[] = []
    const groupSnapshotsAtError: Array<readonly Element[] | null> = []
    let safeMountCount = 0
    let safeDisposeCount = 0

    const Child = () =>
      _$compiledComponent(
        () =>
          _$compiledFragmentRef(group, parent => {
            const branch = _$compiledBranch(() => {
              const current = mode.get()
              if (current === 'safe') {
                return {
                  __rue_compiled_branch_key: 'safe',
                  create: () =>
                    _$compiledRoot(host => {
                      safeMountCount += 1
                      const mountId = safeMountCount
                      onOwnerCleanup(() => {
                        safeDisposeCount += 1
                      })
                      const el = document.createElement('span')
                      el.dataset.branch = 'safe'
                      el.textContent = `safe-${mountId}`
                      host!.appendChild(el)
                      return [el, el] as const
                    }),
                }
              }
              if (current === 'mount-boom') {
                return {
                  __rue_compiled_branch_key: 'mount-boom',
                  create: () =>
                    _$compiledRoot(() => {
                      throw new Error('boom branch mount failed')
                    }),
                }
              }
              return {
                __rue_compiled_branch_key: 'create-boom',
                create: () => {
                  throw new Error('boom branch create failed')
                },
              }
            })
            branch.__rue_compiled_mount(parent)
          }),
        () => ({}),
      )

    const Parent = () =>
      _$compiledComponent(
        () => {
          onErrorCaptured(error => {
            capturedErrors.push(error.message)
            groupSnapshotsAtError.push(group.current ? [...group.current] : null)
            queueMicrotask(() => {
              mode.set('safe')
            })
            return false
          })
          return Child()
        },
        () => ({}),
      )

    const host = document.createElement('div')
    document.body.appendChild(host)
    const owner = createOwner()
    const root = runWithOwner(owner, () => Parent())!
    try {
      root.__rue_compiled_mount(host)

      expect(safeMountCount).toBe(1)
      expect(safeDisposeCount).toBe(0)
      expect(host.querySelector('[data-branch="safe"]')?.textContent).toBe('safe-1')
      expect(group.current).toHaveLength(1)
      const firstEl = group.current![0]
      expect(firstEl.textContent).toBe('safe-1')

      mode.set('mount-boom')
      await nextTick()

      expect(capturedErrors).toEqual(['boom branch mount failed'])
      expect(groupSnapshotsAtError[0]).toEqual([])
      expect(safeDisposeCount).toBe(1)
      expect(firstEl.isConnected).toBe(false)
      expect(safeMountCount).toBe(2)
      expect(host.querySelector('[data-branch="safe"]')?.textContent).toBe('safe-2')
      expect(group.current).toHaveLength(1)
      const secondEl = group.current![0]
      expect(secondEl).not.toBe(firstEl)
      expect(secondEl.isConnected).toBe(true)
      expect(secondEl.textContent).toBe('safe-2')

      mode.set('create-boom')
      await nextTick()

      expect(capturedErrors).toEqual(['boom branch mount failed', 'boom branch create failed'])
      expect(groupSnapshotsAtError[1]).toEqual([])
      expect(safeDisposeCount).toBe(2)
      expect(secondEl.isConnected).toBe(false)
      expect(safeMountCount).toBe(3)
      expect(host.querySelector('[data-branch="safe"]')?.textContent).toBe('safe-3')
      expect(group.current).toHaveLength(1)
      expect(group.current![0]).not.toBe(secondEl)
      expect(group.current![0].isConnected).toBe(true)
    } finally {
      root.dispose()
      disposeOwner(owner)
      mode.dispose()
    }
    expect(group.current).toBeNull()
    expect(host.childNodes).toHaveLength(0)
  })

  it('preserves unvisited cached setup regions when regionalSelector throws mid-evaluation', async () => {
    setReactiveScheduling('sync')
    const phase = signal<'normal' | 'fail-mid' | 'recovered' | 'other'>('normal')
    const capturedErrors: string[] = []
    let firstInitCount = 0
    let firstCleanupCount = 0
    let secondInitCount = 0
    let secondCleanupCount = 0
    let guardCleanupCount = 0

    const Child = () =>
      _$compiledComponent(
        () =>
          _$compiledBranch(region => {
            const current = phase.get()
            if (current === 'other') {
              return {
                __rue_compiled_branch_key: 'other',
                create: () =>
                  _$compiledRoot(parent => {
                    const el = document.createElement('p')
                    el.textContent = 'other'
                    parent!.appendChild(el)
                    return [el, el] as const
                  }),
              }
            }
            const first = region('first', () => {
              firstInitCount += 1
              const id = firstInitCount
              onOwnerCleanup(() => {
                firstCleanupCount += 1
              })
              return { id }
            })
            if (current === 'fail-mid') {
              region('guard', () => {
                onOwnerCleanup(() => {
                  guardCleanupCount += 1
                })
                throw new Error('mid-evaluation setup failed')
              })
            }
            const second = region('second', () => {
              secondInitCount += 1
              const id = secondInitCount
              onOwnerCleanup(() => {
                secondCleanupCount += 1
              })
              return { id }
            })
            return {
              __rue_compiled_branch_key: 'main',
              create: () =>
                _$compiledRoot(parent => {
                  const el = document.createElement('div')
                  el.textContent = `${first.id}:${second.id}`
                  parent!.appendChild(el)
                  return [el, el] as const
                }),
            }
          }, true),
        () => ({}),
      )

    const Parent = () =>
      _$compiledComponent(
        () => {
          onErrorCaptured(error => {
            capturedErrors.push(error.message)
            queueMicrotask(() => {
              phase.set('recovered')
            })
            return false
          })
          return Child()
        },
        () => ({}),
      )

    const host = document.createElement('div')
    document.body.appendChild(host)
    const owner = createOwner()
    const root = runWithOwner(owner, () => Parent())!
    try {
      root.__rue_compiled_mount(host)

      expect(firstInitCount).toBe(1)
      expect(secondInitCount).toBe(1)
      expect(firstCleanupCount).toBe(0)
      expect(secondCleanupCount).toBe(0)
      expect(host.textContent).toBe('1:1')

      phase.set('fail-mid')
      await nextTick()

      expect(capturedErrors).toEqual(['mid-evaluation setup failed'])
      expect(guardCleanupCount).toBe(1)
      expect(firstInitCount).toBe(1)
      expect(firstCleanupCount).toBe(0)
      expect(secondInitCount).toBe(1)
      expect(secondCleanupCount).toBe(0)
      expect(host.textContent).toBe('1:1')

      phase.set('other')
      expect(firstCleanupCount).toBe(1)
      expect(secondCleanupCount).toBe(1)
      expect(host.textContent).toBe('other')
    } finally {
      root.dispose()
      disposeOwner(owner)
      phase.dispose()
    }
  })

  it('does not resurrect disposed zombie rows or stale Fragment ref nodes after reconcileKeyed throws', async () => {
    setReactiveScheduling('sync')
    type RowItem = { id: number; label: string; failPatch?: boolean }

    const items = signal<RowItem[]>([
      { id: 1, label: 'a' },
      { id: 2, label: 'b' },
      { id: 3, label: 'c' },
    ])
    const suffix = signal('!')
    const group: { current: readonly Element[] | null } = { current: null }
    const capturedErrors: string[] = []
    const groupSnapshotsAtError: Array<Element[]> = []
    let throwOnDisposeId: number | null = null
    let rollbackItems: RowItem[] | null = null

    const Child = () =>
      _$compiledComponent(
        () =>
          _$compiledFragmentRef(group, parent => {
            const anchor = document.createComment('rue:keyed-list')
            parent.appendChild(anchor)
            let rows: CompactCompiledKeyedRow<RowItem, number>[] = []
            onOwnerCleanup(() => {
              _$disposeCompiledKeyedRows(rows)
              rows = []
            })
            renderEffect(() => {
              const nextItems = items.get()
              rows = _$reconcileKeyed(
                parent,
                anchor,
                rows,
                nextItems,
                item => item.id,
                (initialItem, _index, target) => {
                  const rowItem = signal(initialItem)
                  return _$mountCompiledKeyedRow<RowItem>(
                    (mountTarget, _props, rowOwner) =>
                      _$mountCompiledSlotFactory(mountTarget, rowOwner, () =>
                        _$compiledRoot(rowHost => {
                          const el = document.createElement('span')
                          el.dataset.id = String(initialItem.id)
                          renderEffect(() => {
                            el.textContent = `${rowItem.get().label}${suffix.get()}`
                          })
                          onOwnerCleanup(() => {
                            if (throwOnDisposeId === initialItem.id) {
                              throwOnDisposeId = null
                              throw new Error(`dispose failed for ${initialItem.id}`)
                            }
                          })
                          rowHost!.appendChild(el)
                          return [el, el] as const
                        }),
                      ),
                    next => {
                      if (next.failPatch) {
                        throw new Error(`patch failed for ${next.id}`)
                      }
                      rowItem.set(next)
                    },
                    undefined,
                    target,
                  )
                },
                true,
              )
            })
          }),
        () => ({}),
      )

    const Parent = () =>
      _$compiledComponent(
        () => {
          onErrorCaptured(error => {
            capturedErrors.push(error.message)
            groupSnapshotsAtError.push(group.current ? [...group.current] : [])
            if (rollbackItems !== null) {
              const next = rollbackItems
              rollbackItems = null
              queueMicrotask(() => {
                items.set(next)
              })
            }
            return false
          })
          return Child()
        },
        () => ({}),
      )

    const host = document.createElement('div')
    document.body.appendChild(host)
    const owner = createOwner()
    const root = runWithOwner(owner, () => Parent())!
    try {
      root.__rue_compiled_mount(host)

      const initialNodes = Array.from(host.querySelectorAll('span'))
      expect(initialNodes.map(el => el.textContent)).toEqual(['a!', 'b!', 'c!'])
      expect(group.current).toEqual(initialNodes)
      const originalRow2 = initialNodes[1]

      // 1. Single-row removal disposes row 2, then throws while patching row 3.
      rollbackItems = [
        { id: 1, label: 'a' },
        { id: 2, label: 'b' },
        { id: 3, label: 'c' },
      ]
      items.set([
        { id: 1, label: 'a' },
        { id: 3, label: 'c', failPatch: true },
      ])
      await nextTick()

      expect(capturedErrors).toEqual(['patch failed for 3'])
      expect(groupSnapshotsAtError[0]).toEqual([initialNodes[0], initialNodes[2]])
      expect(groupSnapshotsAtError[0].every(el => el.isConnected)).toBe(true)

      const afterSingleRemovalRecovery = Array.from(host.querySelectorAll('span'))
      expect(afterSingleRemovalRecovery).toHaveLength(3)
      expect(afterSingleRemovalRecovery[1]).not.toBe(originalRow2)
      expect(originalRow2.isConnected).toBe(false)
      expect(group.current).toEqual(afterSingleRemovalRecovery)

      // Verify the remounted row 2 is genuinely reactive, not a dead zombie node.
      suffix.set('?')
      expect(afterSingleRemovalRecovery.map(el => el.textContent)).toEqual(['a?', 'b?', 'c?'])

      // 2. General diff disposes row 2 and throws inside row 2's cleanup.
      const row2BeforeDiffCleanup = afterSingleRemovalRecovery[1]
      throwOnDisposeId = 2
      rollbackItems = [
        { id: 1, label: 'a' },
        { id: 2, label: 'b2' },
        { id: 3, label: 'c' },
      ]
      items.set([
        { id: 1, label: 'a' },
        { id: 4, label: 'd' },
      ])
      await nextTick()

      expect(capturedErrors).toEqual(['patch failed for 3', 'dispose failed for 2'])
      expect(groupSnapshotsAtError[1]).toEqual([afterSingleRemovalRecovery[0]])
      expect(groupSnapshotsAtError[1].every(el => el.isConnected)).toBe(true)

      const afterDiffRecovery = Array.from(host.querySelectorAll('span'))
      expect(afterDiffRecovery).toHaveLength(3)
      expect(afterDiffRecovery[1]).not.toBe(row2BeforeDiffCleanup)
      expect(row2BeforeDiffCleanup.isConnected).toBe(false)
      expect(group.current).toEqual(afterDiffRecovery)

      suffix.set('!!')
      expect(afterDiffRecovery.map(el => el.textContent)).toEqual(['a!!', 'b2!!', 'c!!'])

      // 3. Full clear disposes all rows and throws inside row 1's cleanup.
      const row1BeforeClear = afterDiffRecovery[0]
      throwOnDisposeId = 1
      rollbackItems = [{ id: 1, label: 'reborn' }]
      items.set([])
      await nextTick()

      expect(capturedErrors).toEqual([
        'patch failed for 3',
        'dispose failed for 2',
        'dispose failed for 1',
      ])
      expect(groupSnapshotsAtError[2]).toEqual([])

      const afterClearRecovery = Array.from(host.querySelectorAll('span'))
      expect(afterClearRecovery).toHaveLength(1)
      expect(afterClearRecovery[0]).not.toBe(row1BeforeClear)
      expect(row1BeforeClear.isConnected).toBe(false)
      expect(group.current).toEqual(afterClearRecovery)

      suffix.set('***')
      expect(afterClearRecovery.map(el => el.textContent)).toEqual(['reborn***'])
    } finally {
      root.dispose()
      disposeOwner(owner)
      items.dispose()
      suffix.dispose()
    }
    expect(group.current).toBeNull()
    expect(host.childNodes).toHaveLength(0)
  })
})
