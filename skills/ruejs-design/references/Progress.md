# Progress · 进度条

表示已完成工作量，适合一行内的长条进度。

## 常用参数与事件

- `type` `'line'|'circle'|'dashboard'`，默认 `'line'`
- `value` `数值或对应响应式引用`
- `percent` `数值或对应响应式引用`
- `max` `数值或对应响应式引用`
- `showInfo` `boolean`，默认 `true`
- `status` `进度状态或对应响应式引用`
- `format` `(percent?: number, successPercent?: number) => string`

## 接入要点

- type 默认 line。已知比例用 percent，已知分子分母用 value 和 max。showInfo 控制文字，format 自定义显示。
- 传 value、max 时确认单位相同，例如已上传字节和总字节。总量未知时改用 Loading。

## 示例

```tsx
import { Progress } from '@rue-js/design'

export const Demo = () => <Progress value={60} max={100} />
```
