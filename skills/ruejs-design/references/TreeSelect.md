# TreeSelect · 树选择

用选择框提交树中节点的值。只浏览或维护整棵树时用 Tree。

## 常用参数与事件

- `treeData` { value, title, children?, disabled? }[]
- `value` `单值、带标签的值、两者各自的数组或 null`
- `multiple` `boolean`
- `treeCheckable` `boolean`
- `treeCheckStrictly` `boolean`
- `showCheckedStrategy` `'SHOW_ALL'|'SHOW_PARENT'|'SHOW_CHILD'`，默认 `SHOW_CHILD`
- `showSearch` `boolean|TreeSelectShowSearchConfig`
- `treeExpandedKeys` `(string|number)[]`
- `onChange` `(value, label, extra: TreeSelectChangeExtra)`
- `onSearch` `(value: string)`

## 接入要点

- treeData 节点用 title、value、children。multiple 开启多选，treeCheckable 显示勾选框。
- onChange(value,label,extra) 取结果，单选清空处理 null。labelInValue 改为带标签对象。treeExpandedKeys 配 onTreeExpand 控制展开。
- value 是提交值，treeExpandedKeys 是界面展开状态。节点 value 保持唯一。按中文标题搜索时设 treeNodeFilterProp="title"。
- treeCheckStrictly 控制父子勾选关系。树上多选时先决定需要父级、子级还是全部，再选择 showCheckedStrategy。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { TreeSelect } from '@rue-js/design'

export const Region = () => {
  const id = ref<string | number | null>(null)
  return (
    <TreeSelect
      value={id.value}
      allowClear
      showSearch
      treeNodeFilterProp="title"
      treeData={[{ value: 'east', title: '华东', children: [{ value: 'sh', title: '上海' }] }]}
      onChange={v => {
        if (v === null || typeof v === 'string' || typeof v === 'number') id.value = v
      }}
    />
  )
}
```
