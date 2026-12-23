# Status · 状态

表示在线、离线等状态，需要数量角标时也可配 count。

## 常用参数与事件

- `status` `StatusSemantic|StatusTone`
- `color` `StatusTone|string`
- `count` 内容
- `showZero` `boolean`，默认 `false`
- `overflowCount` `number`，默认 `99`
- `dot` `boolean`，默认 `false`

## 接入要点

- color 设状态点颜色，text 补充文字。计数用 count、overflowCount、showZero。无可见文字时提供 ariaLabel。
- 同一颜色的业务含义应固定。可见标签用 text，仅有圆点时补 ariaLabel。

## 示例

```tsx
import { Status } from '@rue-js/design'

export const Demo = () => <Status color="success" ariaLabel="在线" />
```
