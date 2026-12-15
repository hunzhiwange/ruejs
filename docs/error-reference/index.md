# 错误参考

排查问题时，请保留控制台中第一条报错和对应的组件路径。后续报错可能是同一个问题引起的。

## 运行时错误 {#runtime-errors}

| 错误信息                             | 排查方法                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| `mountApp target was not found`      | 检查挂载选择器是否匹配页面中的容器，以及挂载时容器是否已存在。                      |
| `mountApp target already has an app` | 检查入口是否执行了两次。要更换应用，先卸载原实例。                                  |
| `Rue duplicate list key`             | 检查同一列表内的每一项是否有唯一且稳定的键。                                        |
| `Rue teleport target missing`        | 确认目标选择器和目标节点的创建时机。                                                |
| `Rue hydration mismatch`             | 按错误路径对照构建产物和浏览器中的节点，检查首屏条件、列表顺序及水合前的 DOM 修改。 |

有关组件错误处理，参见 [onErrorCaptured](/api/api/composition-api-lifecycle#onerrorcaptured)。

## 编译器错误 {#compiler-errors}

| 错误信息                                            | 排查方法                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| `Rue SSR/claim requires shallow destructured props` | 将嵌套解构改为先读取顶层属性，再在组件内部读取子属性。                         |
| `Rue compiler left residual JSX`                    | 根据报错位置找到未转换的 JSX，检查它所在的表达式，将复杂的子树提取为独立组件。 |
