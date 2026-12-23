# Mentions · 提及输入

在长文本中通过前缀查找并插入候选人。

## 常用参数与事件

- `prefix` `string|string[]`，默认 `'@'`
- `split` `string`，默认 `' '`
- `searchDebounce` `number`
- `autoSize` `boolean|MentionsAutoSizeConfig`
- `onSearch` `(text: string, prefix: string)`
- `onChange` `(text: string)`
- `onSelect` `(option: MentionsOption, prefix: string)`

## 接入要点

- options 定义候选，prefix 指定触发字符。onChange(text) 写回全文，onSearch(text,prefix) 查询，searchDebounce 控制延迟。
- 多个前缀共用输入框时，按 onSearch 的第二参区分数据源。保存全文用 onChange，选项元数据用 onSelect。

## 示例

```tsx
import { Mentions } from '@rue-js/design'

export const Demo = () => <Mentions options={[{ value: 'lin', label: '小林' }]} />
```
