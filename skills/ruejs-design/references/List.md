# List · 列表

多条数据每项布局不同、无需按列对齐时使用。

## 常用参数与事件

- `dataSource` `ReadonlyArray<T>`
- `rowKey` `keyof T|((item: T, index: number) => ListKey)`
- `renderItem` `(item: T, index: number) => any`
- `split` `boolean`，默认 `true`
- `itemLayout` `'horizontal'|'vertical'`，默认 `'horizontal'`
- `loading` `boolean|ListLoadingConfig`
- `pagination` `boolean|ListPaginationConfig|false`

## 接入要点

- 简单行用 List.Row。数据驱动用 dataSource 和 renderItem，emptyText 定义空态，loading 标记加载中。
- rowKey 优先用业务 id。已在接口端切页时只传当前列表并单独处理分页。

## 示例

```tsx
import { List } from '@rue-js/design'

export const Demo = () => (
  <List>
    <List.Row>订单 1</List.Row>
  </List>
)
```
