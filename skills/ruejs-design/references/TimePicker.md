# TimePicker · 时间选择器

需要时分秒或时间区间时选它，跨日期选择交给 Calendar。

## 常用参数与事件

- `value` `string|null 或响应式引用`
- `defaultValue` `string|null`
- `format` `string`
- `use12Hours` `boolean`，默认 `false`
- `minuteStep` `number`，默认 `1`
- `needConfirm` `boolean`，默认 `false`
- `allowClear` `boolean|TimePickerAllowClearConfig`
- `disabledTime` `(selection: TimePickerValue|null) => TimePickerDisabledConfig|undefined`
- `onChange` `(value: string|null, timeString: string, info: TimePickerChangeInfo)`
- `onOpenChange` `(open: boolean)`

## 接入要点

- `disabledTime` 返回 disabledHours、disabledMinutes、disabledSeconds 等函数，分别给出禁用数值数组。
- value 为时间字符串或 null。onChange(value, timeString, info) 的首参可为空。format 设格式，minuteStep 设分钟间隔。
- 区间从根包导入 TimePickerRangePicker，value 是两个可空时间字符串组成的元组。
- needConfirm 开启后，把持久化逻辑放在 onChange。onCalendarChange 适合读取面板中的临时选择。
- 清空可能得到 null。表单字段使用字符串时，在提交边界处理空值。
- 范围起止值顺序固定，开始和结束均可能是 null。业务需校验起止关系。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { TimePicker } from '@rue-js/design'

export const StartTime = () => {
  const time = ref<string | null>('09:00:00')
  return (
    <TimePicker value={time.value} minuteStep={15} allowClear onChange={v => (time.value = v)} />
  )
}
```
