import { type FC, ref } from '@rue-js/rue'
import SidebarPlayground from '../site/SidebarPlaygroundExample'
import Code from '../site/components/Code'
import ExampleTabs from './ExampleTabs'

type ExamplePlaygroundProps = {
  title: string
  source: string
  codeCardClassName?: string
  withoutSidebar?: boolean
}

const renderPlaygroundContent = (
  props: ExamplePlaygroundProps & { children?: unknown },
  activeTab: { value: 'preview' | 'code' },
  setActiveTab: (next: 'preview' | 'code') => void,
) => {
  const content = (
    <>
      <h1 className="text-5xl font-semibold mb-4 md:mb-4">{props.title}</h1>
      <ExampleTabs active={activeTab.value} onChange={setActiveTab} />

      <div className="mt-4 grid md:grid-cols-1 gap-6 items-start">
        {activeTab.value === 'code' && (
          <div
            className={`card bg-base-100 shadow overflow-auto ${props.codeCardClassName ?? ''}`.trim()}
          >
            <div className="card-body p-0">
              <Code className="h-full" lang="tsx" code={props.source} />
            </div>
          </div>
        )}

        {activeTab.value === 'preview' && <div>{props.children}</div>}
      </div>
    </>
  )

  if (props.withoutSidebar) {
    return <section className="mx-auto w-full max-w-6xl">{content}</section>
  }

  return <SidebarPlayground>{content}</SidebarPlayground>
}

const ExamplePlayground: FC<ExamplePlaygroundProps> = props => {
  const activeTab = ref<'preview' | 'code'>('preview')
  const setActiveTab = (next: 'preview' | 'code') => {
    activeTab.value = next
  }

  return renderPlaygroundContent(
    props as ExamplePlaygroundProps & { children?: unknown },
    activeTab,
    setActiveTab,
  )
}

export default ExamplePlayground
