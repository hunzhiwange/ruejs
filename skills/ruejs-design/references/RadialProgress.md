# RadialProgress · 环形进度

适合仪表板中的紧凑进度展示。

## 常用参数与事件

- `value` `string|number`
- `max` `string|number`
- `size` `number|string|'small'|'default'|'medium'`
- `thickness` `string|number`
- `status` `'normal'|'exception'|'success'`
- `showInfo` `boolean`，默认 `true`

## 接入要点

- value 和 max 决定进度，size 调直径，thickness 调环宽。把中心文字放在子节点。
- 显式子节点是中心展示内容，随进度更新时用同一状态计算文本和环形数值。

## 示例

```tsx
import { RadialProgress } from '@rue-js/design'

export const Demo = () => <RadialProgress value={60}>60%</RadialProgress>
```
