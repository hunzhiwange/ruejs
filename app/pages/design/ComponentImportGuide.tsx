import type { FC } from '@rue-js/rue'
import Code from '../site/components/Code'

const ComponentImportGuide: FC<{ name: string; subpath: string }> = ({ name, subpath }) => (
  <section>
    <h2>导入方式</h2>
    <p>以下两种写法任选一种。</p>
    <div className="not-prose grid gap-4 lg:grid-cols-2">
      <div className="min-w-0">
        <p className="mb-2 text-sm font-medium">从包根入口具名导入</p>
        <Code lang="tsx" code={`import { ${name} } from '@rue-js/design'`} />
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-sm font-medium">从组件子路径默认导入</p>
        <Code lang="tsx" code={`import ${name} from '@rue-js/design/${subpath}'`} />
      </div>
    </div>
  </section>
)

export default ComponentImportGuide
