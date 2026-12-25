// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'

import { createComputed } from '../src/runtime-core/reactive-kernel/computed'
import { ReactiveEffectRuntime, createEffect } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'

describe('runtime TypeScript reactive-kernel computed gate and error recovery', () => {
  it('skips downstream computed and scheduled effect when upstream computed value is unchanged', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const source = createSignal(runtime, 2)
    let c1Runs = 0
    let c2Runs = 0
    let leftRuns = 0
    let rightRuns = 0
    let diamondRuns = 0
    let effectRuns = 0

    const c1 = createComputed(runtime, () => {
      c1Runs += 1
      return Math.floor(source.get() / 2)
    })
    const c2 = createComputed(runtime, () => {
      c2Runs += 1
      return c1.get() * 10
    })

    const left = createComputed(runtime, () => {
      leftRuns += 1
      return Math.floor(source.get() / 2)
    })
    const right = createComputed(runtime, () => {
      rightRuns += 1
      return Math.floor(source.get() / 4)
    })
    const diamond = createComputed(runtime, () => {
      diamondRuns += 1
      return left.get() + right.get()
    })

    const queued: Array<() => void> = []
    const seen: number[] = []
    const effect = createEffect(
      runtime,
      () => {
        effectRuns += 1
        seen.push(c2.get() + diamond.get())
      },
      {
        scheduler: runner => {
          queued.push(runner)
        },
      },
    )

    expect(queued).toHaveLength(1)
    queued.shift()!()
    expect(seen).toEqual([11])
    expect({ c1Runs, c2Runs, leftRuns, rightRuns, diamondRuns, effectRuns }).toEqual({
      c1Runs: 1,
      c2Runs: 1,
      leftRuns: 1,
      rightRuns: 1,
      diamondRuns: 1,
      effectRuns: 1,
    })

    // 2 -> 3: floor(3/2) === 1, floor(3/4) === 0，上游派生值均未变
    source.set(3)
    while (queued.length > 0) queued.shift()!()

    // 直接读取链式与钻石下游 Computed 也不应触发重算
    expect(c2.get()).toBe(10)
    expect(diamond.get()).toBe(1)
    expect(seen).toEqual([11])
    expect({ c1Runs, c2Runs, leftRuns, rightRuns, diamondRuns, effectRuns }).toEqual({
      c1Runs: 2,
      c2Runs: 1,
      leftRuns: 2,
      rightRuns: 2,
      diamondRuns: 1,
      effectRuns: 1,
    })

    // 3 -> 4: 上游派生值变化，下游 Computed 与自定义 scheduler 的 Effect 均应恢复更新
    source.set(4)
    expect(queued).toHaveLength(1)
    queued.shift()!()
    expect(seen).toEqual([11, 23])
    expect({ c1Runs, c2Runs, leftRuns, rightRuns, diamondRuns, effectRuns }).toEqual({
      c1Runs: 3,
      c2Runs: 2,
      leftRuns: 3,
      rightRuns: 3,
      diamondRuns: 2,
      effectRuns: 2,
    })

    effect.dispose()
  })

  it('does not eagerly evaluate guarded branch computed when guard signal flips', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const user = createSignal<{ name: string } | null>(runtime, { name: 'rue' })
    let upperRuns = 0
    const upper = createComputed(runtime, () => {
      upperRuns += 1
      return user.get()!.name.toUpperCase()
    })
    const hasUser = createComputed(runtime, () => user.get() !== null)

    const effectLog: string[] = []
    const guardedEffect = createEffect(runtime, () => {
      const current = user.get()
      effectLog.push(current !== null ? upper.get() : 'empty')
    })

    const computedGuardedEffectLog: string[] = []
    const computedGuardedEffect = createEffect(runtime, () => {
      computedGuardedEffectLog.push(hasUser.get() ? upper.get() : 'none')
    })

    const guardedComputed = createComputed(runtime, () => {
      const current = user.get()
      return current !== null ? upper.get() : 'fallback'
    })

    expect(effectLog).toEqual(['RUE'])
    expect(computedGuardedEffectLog).toEqual(['RUE'])
    expect(guardedComputed.get()).toBe('RUE')
    expect(upperRuns).toBe(1)

    // 守卫置空时，按依赖顺序短路，绝不抢先求值过期分支 upper
    expect(() => user.set(null)).not.toThrow()
    expect(effectLog).toEqual(['RUE', 'empty'])
    expect(computedGuardedEffectLog).toEqual(['RUE', 'none'])
    expect(guardedComputed.get()).toBe('fallback')
    expect(upperRuns).toBe(1)

    // 守卫切回非空对象后，重新求值分支 upper
    user.set({ name: 'kernel' })
    expect(effectLog).toEqual(['RUE', 'empty', 'KERNEL'])
    expect(computedGuardedEffectLog).toEqual(['RUE', 'none', 'KERNEL'])
    expect(guardedComputed.get()).toBe('KERNEL')
    expect(upperRuns).toBe(2)

    guardedEffect.dispose()
    computedGuardedEffect.dispose()
  })

  it('rethrows unhandled computed error without caching undefined as clean', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    // 场景 1：首次无依赖抛错后不缓存 undefined 为 Clean，条件恢复后可正常计算
    let shouldFail = true
    let statelessRuns = 0
    const stateless = createComputed(runtime, () => {
      statelessRuns += 1
      if (shouldFail) throw new Error('initial failure')
      return 'recovered'
    })

    expect(() => stateless.get()).toThrow('initial failure')
    expect(statelessRuns).toBe(1)
    expect(() => stateless.get()).toThrow('initial failure')
    expect(statelessRuns).toBe(2)

    shouldFail = false
    expect(stateless.get()).toBe('recovered')
    expect(statelessRuns).toBe(3)
    expect(stateless.get()).toBe('recovered')
    expect(statelessRuns).toBe(3)

    // 场景 2：带依赖的计算属性中途抛错不锁死 undefined，依赖更新后恢复计算并通知下游
    const input = createSignal(runtime, 1)
    let dependentRuns = 0
    const dependent = createComputed(runtime, () => {
      dependentRuns += 1
      const value = input.get()
      if (value < 0) throw new Error('negative input')
      return value * 2
    })

    expect(dependent.get()).toBe(2)
    expect(dependentRuns).toBe(1)

    input.set(-1)
    expect(() => dependent.get()).toThrow('negative input')
    expect(dependentRuns).toBe(2)
    expect(() => dependent.get()).toThrow('negative input')
    expect(dependentRuns).toBe(3)

    input.set(5)
    expect(dependent.get()).toBe(10)
    expect(dependentRuns).toBe(4)
    expect(dependent.get()).toBe(10)
    expect(dependentRuns).toBe(4)
  })

  it('deduplicates custom scheduler triggers while pending and gates deep computed chains', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const source = createSignal(runtime, 0)
    let tailRuns = 0
    let current = createComputed(runtime, () => Math.floor(source.get() / 2))
    for (let i = 0; i < 64; i += 1) {
      const prev = current
      current = createComputed(runtime, () => {
        if (i === 63) tailRuns += 1
        return prev.get() + 1
      })
    }

    const queued: Array<() => void> = []
    let effectRuns = 0
    const values: number[] = []
    const effect = createEffect(
      runtime,
      () => {
        effectRuns += 1
        values.push(current.get())
      },
      { scheduler: runner => queued.push(runner) },
    )

    queued.shift()!()
    expect(values).toEqual([64])
    expect(tailRuns).toBe(1)
    expect(effectRuns).toBe(1)

    // 连续多次触发且最终派生值未变：自定义 scheduler 仅入队一次，执行 runner 时经门控跳过
    source.set(1)
    source.set(0)
    source.set(1)
    expect(queued).toHaveLength(1)
    queued.shift()!()
    expect(values).toEqual([64])
    expect(tailRuns).toBe(1)
    expect(effectRuns).toBe(1)

    // 派生值变化时恢复通知并更新
    source.set(2)
    expect(queued).toHaveLength(1)
    queued.shift()!()
    expect(values).toEqual([64, 65])
    expect(tailRuns).toBe(2)
    expect(effectRuns).toBe(2)

    effect.dispose()
  })

  it('recovers downstream effects and onErrorCaptured computed nodes after dependency fixes', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const input = createSignal(runtime, -1)
    const derived = createComputed(runtime, () => {
      const v = input.get()
      if (v < 0) throw new Error('invalid')
      return v * 3
    })

    const log: string[] = []
    const effect = createEffect(runtime, () => {
      try {
        log.push(`ok:${derived.get()}`)
      } catch (error) {
        log.push(`err:${(error as Error).message}`)
      }
    })

    expect(log).toEqual(['err:invalid'])
    input.set(4)
    expect(log).toEqual(['err:invalid', 'ok:12'])
    effect.dispose()

    // onErrorCaptured 捕获异常时同样不把 undefined 写为 Clean
    const captured: unknown[] = []
    const guardedRuntime = new ReactiveEffectRuntime({
      onErrorCaptured: error => {
        captured.push(error)
        return true
      },
    })
    guardedRuntime.setScheduling('sync')
    let broken = true
    let runs = 0
    const guardedComputed = createComputed(guardedRuntime, () => {
      runs += 1
      if (broken) throw new Error('captured-boom')
      return 'ok'
    })

    expect(guardedComputed.get()).toBeUndefined()
    expect(captured).toHaveLength(1)
    expect(runs).toBe(1)

    broken = false
    expect(guardedComputed.get()).toBe('ok')
    expect(runs).toBe(2)
  })
})
