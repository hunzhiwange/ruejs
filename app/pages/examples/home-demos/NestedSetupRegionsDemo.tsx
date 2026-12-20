import { onScopeDispose, ref, signal } from '@rue-js/rue'

type MonitorProps = {
  channels: number
  revision: number
  offline: boolean
  released: (channel: number) => void
}

function ChannelMonitor(props: MonitorProps) {
  let readings = ''
  try {
    for (let channel = 1; channel <= props.channels; channel++) {
      switch (channel) {
        case 2:
          if (props.offline) throw new Error('通道 2 已断开')
      }
      const openedAt = ref(props.revision)
      onScopeDispose(() => props.released(channel))
      readings += `通道 ${channel} · 打开于第 ${openedAt.value} 版 · 当前第 ${props.revision} 版\n`
    }
    return <pre className="whitespace-pre-wrap">{String(readings)}</pre>
  } catch (error) {
    return (
      <p role="status" className="text-error">
        {error instanceof Error ? error.message : String(error)}
      </p>
    )
  }
}

export default function NestedSetupRegionsDemo() {
  const channels = signal(2)
  const revision = signal(1)
  const offline = signal(false)
  const lastReleased = signal('尚无')
  return (
    <section className="card bg-base-100 shadow">
      <div className="card-body gap-4">
        <h2 className="card-title">通道监视器</h2>
        <p>更新版本查看已打开通道的初始值。关闭或断开通道 2 会清理它，再次打开时会记录新的版本。</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" onClick={() => revision.update(n => n + 1)}>
            更新版本
          </button>
          <button className="btn" onClick={() => channels.update(n => (n === 2 ? 1 : 2))}>
            {channels.get() === 2 ? '关闭通道 2' : '打开通道 2'}
          </button>
          <button className="btn" onClick={() => offline.update(value => !value)}>
            {offline.get() ? '恢复连接' : '模拟断线'}
          </button>
        </div>
        <ChannelMonitor
          channels={channels.get()}
          revision={revision.get()}
          offline={offline.get()}
          released={channel => lastReleased.set(`通道 ${channel}`)}
        />
        <p>最近清理：{lastReleased.get()}</p>
      </div>
    </section>
  )
}
