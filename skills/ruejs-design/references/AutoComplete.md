# AutoComplete · 自动完成

允许输入候选列表以外的文本。仅允许选项值时用 Select。

## 常用参数与事件

- `value` `string|number`
- `options` `AutoCompleteOptionData[]`
- `filterOption` `boolean|((inputValue: string, option: AutoCompleteOption) => boolean)`
- `defaultActiveFirstOption` `boolean`，默认 `true`
- `allowClear` `boolean|AutoCompleteAllowClearConfig`
- `onSearch` `(value: string)`
- `onSelect` `(value: AutoCompleteValue, option: AutoCompleteOption)`
- `onChange` `(value: string)`

## 接入要点

- onChange(text) 写回输入，onSearch(text) 查候选，onSelect(value,option) 处理选中。
- 服务端已过滤时设 filterOption={false}。open 配 onOpenChange 控制下拉层。
- 远程搜索对 onSearch 做防抖，忽略晚于新请求返回的旧结果。仅在 onSelect 中保存匹配项的业务标识。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { AutoComplete } from '@rue-js/design'

export const SearchCity = () => {
  const text = ref('')
  return (
    <AutoComplete
      value={text.value}
      allowClear
      options={[{ value: '上海' }, { value: '成都' }]}
      onChange={next => (text.value = next)}
    />
  )
}
```
