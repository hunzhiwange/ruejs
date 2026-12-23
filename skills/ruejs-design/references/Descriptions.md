# Descriptions · 描述列表

适合订单详情等只读字段，多条同结构记录用 Table。

## 常用参数与事件

- `column` `number|DescriptionsResponsiveValue<number>`
- `layout` `'horizontal'|'vertical'`，默认 `'horizontal'`
- `bordered` `boolean`，默认 `false`
- `colon` `boolean`，默认 `true`
- `size` `'small'|'default'|'middle'|'large'|'sm'|'md'|'lg'`

## 接入要点

- 子项用 Descriptions.Item，label 是字段名。column 设列数，bordered 加边框，大量字段可传 items。
- 窄屏减少 column，超长内容优先为值区域保留换行空间。

## 示例

```tsx
import { Descriptions } from '@rue-js/design'

export const Demo = () => (
  <Descriptions>
    <Descriptions.Item label="姓名">小王</Descriptions.Item>
  </Descriptions>
)
```
