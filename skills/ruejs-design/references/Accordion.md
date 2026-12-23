# Accordion · 手风琴

一组问题只允许展开一项时使用。

## 常用参数与事件

- `use` `'radio'|'details'`，默认 `'radio'`
- `name` `string`
- `multiple` `boolean`
- `activeKey` `AccordionItemKey|null`
- `defaultActiveKey` `AccordionItemKey|null`
- `onToggle` `(open: boolean, context: AccordionChangeContext)`

## 接入要点

- 同组条目共用 name。单项用 open 和 onToggle(open, context)，多项可传 items、multiple 和 openKeys。
- 默认使用单选机制。不同区域要用不同 name，避免展开一个区域时关掉另一组。

## 示例

```tsx
import { Accordion } from '@rue-js/design'

export const Demo = () => (
  <Accordion name="faq">
    <Accordion.Title>运费</Accordion.Title>
    <Accordion.Content>包邮</Accordion.Content>
  </Accordion>
)
```
