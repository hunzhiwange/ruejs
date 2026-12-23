# MockupPhone · 手机样机

用手机外框承载移动端内容。

## 常用参数与事件

- `size` `'xs'|'sm'|'md'|'lg'|'xl'|'small'|'middle'|'medium'|'large'`
- `color` `MockupPhoneTone`
- `camera` `boolean|MockupPhoneCameraConfig`
- `display` `MockupPhoneDisplayConfig`

## 接入要点

- size 和 color 控制外框。Camera 为摄像头，Display 放屏幕内容。
- 外框只提供视觉容器。长内容在 Display 内安排滚动区，另用真实窄视口检查响应式行为。

## 示例

```tsx
import { MockupPhone } from '@rue-js/design'

export const Demo = () => (
  <MockupPhone>
    <MockupPhone.Camera />
    <MockupPhone.Display>应用</MockupPhone.Display>
  </MockupPhone>
)
```
