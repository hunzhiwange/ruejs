# Transfer · 穿梭框

左右列表间移动记录，适合成员分配。

## 常用参数与事件

- `dataSource` 记录数组，每项提供唯一 key、title
- `targetKeys` `(string|number)[]`
- `selectedKeys` `(string|number)[]`
- `oneWay` `boolean`
- `showSearch` `boolean|TransferSearchConfig`
- `showSelectAll` `boolean`，默认 `true`
- `onChange` `(targetKeys: TransferKey[], direction: TransferDirection, moveKeys: TransferKey[])`
- `onSelectChange` `(sourceSelectedKeys: TransferKey[], targetSelectedKeys: TransferKey[])`
- `onSearch` `(direction: TransferDirection, value: string)`

## 接入要点

- dataSource 项提供稳定 key 和 title。targetKeys 表示右侧成员，selectedKeys 表示当前勾选项。
- onChange(targetKeys,direction,moveKeys) 同步右侧。onSelectChange(sourceKeys,targetKeys) 分别返回两侧勾选项。
- dataSource 保留两侧记录，右侧由 targetKeys 推导。记录移动后需要清理已失效的 selectedKeys。
- 保存时提交目标键集合，若接口只接收变化量，使用 direction 和 moveKeys 区分本次移入、移出。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Transfer } from '@rue-js/design'

export const Members = () => {
  const target = ref<(string | number)[]>([])
  return (
    <Transfer
      dataSource={[
        { key: 'a', title: '小林' },
        { key: 'b', title: '小王' },
      ]}
      targetKeys={target.value}
      onChange={keys => (target.value = keys)}
    />
  )
}
```
