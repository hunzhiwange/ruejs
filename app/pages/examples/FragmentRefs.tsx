import HomeSplitExamplePage from './createHomeSplitExamplePage'
import FragmentRefsDemo from './home-demos/FragmentRefsDemo'
import source from './home-demos/FragmentRefsDemo.tsx?raw'

const FragmentRefs = () => (
  <HomeSplitExamplePage options={{ title: 'Fragment ref 批量校验', source }}>
    <FragmentRefsDemo />
  </HomeSplitExamplePage>
)

export default FragmentRefs
