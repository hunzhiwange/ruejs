# Message · 全局提示

短暂确认一次操作，静态方法放在事件回调中。

## 常用参数与事件

- `key` `string|number`
- `type` `'info'|'success'|'warning'|'error'|'loading'|'neutral'`
- `content` 消息正文
- `duration` `number|null`
- `closable` `boolean`
- `onClose` `(meta: ToastItemCloseMeta)`

## 接入要点

- content 为消息正文，duration 设显示时长，key 标识同一条消息。内联展示用 Message.Item。
- 用相同 key 更新同一任务的提示。长任务结束时可调用 Message.destroy(key)，避免残留加载提示。

## 示例

```tsx
import { Message } from '@rue-js/design'

export const notify = () => Message.success({ content: '已保存' })
```
