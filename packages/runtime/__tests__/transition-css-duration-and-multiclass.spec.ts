// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runTransitionPhase } from '../src/compiler-runtime/builtins/transition-phase'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { evaluateComponent } from './compiled-component-test-utils'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setReactiveScheduling('frame')
  document.body.replaceChildren()
  document.head.replaceChildren()
})

describe('compiled Transition CSS duration detection and multi-class splitting', () => {
  it('applies, advances, and cleans up space-separated custom transition classes without throwing', async () => {
    setReactiveScheduling('sync')
    const { exports: app } = evaluateComponent(`
      import { Transition, signal } from '@rue-js/rue';
      export const show = signal(false);
      export const View = () => (
        <Transition
          duration={40}
          enterFromClass="  opacity-0   scale-95 "
          enterActiveClass="transition duration-100 ease-out"
          enterToClass="opacity-100 scale-100"
          leaveFromClass="opacity-100   scale-100"
          leaveActiveClass="transition  duration-75"
          leaveToClass="opacity-0 scale-90"
        >
          {show.get() && <div class="box">box</div>}
        </Transition>
      );
    `)
    const root = app.View()
    root.__rue_compiled_mount(document.body)

    expect(() => app.show.set(true)).not.toThrow()
    const box = document.querySelector('.box') as HTMLElement
    expect(box).not.toBeNull()
    expect(box.classList.contains('opacity-0')).toBe(true)
    expect(box.classList.contains('scale-95')).toBe(true)
    expect(box.classList.contains('transition')).toBe(true)
    expect(box.classList.contains('duration-100')).toBe(true)
    expect(box.classList.contains('ease-out')).toBe(true)

    await sleep(60)
    expect(box.classList.contains('opacity-0')).toBe(false)
    expect(box.classList.contains('opacity-100')).toBe(false)
    expect(box.classList.contains('transition')).toBe(false)
    expect(box.classList.contains('box')).toBe(true)

    expect(() => app.show.set(false)).not.toThrow()
    const leaving = document.querySelector('.box') as HTMLElement
    expect(leaving).not.toBeNull()
    expect(leaving.classList.contains('transition')).toBe(true)
    expect(leaving.classList.contains('duration-75')).toBe(true)
    expect(leaving.classList.contains('opacity-100')).toBe(true)

    await sleep(60)
    expect(document.querySelector('.box')).toBeNull()
    root.dispose()
  })

  it('handles empty and whitespace-only transition class props safely', () => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    el.className = 'base'
    const done = vi.fn()

    expect(() => {
      runTransitionPhase(
        el,
        {
          duration: 30,
          enterFromClass: '   ',
          enterActiveClass: '',
          enterToClass: ' \t\n ',
        },
        'enter',
        done,
      )
    }).not.toThrow()

    expect(el.className).toBe('base')
    vi.advanceTimersByTime(30)
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('waits for CSS transitionend before removing leaving node when duration is omitted', async () => {
    setReactiveScheduling('sync')
    const { exports: app } = evaluateComponent(`
      import { Transition, signal } from '@rue-js/rue';
      export const show = signal(true);
      export const events = [];
      export const View = () => (
        <Transition name="fade" onAfterLeave={() => events.push('afterLeave')}>
          {show.get() && <div class="box" style="transition: opacity 300ms ease">box</div>}
        </Transition>
      );
    `)
    const root = app.View()
    root.__rue_compiled_mount(document.body)

    app.show.set(false)
    await sleep(40)

    const leaving = document.querySelector('.box') as HTMLElement | null
    expect(leaving).not.toBeNull()
    expect(leaving!.classList.contains('fade-leave-active')).toBe(true)
    expect(app.events).toEqual([])

    leaving!.dispatchEvent(new Event('transitionend'))
    expect(document.querySelector('.box')).toBeNull()
    expect(app.events).toEqual(['afterLeave'])
    root.dispose()
  })

  it('detects CSS transition duration defined in active stylesheet class', async () => {
    setReactiveScheduling('sync')
    const style = document.createElement('style')
    style.textContent =
      '.sheet-leave-active { transition: opacity 250ms cubic-bezier(0.4, 0, 0.2, 1) 50ms; }'
    document.head.appendChild(style)

    const { exports: app } = evaluateComponent(`
      import { Transition, signal } from '@rue-js/rue';
      export const show = signal(true);
      export const View = () => (
        <Transition name="sheet">{show.get() && <div class="panel">panel</div>}</Transition>
      );
    `)
    const root = app.View()
    root.__rue_compiled_mount(document.body)

    app.show.set(false)
    await sleep(30)
    const leaving = document.querySelector('.panel') as HTMLElement | null
    expect(leaving).not.toBeNull()
    expect(leaving!.classList.contains('sheet-leave-active')).toBe(true)

    leaving!.dispatchEvent(new Event('transitionend'))
    expect(document.querySelector('.panel')).toBeNull()
    root.dispose()
  })

  it('waits for animationend for CSS animations and ignores bubbled descendant events', () => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    const child = document.createElement('span')
    el.appendChild(child)
    el.style.animation = 'pop-out 200ms ease 50ms'
    document.body.appendChild(el)

    const done = vi.fn()
    const afterLeave = vi.fn()
    runTransitionPhase(el, { name: 'pop', onAfterLeave: afterLeave }, 'leave', done)

    // Wrong event type and bubbled child events must be ignored
    el.dispatchEvent(new Event('transitionend'))
    child.dispatchEvent(new Event('animationend', { bubbles: true }))
    expect(done).not.toHaveBeenCalled()

    // Not yet timed out before 200 + 50 + 50 = 300ms
    vi.advanceTimersByTime(100)
    expect(done).not.toHaveBeenCalled()

    el.dispatchEvent(new Event('animationend'))
    expect(done).toHaveBeenCalledTimes(1)
    expect(afterLeave).toHaveBeenCalledTimes(1)
    expect(el.classList.contains('pop-leave-active')).toBe(false)
  })

  it('falls back to computed CSS timeout + buffer when transitionend never fires', () => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    document.body.appendChild(el)

    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      transitionDuration: '0.1s, 0.25s',
      transitionDelay: '0.05s, 0s',
      animationDuration: '0s',
      animationDelay: '0s',
      transition: '',
      animation: '',
    } as unknown as CSSStyleDeclaration)

    const done = vi.fn()
    runTransitionPhase(el, { name: 'fade' }, 'leave', done)

    // max(100 + 50, 250 + 0) = 250ms, fallback buffer = +50ms -> 300ms
    vi.advanceTimersByTime(299)
    expect(done).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('waits for each transitioned property and ignores repeated and descendant events', () => {
    vi.useFakeTimers()
    const el = document.body.appendChild(document.createElement('div'))
    const child = el.appendChild(document.createElement('span'))
    el.style.transitionProperty = 'opacity, transform'
    el.style.transitionDuration = '70ms, 600ms'
    const done = vi.fn()
    runTransitionPhase(el, {}, 'leave', done)
    const end = (target: Element, propertyName: string) =>
      target.dispatchEvent(
        Object.assign(new Event('transitionend', { bubbles: true }), { propertyName }),
      )
    vi.advanceTimersByTime(70)
    end(el, 'opacity')
    end(el, 'opacity')
    end(child, 'transform')
    expect(el.classList.contains('rue-leave-active')).toBe(true)
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(530)
    end(el, 'transform')
    expect(el.classList.contains('rue-leave-active')).toBe(false)
    vi.runAllTimers()
    expect(done).toHaveBeenCalledOnce()
  })

  it('uses the buffered deadline when a declared property never changes', () => {
    vi.useFakeTimers()
    const el = document.body.appendChild(document.createElement('div'))
    el.style.transitionProperty = 'opacity, transform, color'
    el.style.transitionDuration = '100ms, 400ms'
    el.style.transitionDelay = '-50ms'
    const done = vi.fn()
    runTransitionPhase(el, {}, 'leave', done)
    el.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'opacity' }))
    vi.advanceTimersByTime(399)
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(done).toHaveBeenCalledOnce()
  })

  it('keeps a wildcard transition active after a named property reports twice', () => {
    vi.useFakeTimers()
    const el = document.body.appendChild(document.createElement('div'))
    el.style.transitionProperty = 'all, opacity'
    el.style.transitionDuration = '300ms, 70ms'
    const done = vi.fn()
    runTransitionPhase(el, {}, 'leave', done)
    for (const propertyName of ['opacity', 'opacity', 'transform']) {
      el.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName }))
    }
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(350)
    expect(done).toHaveBeenCalledOnce()
  })

  it('cycles animation timings and waits for finite iterations alongside an infinite animation', () => {
    vi.useFakeTimers()
    const el = document.body.appendChild(document.createElement('div'))
    el.style.animationName = 'fast, spin, zoom'
    el.style.animationDuration = '140ms'
    el.style.animationIterationCount = '1, infinite, 4'
    const done = vi.fn()
    runTransitionPhase(el, {}, 'leave', done)
    const end = (animationName: string) =>
      el.dispatchEvent(Object.assign(new Event('animationend'), { animationName }))
    end('fast')
    end('spin')
    vi.advanceTimersByTime(250)
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(359)
    expect(done).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    end('zoom')
    expect(done).toHaveBeenCalledOnce()
  })

  it('finishes once on a single animation end', () => {
    vi.useFakeTimers()
    const el = document.body.appendChild(document.createElement('div'))
    el.style.animationName = 'zoom'
    el.style.animationDuration = '90ms'
    const done = vi.fn()
    runTransitionPhase(el, {}, 'leave', done)
    el.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'zoom' }))
    expect(done).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(done).toHaveBeenCalledOnce()
  })

  it('cleans up transitionend listener and fallback timer on cancel', () => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    el.style.transition = 'opacity 200ms ease'
    document.body.appendChild(el)

    const done = vi.fn()
    const afterLeave = vi.fn()
    const leaveCancelled = vi.fn()
    const active = runTransitionPhase(
      el,
      {
        name: 'fade',
        leaveActiveClass: 'leaving active-mark',
        onAfterLeave: afterLeave,
        onLeaveCancelled: leaveCancelled,
      },
      'leave',
      done,
    )

    expect(el.classList.contains('leaving')).toBe(true)
    expect(el.classList.contains('active-mark')).toBe(true)

    active.cancel()
    expect(leaveCancelled).toHaveBeenCalledTimes(1)
    expect(el.classList.contains('leaving')).toBe(false)
    expect(el.classList.contains('active-mark')).toBe(false)

    // Subsequent events or elapsed fallback timers must not settle a cancelled phase
    el.dispatchEvent(new Event('transitionend'))
    vi.advanceTimersByTime(500)
    expect(done).not.toHaveBeenCalled()
    expect(afterLeave).not.toHaveBeenCalled()
  })

  it('honors explicit type and partial object duration overrides', () => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    el.style.transition = 'opacity 100ms ease'
    el.style.animation = 'bounce 300ms ease'
    document.body.appendChild(el)

    // Explicit type="transition" picks transitionend over longer animation
    const doneType = vi.fn()
    runTransitionPhase(el, { name: 'mix', type: 'transition' }, 'leave', doneType)
    el.dispatchEvent(new Event('animationend'))
    expect(doneType).not.toHaveBeenCalled()
    el.dispatchEvent(new Event('transitionend'))
    expect(doneType).toHaveBeenCalledTimes(1)

    // Partial duration { enter: 40 } uses explicit 40ms for enter, CSS animation for leave
    const doneEnter = vi.fn()
    runTransitionPhase(el, { duration: { enter: 40 } }, 'enter', doneEnter)
    vi.advanceTimersByTime(39)
    expect(doneEnter).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(doneEnter).toHaveBeenCalledTimes(1)

    const doneLeave = vi.fn()
    runTransitionPhase(el, { duration: { enter: 40 } }, 'leave', doneLeave)
    vi.advanceTimersByTime(50)
    expect(doneLeave).not.toHaveBeenCalled()
    el.dispatchEvent(new Event('animationend'))
    expect(doneLeave).toHaveBeenCalledTimes(1)
  })
})
