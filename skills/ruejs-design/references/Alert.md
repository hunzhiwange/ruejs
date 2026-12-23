# Alert · 提示

用于页面内持续可见的警告或错误。

## 常用参数与事件

- `type` `'info'|'success'|'warning'|'error'`
- `variant` `'info'|'success'|'warning'|'error'`
- `showIcon` `boolean`
- `closable` `boolean`
- `banner` `boolean`
- `onClose` `(event: MouseEvent)`

## 接入要点

- type 表示消息类别。title 和 description 分别放标题、说明。closable 显示关闭按钮，onClose 响应关闭。
- 表单字段错误优先在字段附近显示。整单提交失败可用 Alert 汇总并提供重试入口。

## 示例

```tsx
import { Alert } from '@rue-js/design'

export const Demo = () => <Alert type="error">提交失败</Alert>
```
