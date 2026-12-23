# Loading · 加载

等待操作完成时显示进行中状态。

## 常用参数与事件

- `spinning` `boolean`
- `delay` `number`
- `fullscreen` `boolean`
- `tip` `string`
- `percent` `number|'auto'`
- `size` `LoadingSize`

## 接入要点

- spinning 控制显示，delay 避免短请求闪烁。fullscreen 用于整页，description 补充文案。
- 局部请求优先包裹目标区域。需保留内容轮廓时使用 Skeleton，已知完成比例时使用 Progress。

## 示例

```tsx
import { Loading } from '@rue-js/design'

export const Demo = () => <Loading />
```
