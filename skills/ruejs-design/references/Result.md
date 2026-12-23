# Result · 结果页

作为提交结束、异常或无权限时的整页结果。

## 常用参数与事件

- `status` `ResultTone|ResultExceptionStatus`
- `title` `string|number`
- `subTitle` `string|number`
- `size` `'sm'|'md'|'lg'`
- `showIcon` `boolean`

## 接入要点

- status 选结果状态，title 和 subTitle 放结果与说明。icon 替换图标，showIcon 控制可见性。
- 将原因放到 subTitle，并在页面中给出可执行的后续动作。数据为空时使用 Empty。

## 示例

```tsx
import { Result } from '@rue-js/design'

export const Demo = () => <Result status="success" title="已提交" />
```
