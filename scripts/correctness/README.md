# Rue 正确性验证

从仓库根目录运行。先用 `index` 查清单，改动一个行为时按完整标题复现，交付前用 `part` 验证所属分片。CI 用 `report` 读取同一轮 Vitest 结果。三个入口都只依赖仓库文件和本地工具，无需 `.plans`。

## 准备与定向运行

CI 使用 [.node-version](../../.node-version) 的 Node 22.23.1、仓库指定的 pnpm、Rust stable、rustfmt 和 wasm32-wasip1。新检出先执行以下准备命令。插件构建会执行 cargo fmt，有并行 Rust 改动时先协调。转换代码变化后重新构建并记录 Wasm 的 SHA-256，再复现同一输入。

```sh
pnpm install
pnpm --filter @rue-js/swc-plugin-rue build
pnpm run prepare-unit-test-artifacts
node scripts/correctness/verify.mjs index
node scripts/correctness/verify.mjs part r6-services
pnpm exec vitest run --project unit-jsdom packages/runtime/__tests__/correctness-sequences.spec.ts -t 'reactive sequence sync seed 1227'
pnpm exec vitest run --project e2e packages/rue/__tests__/e2e/correctness-render.spec.ts -t 'render-03-writes hydrate'
```

`part` 接受 [history](history) 中不带扩展名的文件名，按项目和文件去重后执行整份测试文件，只核对该分片的映射，退出时删除临时报告。Vitest 的 `-t` 接受正则，标题含括号、问号时应转义或取唯一片段。确认目标实际命中。根项目 `unit` 与 `unit-jsdom` 合并到报告组 `unit`，RSC 使用包内配置。

浏览器夹具使用 playwright-core。若未找到本机 Chrome 或 Chromium，将 `CHROME_PATH` 设为可执行文件的绝对路径。用 pnpm exec 让 esbuild 在 PATH 上可见。[浏览器辅助模块](../../packages/rue/__tests__/e2e/correctness-browser.ts) 每例新建离线上下文，只应答本地入口页，阻止外部请求并收集 pageerror。遇到历史回退失败，先看操作前缀中首次分歧的 URL、位置和页面，再检查 popstate、守卫结果与订阅释放。同 URL 的不同历史条目要分开验证。

## 从失败回到输入

### 固定种子

[操作模型](../../packages/runtime/__tests__/correctness-model.ts) 用普通数据独立求值。`lcg32-v1` 的默认输入为 1227、2601、6006，每个种子分别在 sync 和 frame 下运行 32 步。`--sequence.shuffle --sequence.seed=1227` 只控制 Vitest 执行顺序。

```sh
pnpm exec vitest run packages/runtime/__tests__/correctness-sequences.spec.ts -t 'replays the first mismatching commit'
pnpm exec vitest run packages/runtime/__tests__/correctness-sequences.spec.ts -t 'reactive sequence sync seed 1227'
```

第一条用例在第 6 步批量写入后将 DOM 文本改为 `synthetic`，捕获 `phase=commit`、`field=text`。初值为 count 1、score 3、列表 [4]。依次设 count 为 2、替换 score 为 5、在下标 1 插入 6、将下标 0 改为 7、移除下标 1，最后批量写入 8 和 9。保留错误中 `Replay:` 后的 JSON，含版本、种子、初值及截至首次失败的操作。在[同文件](../../packages/runtime/__tests__/correctness-sequences.spec.ts)的测试内按原调度调用 `await run(prefix, 'sync')`。合成例额外传第三参 6，会重现同一错误。第二条命令从原种子跑完全部步骤。生成器升级后保留静态前缀。

### 一种写法的三个阶段

以 `s.items?.push(arg())` 为例，在 [r6-compiler.json](history/r6-compiler.json) 搜索完整标题，沿 `file` 找到对应断言。

1. 挂载用 `round 6 mounted state writes K03 s.items?.push(arg())`（r6:main:K03）。检查方法读取、参数求值各一次，返回 2，内存及 DOM 从 A 变为 A,B。
2. 服务端解析用 `round 6 hydrated state writes K22 s.items?.push(arg())`（r6:main:K22）。先检查 renderToString 结果解析后的段落文本 A。此时尚未点击。
3. 同一 K22 等待 ready 后核实原段落被复用，写入并等待 nextTick，核对 get、arg 顺序和内存、DOM 的 A,B。若解析即错，先看服务端输出。若内存正确而页面过期，再查认领和更新订阅。

```sh
pnpm exec vitest run packages/runtime/__tests__/compiledStatePath.codegen.spec.tsx -t 'mounted state writes K03'
pnpm exec vitest run packages/server-renderer/__tests__/round6-state-write-parity.spec.ts -t 'hydrated state writes K22'
```

Chromium 的 `render-03-writes mount` 和 `render-03-writes hydrate` 在 [required.json](required.json) 登记，使用字面量 B。可在临时副本把手写预期的 `items.push('B')` 改成 `items.push('DIFF')`，保留组件源码。定位首差时看 mode、phase、step、field。第 1 步 optional push 预期 `pushassignA,DIFF|1:1`，实际 `pushassignA,B|1:1`。恢复预期后重跑两种模式。

## 增加行为和映射

- 在 [runtime 测试](../../packages/runtime/__tests__) 的 correctness-syntax 中增加等价写法，以普通 JS 或明确常量核对短路、求值顺序、次数、返回值及 DOM。生命周期用 correctness-lifecycle 控制 Promise 完成次序、异常与卸载后静默。
- 在 [共享渲染场景](../../packages/server-renderer/__tests__/correctness-render-cases.ts) 给新输入稳定编号，逐阶段写明挂载、解析、认领、更新和卸载预期。检查服务端和浏览器消费者都枚举了新编号。用 correctness-observations 比较原节点、命名空间、键顺序、实时值与默认值。跨包序列写入 [correctness-history](../../packages/rue/__tests__/e2e/correctness-history.spec.ts)，覆盖 Router、Store 和实际页面。
- 每例独立建根，在 finally 或清理钩子中卸载、释放订阅、还原调度、关闭页面和浏览器。等待 ready、nextTick 或实际事件。测试夹具只从测试目录导入。
- 新必测标题写入 required.json 对应组。新文件需同步 [catalog.mjs](catalog.mjs) 的能力归属和最低数量，核实 [verify.mjs](verify.mjs) 与 [Vitest 配置](../../vite.config.ts) 项目一致。用 JSON 的 assertionResults[].fullName，包含 describe 层级。
- 补历史行为时在原 source 的 checks 添加中文 behavior、具体 assertion、project、仓库相对 file 和 fullName。前两轮保留 title。复用测试时指出各自对应的断言。新来源范围须同步 catalog 和来源总量校验，不能以等量换号代替。再跑 index、对应 part 和 `pnpm exec vitest run scripts/__tests__/correctness-verifier.spec.ts`。
- 判定接口移除要同时查修复记录、现行类型、实例和正式测试。例如 [五轮 N01–04](history/r5-kernel.json) 对照提交 b8e9d816，验证两类 computed 的类型和实例都缺少路径写方法，保留路径读取、整值更新和源通知。保留原编号、移除依据和替代或拒绝断言。尚未确认的缺陷应保存复现，不能跳过或改低预期。

## CI 报告与漏测演练

[工作流](../../.github/workflows/test.yml) 的 unit-test 依次检查索引、单元报告和独立 RSC 报告，另跑 Text。e2e-test 检查浏览器报告。保留类型和 tree-shaking 检查。以下按作业列出命令，本地模拟时先设置 `RUNNER_TEMP=$(mktemp -d)`，用绝对路径让包内命令写到同一目录。

```sh
set -e
node scripts/correctness/verify.mjs index
rm -f "$RUNNER_TEMP/rue-unit.json"
pnpm run test-unit --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/rue-unit.json"
node scripts/correctness/verify.mjs report unit "$RUNNER_TEMP/rue-unit.json"

rm -f "$RUNNER_TEMP/rue-rsc.json"
pnpm --dir packages/rue-rsc exec vitest run src/core/payload.test.ts --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/rue-rsc.json"
node scripts/correctness/verify.mjs report rsc "$RUNNER_TEMP/rue-rsc.json"

rm -f "$RUNNER_TEMP/rue-e2e.json"
pnpm run test-e2e --reporter=default --reporter=json --outputFile.json="$RUNNER_TEMP/rue-e2e.json"
node scripts/correctness/verify.mjs report e2e "$RUNNER_TEMP/rue-e2e.json"
```

报告使用绝对测试路径，应在同一检出目录校验。开始时间必须覆盖测试和清单的修改时间。空集合、错误项目、缺失或重复标题、跳过、待处理、失败均会非零退出。unit 中重命名 describe 可能让文件全绿却报“缺测试标题或状态”。e2e 即使允许零测试，空 testResults 仍报“空报告”。RSC 可对刚生成的报告做以下演练，保留原件。

```sh
node -e 'const r = require(process.argv[1]); r.testResults[0].assertionResults = []; console.log(JSON.stringify(r))' "$RUNNER_TEMP/rue-rsc.json" > "$RUNNER_TEMP/missing.json"
if node scripts/correctness/verify.mjs report rsc "$RUNNER_TEMP/missing.json"; then
  echo '漏测被误接受' >&2
  exit 1
fi
rm -f "$RUNNER_TEMP/missing.json"
```

确认退出码 1，输出含 `r4:main:P01`、`Rue RSC payload stream decoding isolates split UTF-8 characters in concurrent reads` 和“缺测试标题或状态”。定位后重新生成报告。仅清理自己创建的临时文件和空目录。

## 本地联调记录（2026-12-27）

Node 26.13.0、pnpm 11.0.9、Vitest 4.1.10，Wasm SHA-256 为 `28548cec675bd117969037a5b7f44c92e4103a6b0842a76c241cbde28e6fd174`。前两轮 27 + 24 个实施任务，后四轮 94 + (80 + 57) + 60 + 77 个审计编号。12 个分片共 419 个来源、670 条映射。按项目、文件和完整标题去重得到 557 个历史测试，加上 53 个必测标题，扣除 3 个重合标题，共 607 个目标。

| 报告组 | 历史映射 | 历史去重 | 必测标题 | 合并去重 |
| ------ | -------: | -------: | -------: | -------: |
| unit   |      655 |      544 |       39 |      583 |
| e2e    |        9 |        7 |       14 |       18 |
| rsc    |        6 |        6 |        0 |        6 |

本地定向运行记录如下。时间取 Vitest Duration，分片和 check 取命令墙钟时间。各行有重叠，不累加。

| 场景                                | 结果                                      |    秒 |
| ----------------------------------- | ----------------------------------------- | ----: |
| 工作区 unit 映射涉及的 108 个文件   | 907 通过，报告覆盖 583 个目标             | 39.80 |
| 无审计目录的源码副本，4 个 e2e 文件 | 18 通过，报告覆盖 18 个目标               |  3.54 |
| RSC payload                         | 13 通过，报告覆盖 6 个目标                |  0.18 |
| r6-services                         | 45 个来源、55 条映射、43 个去重测试       |  9.08 |
| 乱序 1227                           | 语法 23、序列 7、生命周期 7、服务端渲染 2 |  1.70 |
| Chromium 渲染                       | 挂载 3、水合 3                            |  2.84 |
| 校验器                              | 24 通过                                   |  5.95 |
| pnpm run check                      | 类型和编译器边界通过                      |  1.26 |

复核时另从提交 `16e0f083` 导出不含审计目录的源码，复用本机依赖和构建产物。索引通过，unit 的 897 项测试均通过，但报告因缺少 5 个不同标题被拒绝，涉及 r1:main:25 及 r3:main:R02、R03、R04、R17。上表工作区结果包含当时未提交的运行时与测试变更。仅将这 8 个文件的工作区版本加入同一源码副本，907 项通过（54.47 秒），报告命中 583 个目标。合入这些变更后须在干净检出复验。未运行全仓测试或远端 GitHub Actions。
