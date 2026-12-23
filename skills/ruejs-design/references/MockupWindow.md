# MockupWindow · 窗口样机

展示普通应用窗口和工具栏。

## 常用参数与事件

- `title` `string|number`
- `description` `string|number`
- `bordered` `boolean`
- `padding` `'none'|'sm'|'md'|'lg'`

## 接入要点

- title、description 提供窗口信息。自定义工具区用 MockupWindow.Toolbar，内容放 MockupWindow.Body。
- 用 Header 放标题和操作，Body 放工作区。需要展示地址栏时改用 MockupBrowser。

## 示例

```tsx
import { MockupWindow } from '@rue-js/design'

export const Demo = () => (
  <MockupWindow>
    <MockupWindow.Body>内容</MockupWindow.Body>
  </MockupWindow>
)
```
