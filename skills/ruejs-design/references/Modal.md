# Modal · 模态框

适合需要明确确认或编辑的对话框。简单删除确认可直接用 Popconfirm。

## 常用参数与事件

- `open` `boolean`
- `defaultOpen` `boolean`，默认 `false`
- `maskClosable` `boolean`，默认 `true`
- `keyboard` `boolean`，默认 `true`
- `destroyOnHidden` `boolean`，默认 `true`
- `confirmLoading` `boolean`，默认 `false`
- `footer` `string|number|null|false|((originNode?: any) => any)`
- `onOk` `(event: MouseEvent)`
- `onCancel` `(event: MouseEvent|KeyboardEvent)`
- `onOpenChange` `(open: boolean)`

## 接入要点

- onOk 处理确认，onCancel 处理取消，afterClose 在关闭后触发。footer 自定义底栏。
- 声明式 Modal 点击确定只调用 onOk。异步成功后手动关闭，失败时保留输入。confirmLoading 阻止重复确认。
- 取消路径会调用 onCancel、onClose 并请求关闭。清理逻辑集中在一处。destroyOnHidden 默认开启，需保留草稿时把状态放在弹窗外。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Modal, Button, Message } from '@rue-js/design'

export const Confirm = ({ save }: { save: () => Promise<void> }) => {
  const open = ref(false)
  const busy = ref(false)
  async function submit() {
    busy.value = true
    try {
      await save()
      open.value = false
    } catch {
      Message.error({ content: '保存失败，请重试' })
    } finally {
      busy.value = false
    }
  }
  return (
    <div>
      <Button onClick={() => (open.value = true)}>提交</Button>
      <Modal
        title="确认提交"
        open={open.value}
        confirmLoading={busy.value}
        onOk={submit}
        onOpenChange={v => (open.value = v)}
      >
        保存当前修改？
      </Modal>
    </div>
  )
}
```
