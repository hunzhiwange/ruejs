import HomeSplitExamplePage from './createHomeSplitExamplePage'
import ControlledComponentDemo from './home-demos/ControlledComponentDemo'
import source from './home-demos/ControlledComponentDemo.tsx?raw'

const ControlledComponent = () => (
  <HomeSplitExamplePage
    options={{
      title: '受控组件',
      source,
    }}
  >
    <ControlledComponentDemo />
  </HomeSplitExamplePage>
)

export default ControlledComponent
