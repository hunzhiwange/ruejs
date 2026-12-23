# Popconfirm · 气泡确认框

轻量二次确认，复杂表单操作用 Modal。

## 常用参数与事件

- `title` `string|number`
- `placement` `PopconfirmPlacement`，默认 `'top'`
- `okText` 内容，默认 `'确认'`
- `cancelText` 内容，默认 `'取消'`
- `onConfirm` `(event?: MouseEvent) => void|boolean|Promise<any>`
- `onCancel` `(event?: MouseEvent)`
- `onOpenChange` `(open: boolean)`

## 接入要点

- title 给确认文案，description 补细节。onConfirm 可返回布尔值或 Promise，取消走 onCancel。受控用 open 和 onOpenChange。
- onConfirm 同步返回 false 时保持打开。返回 Promise 时自动等待，拒绝或解析为 false 也保持打开，业务需自行显示错误。

## 示例

```tsx
import { Popconfirm, Button } from '@rue-js/design'

export const Delete = ({ remove }: { remove: () => Promise<void> }) => (
  <Popconfirm title="确认删除？" onConfirm={remove}>
    <Button danger>删除</Button>
  </Popconfirm>
)
```
