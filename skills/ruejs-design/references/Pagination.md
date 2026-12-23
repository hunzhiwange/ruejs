# Pagination · 分页

在组件外部控制接口分页，示例在改变每页条数时回到首页。

## 常用参数与事件

- `current` `number`
- `pageSize` `number`
- `total` `number`
- `showSizeChanger` `boolean`
- `pageSizeOptions` `Array<number|string>`
- `showQuickJumper` `boolean|{ goButton?: any }`
- `onChange` `(page: number, pageSize: number)`

## 接入要点

- total 是记录数。current 和 pageSize 受控时在 onChange(page,pageSize) 同步两者。
- 初值用 defaultCurrent、defaultPageSize。showSizeChanger 显示条数选择，pageSizeOptions 配置候选值。
- 默认从第 1 页开始，每页 10 条。接口若用零基下标，只在请求边界换算。
- 删除最后一条后按 total 重新限制页码。避免同时在两个回调里重复发起查询。

## 示例

```tsx
import { Pagination } from '@rue-js/design'

type Props = {
  page: number
  size: number
  total: number
  fetchPage: (p: number, size: number) => void
}
export const Pager = ({ page, size, total, fetchPage }: Props) => (
  <Pagination
    total={total}
    current={page}
    pageSize={size}
    showSizeChanger
    onChange={(p, next) => fetchPage(next === size ? p : 1, next)}
  />
)
```
