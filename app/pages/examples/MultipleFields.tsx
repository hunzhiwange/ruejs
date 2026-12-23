import HomeSplitExamplePage from './createHomeSplitExamplePage'
import MultipleFieldsDemo from './home-demos/MultipleFieldsDemo'
import source from './home-demos/MultipleFieldsDemo.tsx?raw'

const MultipleFields = () => (
  <HomeSplitExamplePage
    options={{
      title: '多字段表单',
      source,
    }}
  >
    <MultipleFieldsDemo />
  </HomeSplitExamplePage>
)

export default MultipleFields
