# Form · 表单

示例把字段注册到同一实例，提交时只把通过校验的邮箱传给业务函数。

## 常用参数与事件

- `form` 由 useForm() 返回的实例
- `render` (form: FormInstance) => 表单内容
- `layout` `'horizontal'|'vertical'|'inline'`
- `initialValues` `Record<string, any>`
- `validateTrigger` `string|string[]`
- `preserve` `boolean`
- `scrollToFirstError` `boolean|(ScrollIntoViewOptions & { focus?: boolean })`
- `onValuesChange` `(changedValues, allValues)`
- `onFinish` `(values: any)`
- `onFinishFailed` `(info: { values, errorFields, outOfDate })`

## 接入要点

- initialValues 提供初值。Form.Item.name 可用路径数组。render 回调将字段绑定属性展开到控件，勾选项设 valuePropName="checked"。
- 外部控制用 `const [form] = useForm()`，传给 Form 的 form 属性。实例支持 setFieldsValue、resetFields、`await form.validateFields()`。
- 子组件用 useFormInstance()。监听字段读 useWatch("name",form).value，动态列表用 createFormList(form,"rows")。独立实例用 createForm()。
- 异步回填用 form.setFieldsValue(data)，它合并字段并通知视图，不能依赖它触发 onValuesChange。resetFields() 恢复初始快照，若要撤销到最近接口结果，单独保留该快照。
- 默认校验触发器为 onChange。rules 可设 required、type、pattern、min、max、message。失败时读取 info.errorFields，异步校验注意 outOfDate。
- 弹窗底部按钮不在表单内时调用 form.submit()。只需验证并取值时用 await form.validateFields()，捕获失败后保留当前输入。
- 提交按钮设置 htmlType="submit"。校验通过调用 onFinish，失败调用 onFinishFailed。

## 示例

```tsx
import { Form, Input, Button, useForm } from '@rue-js/design'

export const Contact = ({ save }: { save: (email: string) => void }) => {
  const [form] = useForm()
  return (
    <Form
      form={form}
      initialValues={{ email: '' }}
      onFinish={values => save(values.email)}
      render={f => (
        <div>
          <Form.Item
            form={f}
            name="email"
            label="邮箱"
            rules={[{ required: true, type: 'email', message: '请填写有效邮箱' }]}
            render={control => <Input {...control} />}
          />
          <Button htmlType="submit" color="primary">
            保存
          </Button>
          <Button onClick={() => form.resetFields()}>重置</Button>
        </div>
      )}
    />
  )
}
```
