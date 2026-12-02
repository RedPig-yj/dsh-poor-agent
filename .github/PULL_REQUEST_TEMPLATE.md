<!--
谢谢你的 PR。合并前维护者会重点看三件事：测试是否真跑过、文档是否同步、有没有把本机环境写进代码。
标题请用 Conventional Commits 风格，例如：fix(wake): 合并窗口内同工单重复注入卡片
-->

## 这个 PR 做了什么

<!-- 一两句话说明动机与结果；不要写「优化了一些细节」这种无法 review 的描述 -->

关联 issue：<!-- 例如 Closes #12，没有就写「无」 -->

## 改动类型

- [ ] 修复缺陷
- [ ] 新功能
- [ ] 重构（不改变行为）
- [ ] 文档
- [ ] 测试
- [ ] 其它：

## 改动范围

<!-- 勾选涉及的模块，方便定位 review 重点 -->

- [ ] `index.js`：Router 工具 / 派单
- [ ] `index.js`：唤醒与 effects 队列
- [ ] `index.js`：存储（state.db / tickets.json / journal）
- [ ] `index.js`：权限、审批桥、Mandate
- [ ] `client.js`：前台工作台
- [ ] `cordis.patch.yml`：预设与配置
- [ ] `locale/`：文案
- [ ] 文档（README / CONTRIBUTING / CHANGELOG / docs）
- [ ] 测试

## 怎么验证的

<!-- 贴真实结果，不要写「应该没问题」 -->

```
$ node test/validate.cjs
$ node test/smoke.mjs
$ node test/state.mjs
# ……
```

- 跑过的测试：<!-- 列出文件与是否全绿 -->
- 手动验证：<!-- 在真实 DSH 里做了什么操作，结果如何；界面改动请附截图 -->

## 检查项

- [ ] 一个 PR 只做一件事，没有混入无关的格式化改动
- [ ] 相关测试已跑通，或新增了覆盖该改动的测试
- [ ] 行为变化已同步 `README.md` 与 `README.zh-CN.md`
- [ ] `CHANGELOG.md` 的 `Unreleased` 下已补条目
- [ ] 新增配置项 / 工具已写进中英 README 的表格
- [ ] 没有新增运行时依赖（如有，已说明理由）
- [ ] 没有提交运行时数据、日志、`*.bak-*`、`*.keep-sanitized`、`output/`
- [ ] 代码与文档里没有本机绝对路径、用户名、token
- [ ] 破坏兼容的改动已在正文标注 `BREAKING CHANGE:` 并写了迁移方式

## 备注

<!-- 已知限制、后续计划、需要维护者决策的点 -->
