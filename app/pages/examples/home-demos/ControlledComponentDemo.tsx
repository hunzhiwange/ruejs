import { type FC, ref } from '@rue-js/rue'

const ControlledInput: FC<{
  value?: string
  onChange?: (value: string) => void
}> = props => {
  return (
    <input
      className="block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-400 focus:ring focus:ring-blue-200 focus:ring-opacity-50 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500 px-3 py-2"
      value={props.value ?? ''}
      onInput={(event: Event) => props.onChange?.((event.target as HTMLInputElement).value)}
    />
  )
}

const ControlledCheckbox: FC<{
  checked?: boolean
  onChange?: (value: boolean) => void
}> = props => {
  return (
    <label className="flex items-center space-x-2">
      <input
        type="checkbox"
        className="h-4 w-4 rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50 focus:ring-offset-0 disabled:cursor-not-allowed disabled:text-gray-400"
        checked={!!props.checked}
        onChange={(event: Event) => props.onChange?.((event.target as HTMLInputElement).checked)}
      />
      <span className="text-sm font-medium text-gray-700">同意协议</span>
    </label>
  )
}

const name = ref('小明')
const agree = ref(false)

const ControlledComponentDemo: FC = () => {
  return (
    <div className="card bg-base-100 shadow">
      <div className="card-body">
        <h2 className="text-2xl font-semibold text-emerald-600 mb-3">受控组件</h2>
        <ControlledInput
          value={name.value}
          onChange={value => {
            name.value = value
          }}
        />
        <p className="text-gray-700">姓名：{name.value}</p>
        <ControlledCheckbox
          checked={agree.value}
          onChange={checked => {
            agree.value = checked
          }}
        />
        <p className="text-gray-700">同意状态：{agree.value ? '是' : '否'}</p>
      </div>
    </div>
  )
}

export default ControlledComponentDemo
