# MockupBrowser · 浏览器样机

给示例内容添加浏览器外框。

## 常用参数与事件

- `url` 内容
- `showToolbar` `boolean`
- `bordered` `boolean`
- `contentBordered` `boolean`

## 接入要点

- url 设置地址，showToolbar 控制工具栏。自定义地址框用 MockupBrowser.AddressBar。
- 地址栏用于展示地址。实际预览区域需要由调用方传入页面内容。

## 示例

```tsx
import { MockupBrowser } from '@rue-js/design'

export const Demo = () => (
  <MockupBrowser>
    <MockupBrowser.Toolbar>example.com</MockupBrowser.Toolbar>
    <MockupBrowser.Content>网页</MockupBrowser.Content>
  </MockupBrowser>
)
```
