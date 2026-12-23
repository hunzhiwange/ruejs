# Calendar · 日历

按月或年显示日期，适合排期和日期面板。

## 常用参数与事件

- `value` `Date|string|number`
- `mode` `'month'|'year'`
- `locale` `string`
- `weekStartsOn` 0|1|2|3|4|5|6
- `validRange` `[CalendarValue, CalendarValue]`
- `disabledDate` `(date: Date) => boolean`
- `onChange` `(date: Date)`
- `onSelect` `(date: Date, info: CalendarSelectInfo)`
- `onPanelChange` `(date: Date, mode: CalendarMode)`

## 接入要点

- value 接受 Date、字符串或数字，onChange 返回 Date。mode 为 month 或 year，onPanelChange(date,mode) 监听翻页。
- validRange 限定日期范围，disabledDate 禁选单日，dateCellRender 自定义日期格。
- 面板切换用 onPanelChange 区分，选择行为可从 onSelect(date,info) 读取。避免在多个回调中重复请求同一天的数据。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Calendar } from '@rue-js/design'

export const Demo = () => {
  const day = ref(new Date())
  return <Calendar value={day.value} locale="zh-CN" onChange={date => (day.value = date)} />
}
```
