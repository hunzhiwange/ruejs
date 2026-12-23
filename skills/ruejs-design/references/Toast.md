# Toast · 轻提示

在指定容器中编排一组浮层消息。

## 常用参数与事件

- `placement` `如 top-end、bottom-start、bottom-center`
- `Item.type` `'neutral'|'info'|'success'|'warning'|'error'|'loading'`
- `Item.duration` `number|null`
- `Item.closable` `boolean`
- `Item.onOpenChange` `(open: boolean, meta: ToastItemCloseMeta)`

## 接入要点

- 容器用 placement 定位，inset 设边距，gap 设间隔。每条用 Toast.Item，操作和关闭分别用 Toast.Action、Toast.Close。
- Toast.Item.duration 按秒计，传 0 时不会自动消失，应提供关闭动作。简单全局提示用 Message。

## 示例

```tsx
import { Toast } from '@rue-js/design'

export const Demo = () => (
  <Toast placement="top-end">
    <Toast.Item type="success" title="已保存" />
  </Toast>
)
```
