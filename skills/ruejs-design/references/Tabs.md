# Tabs · 选项卡

同页切换多个内容区，适合共享上下文的视图。

## 常用参数与事件

- `items` { key, label, content?, disabled? }[]
- `activeKey` `string`
- `defaultActiveKey` `string`
- `type` `'line'|'card'|'editable-card'`
- `placement` `'top'|'bottom'`
- `destroyOnHidden` `boolean`
- `onChange` `(key: string)`
- `onEdit` `(eventOrKey: MouseEvent|string, action: 'add'|'remove')`

## 接入要点

- items 使用唯一字符串 key 和 label。activeKey 配 onChange(key)，初值用 defaultActiveKey。
- destroyOnHidden 控制隐藏时是否销毁内容。需要保留表单状态时设为 false。
- 异步删掉激活项后，将 activeKey 设为仍存在的 key。onEdit 的首参在新增时为事件、移除时为键。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Tabs } from '@rue-js/design'

export const Demo = () => {
  const tab = ref('a')
  return (
    <Tabs
      items={[
        { key: 'a', label: '全部' },
        { key: 'b', label: '待付' },
      ]}
      activeKey={tab.value}
      onChange={k => (tab.value = k)}
    />
  )
}
```
