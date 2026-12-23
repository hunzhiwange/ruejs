# Notification · 通知提醒框

需要标题、详情或操作入口的较长通知。

## 常用参数与事件

- `placement` `'top'|'topLeft'|'topRight'|'bottom'|'bottomLeft'|'bottomRight'`
- `message` 内容
- `description` 内容
- `duration` `number|false|null`，默认 `4.5`
- `pauseOnHover` `boolean`
- `showProgress` `boolean`
- `onClose` `(meta: NotificationCloseMeta)`

## 接入要点

- 在事件中调用。message 为标题，description 为正文，placement 控制位置。用 key 定位通知。
- duration 按秒计，默认 4.5 秒，默认显示在右上角。对同一后台任务重复通知时复用 key。

## 示例

```tsx
import { Notification } from '@rue-js/design'

export const notify = () => Notification.success({ message: '导出完成', description: '请下载文件' })
```
