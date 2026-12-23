# Collapse · 折叠面板

用于可独立展开的多个详情区。

## 常用参数与事件

- `accordion` `boolean`
- `activeKey` `CollapseItemKey|ReadonlyArray<CollapseItemKey>|null`
- `defaultActiveKey` `CollapseItemKey|ReadonlyArray<CollapseItemKey>|null`
- `bordered` `boolean`
- `ghost` `boolean`
- `onChange` `(nextValue, context)`

## 接入要点

- items 每项含 key、label、children。defaultActiveKey 给初值，activeKey 配 onChange 受控，accordion 限制单开。
- 单开与多开使用的活动键形态可能不同。受控时沿用 onChange 首参，保持 key 类型一致。

## 示例

```tsx
import { Collapse } from '@rue-js/design'

export const Demo = () => <Collapse items={[{ key: '1', label: '详情', children: '包邮' }]} />
```
