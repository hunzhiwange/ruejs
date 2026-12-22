import { Fragment, nextTick, signal, useRef } from '@rue-js/rue'

export default function FragmentRefsDemo() {
  const rows = useRef<readonly Element[] | null>(null)
  const members = signal([
    { id: 1, email: 'lin@example.com' },
    { id: 2, email: 'ming@' },
    { id: 3, email: '' },
  ])
  let nextId = 4
  const message = signal('')

  const add = async () => {
    message.set('')
    members.set([...members.get(), { id: nextId++, email: '' }])
    await nextTick()
    rows.current?.at(-1)?.querySelector('input')?.focus()
  }

  const moveUp = (id: number) => {
    const list = [...members.get()]
    const index = list.findIndex(member => member.id === id)
    if (index < 1) return
    const [member] = list.splice(index, 1)
    list.splice(index - 1, 0, member)
    members.set(list)
    message.set('')
  }

  const remove = (id: number) => {
    members.set(members.get().filter(member => member.id !== id))
    message.set('')
  }

  const validate = () => {
    // Fragment 收集的是当前 DOM 顺序下的 <li>，每行对应一个邮箱。
    const items = rows.current ?? []
    const invalid: HTMLInputElement[] = []
    for (const row of items) {
      const input = row.querySelector('input')!
      const valid = input.validity.valid
      input.setAttribute('aria-invalid', String(!valid))
      if (!valid) invalid.push(input)
    }
    if (invalid.length) {
      invalid[0].focus()
      message.set('有 ' + invalid.length + ' 个邮箱需要修改，已定位到第一处。')
    } else {
      message.set('全部 ' + items.length + ' 个邮箱格式正确。')
    }
  }

  return (
    <section className="card bg-base-100 shadow">
      <div className="card-body gap-5 p-4 sm:p-6">
        <div>
          <h2 className="card-title">团队邀请名单</h2>
          <p className="mt-2 text-sm text-base-content/70">
            先把最后一行上移，再检查邮箱。Fragment ref 会按新顺序聚焦第一个空白或格式错误的邮箱。
          </p>
        </div>
        <ol className="grid gap-3">
          <Fragment ref={rows}>
            {members.get().map((member, index) => (
              <li key={member.id} className="flex items-center gap-2">
                <span className="w-5 text-sm tabular-nums text-base-content/60">{index + 1}</span>
                <input
                  type="email"
                  required
                  aria-label={'第 ' + (index + 1) + ' 个邮箱'}
                  value={member.email}
                  placeholder="name@example.com"
                  className="input input-bordered min-w-0 flex-1 px-2 sm:px-3 aria-invalid:border-error aria-invalid:outline-error"
                  onInput={(event: Event) => {
                    const input = event.target as HTMLInputElement
                    member.email = input.value
                    input.removeAttribute('aria-invalid')
                    message.set('')
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost px-1 sm:px-3"
                  disabled={index === 0}
                  onClick={() => moveUp(member.id)}
                >
                  上移
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost px-1 sm:px-3 text-error"
                  onClick={() => remove(member.id)}
                >
                  移除
                </button>
              </li>
            ))}
          </Fragment>
        </ol>
        {members.get().length === 0 && <p className="text-sm">名单为空，请先添加邮箱。</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline" onClick={add}>
            添加邮箱
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!members.get().length}
            onClick={validate}
          >
            检查邮箱
          </button>
        </div>
        <p role="status" className="text-sm">
          {message.get() || '仅在本地检查邮箱格式，不会发送邀请。'}
        </p>
      </div>
    </section>
  )
}
