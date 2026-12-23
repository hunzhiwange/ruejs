# FileInput · 文件输入

选择本地文件或管理待上传列表，网络请求由应用负责。

## 常用参数与事件

- `accept` 文件类型或扩展名，如 image/\*
- `multiple` `boolean`
- `maxCount` `number`
- `drag` `boolean`
- `listType` `'text'|'picture'|'picture-card'`
- `fileList` `FileInputFile[]`
- `beforeUpload` `(file: File, fileList: File[]) => FileInputBeforeUploadResult`
- `onChange` `(event: Event) 或 (info: FileInputChangeInfo)`
- `onRemove` `(file: FileInputFile) => boolean|void|Promise<boolean|void>`

## 接入要点

- accept 限定文件类型，multiple 允许多选，maxCount 限制数量，drag 开启拖入。
- 原生模式从 Event 的目标读取 files。增强模式受控时写回 info.fileList。beforeUpload 用于预处理。
- 启用 maxCount、fileList 等增强选项后，按列表回调读取 info.fileList。info.source 区分 select、drop、remove。
- 上传前读取 file.originFileObj，已回显的远程记录可能没有本地文件。用稳定 uid 对应请求与文件项，失败时更新对应状态。

## 示例

```tsx
import { FileInput } from '@rue-js/design'

export const Demo = () => <FileInput multiple maxCount={3} accept="image/*" />
```
