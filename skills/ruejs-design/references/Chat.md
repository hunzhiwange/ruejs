# Chat · 聊天气泡

用消息气泡区分发送者和接收者。

## 常用参数与事件

- `placement` `'start'|'end'`
- `message` 内容
- `avatarSrc` `string`
- `header` 内容
- `footer` 内容
- `color` `如 primary、success、warning`

## 接入要点

- 气泡内容放 Chat.Bubble，头像、姓名和时间分别放 Chat.Image、Chat.Header、Chat.Footer。多条可传 items。
- placement 用 start 和 end 区分双方。消息列表项应使用稳定 key，避免追加时重建已有内容。

## 示例

```tsx
import { Chat } from '@rue-js/design'

export const Demo = () => (
  <Chat>
    <Chat.Bubble>你好</Chat.Bubble>
  </Chat>
)
```
