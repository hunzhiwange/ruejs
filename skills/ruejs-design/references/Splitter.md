# Splitter · 分割面板

让用户拖动调整相邻面板的大小。

## 常用参数与事件

- `orientation` `'horizontal'|'vertical'`
- `lazy` `boolean`，默认 `false`
- `Panel.size` `number|string`
- `Panel.min` `number|string`
- `Panel.max` `number|string`
- `onResize` `(sizes: number[])`
- `onResizeEnd` `(sizes: number[])`

## 接入要点

- 每个 Splitter.Panel 配 size 或 defaultSize，min、max 限制尺寸。onResize(sizes) 返回数字数组，onResizeEnd 适合保存结果。
- 先给父容器明确尺寸。拖动过程只更新视图，onResizeEnd 再保存尺寸。面板 size 受控时应同步写回。

## 示例

```tsx
import { Splitter } from '@rue-js/design'

export const Demo = () => (
  <Splitter>
    <Splitter.Panel>目录</Splitter.Panel>
    <Splitter.Panel>正文</Splitter.Panel>
  </Splitter>
)
```
