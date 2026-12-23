# Stat · 统计

展示金额、数量等单值指标。

## 常用参数与事件

- `direction` `'horizontal'|'vertical'`
- `Value.value` `string|number`
- `Value.prefix` `string|number`
- `Value.suffix` `string|number`
- `Value.loading` `boolean`

## 接入要点

- 每个 Stat.Item 包含 Title 和 Value。补充说明用 Stat.Desc，图标用 Stat.Figure，direction 调排列。
- 数值与单位可分别传给 Stat.Value 的 value 和 suffix，在请求期间用 loading 区分未知和零值。

## 示例

```tsx
import { Stat } from '@rue-js/design'

export const Demo = () => (
  <Stat>
    <Stat.Item>
      <Stat.Title>订单</Stat.Title>
      <Stat.Value>98</Stat.Value>
    </Stat.Item>
  </Stat>
)
```
