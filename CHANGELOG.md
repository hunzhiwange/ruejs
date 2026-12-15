## [0.9.16](https://github.com/hunzhiwange/ruejs/compare/v0.9.15...v0.9.16) (2026-12-15)

## [0.9.15](https://github.com/hunzhiwange/ruejs/compare/v0.9.14...v0.9.15) (2026-12-15)


### Bug Fixes

* **release:** 修复远端提交和 CI 检查的仓库地址 ([1d7c2d3](https://github.com/hunzhiwange/ruejs/commit/1d7c2d38dd5211779deb843aa94f06bc8c3ac29b))
* **select:** 修复内联列表选中值同步与布尔属性编译 ([e1f8298](https://github.com/hunzhiwange/ruejs/commit/e1f82985a364dd3f4a99111f22a830b3bb79b37b))
* **site:** 保留静态文档页面的完整布局和交互 ([c16e760](https://github.com/hunzhiwange/ruejs/commit/c16e760f3a120e56e237228a9c54b16ff9286f09))


### Features

* **design:** 新增订货宝主题与订单列表示例 ([7e77fd4](https://github.com/hunzhiwange/ruejs/commit/7e77fd41405b2278c272c73b6e6e5f36ce0fa74d))
* **examples:** 添加内联列表下拉框演示页面 ([14fe287](https://github.com/hunzhiwange/ruejs/commit/14fe287b13549f5183d42fbc45b28e1498ffae1c))

## [0.9.7](https://github.com/hunzhiwange/ruejs/compare/v0.9.6...v0.9.7) (2026-09-06)


### Features

* 修复因为性能优化的错误 ([5fb3e1f](https://github.com/hunzhiwange/ruejs/commit/5fb3e1f616b1be97e714d23a0e8c8925bda0d5de))
* 性能优化 ([4a94773](https://github.com/hunzhiwange/ruejs/commit/4a94773572cb9d064f33335267ef7ac0dedaa75c))

## [0.9.4](https://github.com/hunzhiwange/ruejs/compare/v0.9.3...v0.9.4) (2026-09-06)


### Features

* JSX最终展示值自动解包;useEffect依赖数组兼容;useState完全兼容React;清理-hooks-api; ([87f1d83](https://github.com/hunzhiwange/ruejs/commit/87f1d83a60d8175252d8e0b57f03fc8c4a0bf832))
* v-memo、r-memo 现在按 key 保存行缓存，交换行复用原 DOM，依赖不变时跳过行内更新，删除行时释放订阅 ([6b267a8](https://github.com/hunzhiwange/ruejs/commit/6b267a8a00a8b70f9489ae0d94f23e4cf19c0a38))
* 修复 make deploy-static-site ([19f3713](https://github.com/hunzhiwange/ruejs/commit/19f37136d51633ef5ff43b813602680c5dcc5958))
* 修复 已修复这 10 个 SSR 错误。根因是服务端错误执行了 DOM ref，让组件在服务端节点上调用浏览器 API；现在 SSR 不再绑定 DOM ref，客户端行为保持正常。 ([17fc7a3](https://github.com/hunzhiwange/ruejs/commit/17fc7a32d77ddc9582acbc743dbd5daf570e76d3))
* 修复readme ([8ef810e](https://github.com/hunzhiwange/ruejs/commit/8ef810e9a1c2f74b918b7bc537f776477fa5c35d))

# [0.9.0](https://github.com/hunzhiwange/ruejs/compare/v0.8.21...v0.9.0) (2026-09-04)


### Features

* 框架底层架构重写，完整移除虚拟 DOM 遗留产物 ([4a2850c](https://github.com/hunzhiwange/ruejs/commit/4a2850c6d012ea1c9d5d0d858ea727cbc5bfc036))

## [0.8.17](https://github.com/hunzhiwange/ruejs/compare/v0.8.16...v0.8.17) (2026-08-29)


### Features

* 架构调整，只支持 esm ([242a05f](https://github.com/hunzhiwange/ruejs/commit/242a05ff75b19ee4a3ba638c0a011ee1665fb3d4))
* 清理 esm ([c87eb6e](https://github.com/hunzhiwange/ruejs/commit/c87eb6e38d09060b31a0afb6230402c1216cf40b))

## [0.8.16](https://github.com/hunzhiwange/ruejs/compare/v0.8.15...v0.8.16) (2026-08-29)


### Features

* 更新新版本,优化架构 ([30f631e](https://github.com/hunzhiwange/ruejs/commit/30f631e139f28a5e5de3f1be96ac0a1bb56808ca))

## [0.8.15](https://github.com/hunzhiwange/ruejs/compare/v0.8.14...v0.8.15) (2026-08-26)


### Features

* 框架性能优化，将运行时 rust 迁移到 JS ([c20ab06](https://github.com/hunzhiwange/ruejs/commit/c20ab06cc3e21fe4af0971d40c0b6b9cb7b76ea8))

## [0.8.14](https://github.com/hunzhiwange/ruejs/compare/v0.8.13...v0.8.14) (2026-08-25)


### Features

* 框架性能优化 ([32c2bc8](https://github.com/hunzhiwange/ruejs/commit/32c2bc8ee290737b353701931b756f2e27a76f3b))

## [0.8.13](https://github.com/hunzhiwange/ruejs/compare/v0.8.12...v0.8.13) (2026-08-24)


### Features

* 更新复杂列表行线挂载 ([0610c59](https://github.com/hunzhiwange/ruejs/commit/0610c59b717831d1690c1afafb7827fefd0e163b))
* 更新复杂列表行线挂载 ([806ac41](https://github.com/hunzhiwange/ruejs/commit/806ac417913474b4c062047dc78e2d715a2dbb86))

## [0.8.12](https://github.com/hunzhiwange/ruejs/compare/v0.8.11...v0.8.12) (2026-08-23)

## [0.8.11](https://github.com/hunzhiwange/ruejs/compare/v0.8.10...v0.8.11) (2026-08-22)


### Features

* 优化改进性能 ([d6b78aa](https://github.com/hunzhiwange/ruejs/commit/d6b78aa94d02f5466cfbc4cd517eadbecaffda51))
* 修复错误 ([68701d7](https://github.com/hunzhiwange/ruejs/commit/68701d7c1380de90723ab68e753e1e9d3194b79e))

## [0.8.10](https://github.com/hunzhiwange/ruejs/compare/v0.8.9...v0.8.10) (2026-08-21)


### Features

* 大幅度优化大量数据下的性能 ([9eb3d23](https://github.com/hunzhiwange/ruejs/commit/9eb3d23d2560ccb75b4d500ba3451f0d410abc16))

## [0.8.9](https://github.com/hunzhiwange/ruejs/compare/v0.8.8...v0.8.9) (2026-08-19)


### Bug Fixes

* 修复编译器空白策略逻辑错误 ([4717f0b](https://github.com/hunzhiwange/ruejs/commit/4717f0b1c28404cd74e8fcadae9e00b1a56e570f))

## [0.8.6](https://github.com/doyouhaobaby/rue/compare/v0.8.5...v0.8.6) (2026-08-13)


### Features

* 优化打包体验 ([3b22774](https://github.com/doyouhaobaby/rue/commit/3b227744bdccf84baf99e625838dc06eb6bb70ba))

## [0.8.5](https://github.com/hunzhiwange/ruejs/compare/v0.8.4...v0.8.5) (2026-07-22)

## [0.8.4](https://github.com/hunzhiwange/ruejs/compare/v0.8.3...v0.8.4) (2026-07-21)


### Features

* 优化信号架构 ([a67200d](https://github.com/hunzhiwange/ruejs/commit/a67200dc5d95c7a8be72507a01eaf8eabfe22926))
* 修复响应式错误 ([5d8fdea](https://github.com/hunzhiwange/ruejs/commit/5d8fdeaf52e3b9e2fa4dbf2aa93f694de619dbad))
* 岛屿架构优化 ([b052231](https://github.com/hunzhiwange/ruejs/commit/b052231b881bd4ad0936e9d6b5b57ab6f3afca2e))
* 岛屿架构优化 ([d1f455b](https://github.com/hunzhiwange/ruejs/commit/d1f455b44584cdf665c3c7247f1be0c6eb278f88))
* 岛屿架构优化，静态化，升级 TypeScript 7 ([696a3f6](https://github.com/hunzhiwange/ruejs/commit/696a3f6c38a182f2ee7d9d6f6425719c77dfd9c2))
* 持久 SSR worker、IPC、超时回收、异常补位和关闭逻辑已下沉到框架 ([a15e333](https://github.com/hunzhiwange/ruejs/commit/a15e3336b2e6eb5306c0e19d588361d8d3589d87))
* 新的响应式架构 ([2ef2aff](https://github.com/hunzhiwange/ruejs/commit/2ef2aff0930b03ac018b22e6072b4478d9616379))
* 水合架构优化 ([1889dd7](https://github.com/hunzhiwange/ruejs/commit/1889dd76d37e76236b806af5b233ff35ee4332c6))
* 限制 Vite 并发 transform 时同时创建的 SWC worker 数量由4修改为8 ([be72f86](https://github.com/hunzhiwange/ruejs/commit/be72f86d48e82fb71210e115840e344816eaf6e1))
* 静态打包修复 ([970707e](https://github.com/hunzhiwange/ruejs/commit/970707e9d5365963bc97c0fa3dd79cd875437397))

## [0.8.3](https://github.com/hunzhiwange/ruejs/compare/v0.8.2...v0.8.3) (2026-07-08)

## [0.8.2](https://github.com/hunzhiwange/ruejs/compare/v0.8.1...v0.8.2) (2026-07-08)


### Features

* move markdown-it to satteri ([386927a](https://github.com/hunzhiwange/ruejs/commit/386927a559a91d8c0a96cb9c85e2fa7cd2ca833e))
* new version ([1e77562](https://github.com/hunzhiwange/ruejs/commit/1e775622b3ee48d5e0f29e3a9b15ea672ae55e3a))

## [0.8.1](https://github.com/hunzhiwange/ruejs/compare/v0.8.0...v0.8.1) (2026-07-01)

# [0.8.0](https://github.com/hunzhiwange/ruejs/compare/v0.7.2...v0.8.0) (2026-06-27)


### Features

* 类似 Astro岛屿架构基础支持 ([4889a3f](https://github.com/hunzhiwange/ruejs/commit/4889a3f613d3b00a7f9f36099b32f85c8b6cec7c))

## [0.7.2](https://github.com/hunzhiwange/ruejs/compare/v0.7.1...v0.7.2) (2026-06-21)

## [0.7.1](https://github.com/hunzhiwange/ruejs/compare/v0.7.0...v0.7.1) (2026-06-21)

# [0.7.0](https://github.com/hunzhiwange/ruejs/compare/v0.6.0...v0.7.0) (2026-06-21)


### Features

* 更新版本,系统整体清理遗留需求 ([51bcde4](https://github.com/hunzhiwange/ruejs/commit/51bcde4a9204e30e9080123e002e589983ce8aad))

# [0.6.0](https://github.com/hunzhiwange/ruejs/compare/v0.5.9...v0.6.0) (2026-06-19)

## [0.5.9](https://github.com/hunzhiwange/ruejs/compare/v0.5.8...v0.5.9) (2026-06-19)

## [0.5.8](https://github.com/hunzhiwange/ruejs/compare/v0.5.7...v0.5.8) (2026-06-19)


### Features

* 删除兼容层 ([17a832c](https://github.com/hunzhiwange/ruejs/commit/17a832c03c791690b1fb29bf93cfd16bd32ba853))

## [0.5.7](https://github.com/hunzhiwange/ruejs/compare/v0.5.6...v0.5.7) (2026-06-18)


### Bug Fixes

* new version ([f541565](https://github.com/hunzhiwange/ruejs/commit/f5415656a24625b7a9f0221bb9a22e858974b688))

## [0.5.6](https://github.com/hunzhiwange/ruejs/compare/v0.5.5...v0.5.6) (2026-06-14)


### Bug Fixes

* fix for ci ([d33b69c](https://github.com/hunzhiwange/ruejs/commit/d33b69c9ca077d6a31a93c076798b3d5a22c64e9))

## [0.5.5](https://github.com/hunzhiwange/ruejs/compare/v0.5.4...v0.5.5) (2026-06-14)


### Features

* new version ([34da65f](https://github.com/hunzhiwange/ruejs/commit/34da65f37e025369859ddbd033d413eb00489df4))

## [0.5.4](https://github.com/hunzhiwange/ruejs/compare/v0.5.3...v0.5.4) (2026-06-07)


### Bug Fixes

* fix for ci ([a2a939d](https://github.com/hunzhiwange/ruejs/commit/a2a939d8332ccfc574a5420b42cc569717874553))

## [0.5.3](https://github.com/hunzhiwange/ruejs/compare/v0.5.2...v0.5.3) (2026-06-07)


### Bug Fixes

* fix ci ([b533a65](https://github.com/hunzhiwange/ruejs/commit/b533a65ba7d41681500475c91695efe80e3412c1))

## [0.5.2](https://github.com/hunzhiwange/ruejs/compare/v0.5.1...v0.5.2) (2026-06-07)


### Bug Fixes

* fix ci ([ee11b27](https://github.com/hunzhiwange/ruejs/commit/ee11b2794fc1fda9b24a7a89cc0756891f60b1e6))

## [0.5.1](https://github.com/hunzhiwange/ruejs/compare/v0.5.0...v0.5.1) (2026-06-07)


### Bug Fixes

* fix ci ([83754a5](https://github.com/hunzhiwange/ruejs/commit/83754a5b90fb1e251b5705a35953b60c9dd9cc88))

# [0.5.0](https://github.com/hunzhiwange/ruejs/compare/v0.3.10...v0.5.0) (2026-06-07)


### Features

* new version ([43dec71](https://github.com/hunzhiwange/ruejs/commit/43dec71195e141384b7c9604d14c19c2a3f5d25c))

## [0.3.10](https://github.com/hunzhiwange/ruejs/compare/v0.3.9...v0.3.10) (2026-05-24)

## [0.3.9](https://github.com/hunzhiwange/ruejs/compare/v0.3.8...v0.3.9) (2026-05-24)

## [0.3.8](https://github.com/hunzhiwange/ruejs/compare/v0.3.7...v0.3.8) (2026-05-24)

## [0.3.7](https://github.com/hunzhiwange/ruejs/compare/v0.3.6...v0.3.7) (2026-05-24)

## [0.3.6](https://github.com/hunzhiwange/ruejs/compare/v0.3.4...v0.3.6) (2026-05-24)

## [0.3.5](https://github.com/hunzhiwange/ruejs/compare/v0.3.4...v0.3.5) (2026-05-24)

## [0.3.4](https://github.com/hunzhiwange/ruejs/compare/v0.3.3...v0.3.4) (2026-05-24)

## [0.3.3](https://github.com/hunzhiwange/ruejs/compare/v0.3.2...v0.3.3) (2026-05-24)

## [0.3.2](https://github.com/hunzhiwange/ruejs/compare/v0.3.1...v0.3.2) (2026-05-24)

## [0.3.1](https://github.com/hunzhiwange/ruejs/compare/v0.3.0...v0.3.1) (2026-05-24)


### Bug Fixes

* fix wasm 兼容性 ([0eb635e](https://github.com/hunzhiwange/ruejs/commit/0eb635e2421c1d8155fec8bf30cc3e76374b2a2c))

# [0.3.0](https://github.com/hunzhiwange/ruejs/compare/v0.2.1...v0.3.0) (2026-05-23)


### Features

* release 0.3.0 ([f29a76f](https://github.com/hunzhiwange/ruejs/commit/f29a76fec08d4bcb1092e015151c98e01c3ddbf0))

## [0.2.1](https://github.com/hunzhiwange/ruejs/compare/v0.2.0...v0.2.1) (2026-05-23)


### Features

* fix ci ([8328ed6](https://github.com/hunzhiwange/ruejs/commit/8328ed605fc9515b87995846d01a3897b6c22dce))

# [0.2.0](https://github.com/hunzhiwange/ruejs/compare/v0.0.33...v0.2.0) (2026-05-23)


### Bug Fixes

* fix release ([f9fd6a9](https://github.com/hunzhiwange/ruejs/commit/f9fd6a9a97d35f1d9a2f82e5ca3bd874f6388bf3))
* fix release ([ff465ae](https://github.com/hunzhiwange/ruejs/commit/ff465ae92e88e847e835046cf91fb373f9845186))
* fix rue design ([f994ef7](https://github.com/hunzhiwange/ruejs/commit/f994ef76a102c03e81d276b9f782a8931469be65))
* 修复测试超时错误 ([f065c67](https://github.com/hunzhiwange/ruejs/commit/f065c67fea44fe79228d9c6e5d7be95ccfa658bc))


### Features

* new design ([f883714](https://github.com/hunzhiwange/ruejs/commit/f88371420c339e4c80b2db7827067d32b107e502))
* new version ([d5e8f72](https://github.com/hunzhiwange/ruejs/commit/d5e8f72c9b53977782e411b19ffa5f866b9dd4f8))
* new version ([6fe4d85](https://github.com/hunzhiwange/ruejs/commit/6fe4d851b1bfd557ba8b670a3a6e77cc4fd73ed3))

# CHANGELOG
