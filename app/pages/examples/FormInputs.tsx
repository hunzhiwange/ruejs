import HomeSplitExamplePage from './createHomeSplitExamplePage'
import FormInputsDemo from './home-demos/FormInputsDemo'
import source from './home-demos/FormInputsDemo.tsx?raw'

const FormInputs = () => (
  <HomeSplitExamplePage
    options={{
      title: '表单输入与转换',
      source,
    }}
  >
    <FormInputsDemo />
  </HomeSplitExamplePage>
)

export default FormInputs
