# Checkbox · 复选框

表示独立勾选或多选集合。

## 常用参数与事件

- `checked` `boolean`
- `defaultChecked` `boolean`
- `indeterminate` `boolean`
- `onCheckedChange` `(checked: boolean, event: Event)`
- `onChange` `(event: Event, meta: CheckboxChangeMeta)`
- `Group.onChange` `(checkedValue: CheckboxValue[])`

## 接入要点

- checked 控制勾选。onCheckedChange(checked,event) 首参为布尔值，onChange(event,meta) 首参为事件。indeterminate 表示部分选中。
- Checkbox.Group 的 onChange 返回选中值数组。
- 全选时用已选数量计算 checked 与 indeterminate。取消全部要同时复位两个状态。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Checkbox } from '@rue-js/design'

export const Demo = () => {
  const ok = ref(false)
  return (
    <Checkbox checked={ok.value} onCheckedChange={v => (ok.value = v)}>
      同意
    </Checkbox>
  )
}
```
