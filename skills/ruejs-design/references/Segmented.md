# Segmented · 分段选择

在少量互斥模式间切换，如日、周、月。

## 常用参数与事件

- `value` `string|number`
- `options` `SegmentedOptions<ValueType>`，默认 `[]`
- `size` `'small'|'default'|'middle'|'medium'|'large'|'sm'|'md'|'lg'`，默认 `'middle'`
- `block` `boolean`，默认 `false`
- `vertical` `boolean`
- `onChange` `(value: ValueType)`

## 接入要点

- options 可用字符串数组。用 value 配 onChange(value)，默认选中用 defaultValue。block 撑满容器，vertical 纵向排列。
- 直接切换同一份数据的展示模式用 Segmented。需要独立内容面板时用 Tabs。

## 示例

```tsx
import { Segmented } from '@rue-js/design'

export const Demo = () => <Segmented options={['日', '周']} defaultValue="日" />
```
