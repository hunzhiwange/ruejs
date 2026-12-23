import { type FC, ref } from '@rue-js/rue'

const FormInputsDemo: FC = () => {
  const message = ref('Rue')
  const trimmed = ref('keep edges tidy')
  const age = ref<number | ''>(18)
  const note = ref('blur to sync')
  const accepted = ref(false)

  return (
    <div className="card bg-base-100 shadow">
      <div className="card-body">
        <h2 className="card-title">表单输入与转换</h2>
        <label>
          实时输入
          <input
            className="input"
            value={message.value}
            onInput={(event: Event) => {
              message.value = (event.target as HTMLInputElement).value
            }}
          />
        </label>
        <p>消息：{message.value}</p>
        <label>
          去掉首尾空格
          <input
            className="input"
            value={trimmed.value}
            onInput={(event: Event) => {
              trimmed.value = (event.target as HTMLInputElement).value.trim()
            }}
          />
        </label>
        <p>处理结果：{trimmed.value}</p>
        <label>
          转为数字
          <input
            className="input"
            type="number"
            value={age.value}
            onInput={(event: Event) => {
              const input = event.target as HTMLInputElement
              age.value = input.value === '' ? '' : input.valueAsNumber
            }}
          />
        </label>
        <p>年龄：{age.value}</p>
        <label>
          失焦后更新
          <input
            className="input"
            value={note.value}
            onChange={(event: Event) => {
              note.value = (event.target as HTMLInputElement).value
            }}
          />
        </label>
        <p>备注：{note.value}</p>
        <label>
          <input
            type="checkbox"
            checked={accepted.value}
            onChange={(event: Event) => {
              accepted.value = (event.target as HTMLInputElement).checked
            }}
          />{' '}
          同意协议
        </label>
        <p>已同意：{String(accepted.value)}</p>
      </div>
    </div>
  )
}

export default FormInputsDemo
