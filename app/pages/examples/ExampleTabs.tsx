import type { FC } from '@rue-js/rue'

type Tab = 'preview' | 'code'

const ExampleTabs: FC<{ active: Tab; onChange: (next: Tab) => void }> = props => (
  <div role="tablist" className="tabs tabs-box">
    <button
      role="tab"
      className={`tab ${props.active === 'preview' ? 'tab-active' : ''}`}
      onClick={() => {
        props.onChange('preview')
      }}
    >
      效果
    </button>
    <button
      role="tab"
      className={`tab ${props.active === 'code' ? 'tab-active' : ''}`}
      onClick={() => {
        props.onChange('code')
      }}
    >
      代码
    </button>
  </div>
)

export default ExampleTabs
