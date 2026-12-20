import HomeSplitExamplePage from './createHomeSplitExamplePage'
import TopLevelDerivedReactivityDemo from './home-demos/TopLevelDerivedReactivityDemo'
import source from './home-demos/TopLevelDerivedReactivityDemo.tsx?raw'

const TopLevelDerivedReactivity = () => (
  <HomeSplitExamplePage options={{ title: '顶层派生与解构响应式', source }}>
    <TopLevelDerivedReactivityDemo />
  </HomeSplitExamplePage>
)

export default TopLevelDerivedReactivity
