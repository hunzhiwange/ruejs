# Radio · 单选框

适合选项少且需要同时看见的单选场景。

## 常用参数与事件

- `name` `string`
- `value` `string|number|boolean`
- `checked` `boolean`
- `onCheckedChange` `(checked: boolean, event: Event)`
- `Group.value` `string|number|boolean`
- `Group.onChange` `(value: RadioValue|undefined, event: Event, meta: RadioGroupChangeMeta)`

## 接入要点

- 单项 onCheckedChange 返回布尔值。整组用 Radio.Group 的 value 和 onChange(value,event,meta)，值可为字符串、数字或布尔值。
- 受控时让同一组共享一个选中值，由每项 value 与其比较得到 checked。选项多时改用 Select。

## 示例

```tsx
import { Radio } from '@rue-js/design'

export const Demo = () => <Radio name="plan" value="pro" />
```
