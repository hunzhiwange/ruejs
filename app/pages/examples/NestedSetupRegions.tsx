import HomeSplitExamplePage from './createHomeSplitExamplePage'
import NestedSetupRegionsDemo from './home-demos/NestedSetupRegionsDemo'
import source from './home-demos/NestedSetupRegionsDemo.tsx?raw'

export default function NestedSetupRegions() {
  return (
    <HomeSplitExamplePage options={{ title: '嵌套控制流与 setup 清理', source }}>
      <NestedSetupRegionsDemo />
    </HomeSplitExamplePage>
  )
}
