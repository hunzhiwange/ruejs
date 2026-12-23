# Select · 选择器

下例使用多选，并从 ctx.values 取得原始 ID 数组。

## 常用参数与事件

- `options` 每项包含 label、value，可选 disabled
- `value` `string | number | (string | number)[]`
- `mode` `'multiple'`
- `labelInValue` `boolean`
- `maxCount` `number`
- `allowClear` `boolean`
- `fieldNames` `{ value?, label?, options?, disabled?, title? }`
- `onChange` `(event: Event)`
- `onValueChange` `(value, context: SelectChangeContext)`
- `onSelect` `(value, option, event)`

## 接入要点

- 单选省略 mode，多选设 mode="multiple"。onChange 收到原生 Event，读取选择结果用 onValueChange。
- defaultValue 设初值。受控时传 value 并写回。allowClear 开启清空，fieldNames 映射选项字段。
- value 和 defaultValue 接收字符串、数字或这些值的数组。开启 labelInValue 会改变回调载荷，向 value 写回时仍使用原始 ID。
- 单选清空得到 null，多选清空得到空数组。ctx.labels、ctx.options 和 ctx.nativeEvent 可查询同次变更的附加信息。
- onSelect 和 onDeselect 处理单个增删。保存完整列表用 onValueChange，避免重复拼接。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Select } from '@rue-js/design'

export const Cities = () => {
  const ids = ref<(string | number)[]>([])
  return (
    <Select
      mode="multiple"
      allowClear
      value={ids.value}
      options={[
        { label: '上海', value: 1 },
        { label: '成都', value: 2 },
      ]}
      onValueChange={(_, ctx) => (ids.value = ctx.values)}
    />
  )
}
```
