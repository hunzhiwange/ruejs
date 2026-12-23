# Tree · 树控件

示例只保存完整勾选的键。需要半选状态时保留 onCheck 返回对象的 halfChecked。

## 常用参数与事件

- `treeData` { key, title, children?, disabled?, isLeaf? }[]
- `selectedKeys` `TreeKey[]`
- `expandedKeys` `TreeKey[]`
- `checkedKeys` `TreeKey[] | { checked, halfChecked }`
- `multiple` `boolean`
- `checkStrictly` `boolean`
- `virtual` `boolean`，默认 `true`
- `loadData` `(node: TreeNode) => Promise<any>|void`
- `onSelect` `(selectedKeys: TreeKey[], info: TreeEventInfo)`
- `onCheck` `(checkedKeys, info)`
- `onExpand` `(expandedKeys: TreeKey[], info: TreeEventInfo)`

## 接入要点

- treeData 节点用唯一 key、title、children。selectedKeys 配 onSelect(keys,info)，expandedKeys 配 onExpand。
- checkable 开启勾选。onCheck(checkedKeys,info) 首参可能是键数组或含 checked 和 halfChecked 的对象。
- 单击高亮、展开、勾选分别是三套状态，不能把 selectedKeys 当成 checkedKeys。全树的 key 保持唯一且类型一致。
- 异步展开用 loadData(node)，完成后更新对应 children。拖动用 onDrop 的 dragNode、dropPosition、dropToGap 计算插入位置，并写回 treeData。
- TreeKey 是 string 或 number。接口回填的键类型要与节点键一致。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Tree } from '@rue-js/design'

export const Departments = () => {
  const checked = ref<(string | number)[]>([])
  return (
    <Tree
      checkable
      defaultExpandAll
      checkedKeys={checked.value}
      treeData={[{ key: 'org', title: '总部', children: [{ key: 'sales', title: '销售部' }] }]}
      onCheck={keys => (checked.value = Array.isArray(keys) ? keys : keys.checked)}
    />
  )
}
```
