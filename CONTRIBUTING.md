# 贡献指南

感谢你愿意花时间改进 Poor Agent。这个项目很小，规则也很简单：**先让测试全绿，再谈改动**；
改动涉及行为时，文档和 CHANGELOG 一起改。

- [开发环境](#开发环境)
- [本地调试](#本地调试)
- [代码结构](#代码结构)
- [测试](#测试)
- [提 PR 流程](#提-pr-流程)
- [提交信息风格](#提交信息风格)
- [代码约定](#代码约定)
- [发布产物与包名](#发布产物与包名)

---

## 开发环境

| 依赖 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | ≥ 22.5 | `node:sqlite` 从 22.5 起可用；更低版本插件会回退到 JSON 存储，但测试覆盖的是 SQLite 路径 |
| pnpm | 10.x / 11.x | 只在把插件装进 DSH profile 时需要；插件本身零运行时依赖 |
| DSH | 桌面端 / Web 端 | 需要能加载 bundle（`dsh.bundle.patch` + `dsh.client`）并重启 |

不需要数据库、不需要构建步骤、不需要额外的全局工具。仓库里的 `index.js` / `client.js` 就是发布产物。

### 把本地仓库装进 DSH

两种方式，任选一种：

1. **插件管理器（推荐）**：DSH → 设置 → 插件 → 安装本地 bundle，指向本仓库根目录。
2. **profile 链接**：在 DSH profile 的 `package.json` 里加一条 `"dsh-poor-agent": "link:<仓库路径>"`，
   并把包名加进 `dsh.profile.bundles`，然后在 profile 目录执行 `pnpm install`。

装完必须**重启 DSH**：Host 半的工具、状态接口和两个预设只在启动时读取，热重载不会生效。

## 本地调试

改完 `index.js` / `client.js` / `cordis.patch.yml` 后：

1. 在插件管理器里把插件关掉再打开；
2. 重启 DSH；
3. 刷新页面。

排查安装问题时看两个落盘文件（都在 `storeDir`，默认 `~/.dsh/super-agent`）：

- `host-rpc.json`：`ok: true` 表示前台状态接口注册成功；
- `client-log.jsonl`：应能看到 `apply → main-registered → sidebar-registered`。

如果 Router 收到需求后自己动手、没有派单，通常是预设没选对，而不是代码问题。

## 代码结构

```
.
├─ index.js            Host 半：工具注册、Connection RPC、审批桥、存储、唤醒、Mandate
├─ client.js           Web 半：前台工作台（对话 + 工单树 + 交付 + 画布 + 记忆）
├─ cordis.patch.yml    bundle 补丁：host 行 + Router 预设 + Worker 预设
├─ package.json        bundle 清单（dsh.bundle.patch / dsh.client / files 白名单）
├─ locale/             zh / en 显示元数据
├─ icon.svg
├─ docs/               ARCHITECTURE.md（架构与原理）、PLAN-v2.md（冻结方案）
└─ test/               离线测试，不需要 DSH 运行时
```

`index.js` 按 `config.role` 分三种形态加载，同一份代码被 bundle 插入三次：

| 角色 | 注册内容 |
| --- | --- |
| `router` | 12 个工具（10 个工单/交付/记忆工具 + `write` / `edit`）、审批桥、破坏性操作护栏、`subagent/end` 归档、唤醒队列 drain |
| `worker` | `ticket_report`、`capability_request`（`write` / `edit` 与护栏同样注册） |
| `host` | `/api/dsh-poor-agent/state` 状态接口、审批桥、RPC |

改 Host 侧逻辑时，注意所有读写都经过进程内的 `enqueue()` 串行队列，避免两个工具同时改 `state.db`。

## 测试

全部离线，不需要 DSH 运行时。先 `npm install`（只装 `js-yaml` 一个开发依赖），然后：

```bash
npm test                 # 依次跑下面 10 个文件，全绿即通过
node test/validate.cjs   # 校验 package / locale / patch / 预设结构
node test/smoke.mjs      # 工具注册、建单、汇报、关闭、并发上限
node test/host.mjs       # Host：状态接口注册与返回结构、审批桥、删除工单
node test/client.mjs     # Client：侧栏/主面板登记、locale、清理
node test/wake.mjs       # 事件驱动：注入卡片、去重、progress 不唤醒、followup 降级
node test/state.mjs      # 状态机：waiting 释放工位、retry 上限、close 归档
node test/effects.mjs    # effects 队列：落盘、退避重试、dead 保留
node test/store.mjs      # SQLite 存储：导入导出、journal、外部修改重导入
node test/mandate.mjs    # 授权：创建、续派拦截、撤销、复核
node test/markdown.mjs   # 对话可读性：标题/列表/代码块/表格/引用/行内标记渲染
```

改 Host 逻辑请补对应的 harness 测试（`test/host.mjs` 里的 fake ctx 模式可以直接复用）。
界面改动至少要过一遍 `test/client.mjs`，并在真实 DSH 里点一次。

`validate.cjs` 依赖 `js-yaml`，已列为 `devDependencies`，所以先跑 `npm install`；其余测试只用 Node 内置模块。

## 提 PR 流程

1. Fork 仓库，从 `main` 切分支：`feat/<slug>`、`fix/<slug>`、`docs/<slug>`。
2. 一个 PR 只做一件事；重构与功能分开，方便 review 与回退。
3. 本地跑完上表所有测试，并在 PR 描述里贴结果（哪几个文件、是否全绿）。
4. 行为变化要同步改 `README.md`、`README.zh-CN.md` 和 `CHANGELOG.md`（放在 `Unreleased` 下）。
5. 新增配置项必须写进中英 README 的配置表；新增工具必须写进工具表。
6. 不要提交运行时数据、日志、`*.bak-*`、`*.keep-sanitized`、`.dsh-market/`、`output/`（`.gitignore` 已覆盖）。
7. PR 模板里的检查项逐条勾选；涉及界面改动的，附一张截图或一段录屏。

维护者合并前会确认：测试通过、文档同步、没有引入新依赖、没有把本机路径写进代码或文档。

## 提交信息风格

Conventional Commits，中文描述即可，scope 用模块名：

```
feat(worker): waiting 后支持冷恢复同一 Worker
fix(wake): 合并窗口内同工单重复注入卡片
fix(store): tickets.json 被外部修改后按 mtime 重新导入
test(host): 覆盖运行中工单拒删
docs(readme): 补充离线能力与限制
chore(deps): 移除未使用的依赖
```

- 类型：`feat` / `fix` / `docs` / `test` / `refactor` / `perf` / `chore`。
- 标题一句话说清「改了什么」，不要写「update」「fix bug」。
- 破坏兼容的改动在正文加 `BREAKING CHANGE:` 段，并说明迁移方式。

## 代码约定

- ESM、`node:` 前缀导入、不加构建步骤；保持"源码即产物"。
- 尽量不新增运行时依赖；需要外部能力时优先用 Node 内置模块（参考 `node:sqlite` 的降级写法）。
- 所有落盘写入走临时文件 + `rename` 的原子写，别直接覆盖。
- 面向用户的错误信息写清楚「为什么失败 + 下一步怎么做」，不要只抛栈。
- 源码注释以中文为主，标识符、日志键、配置键用英文。
- 不把本机绝对路径、个人账号、内部 profile 名写进代码、测试或文档；示例统一用 `~/` 或占位符。

## 发布产物与包名

**用 `package.json` 的 `files` 白名单，不用 `.npmignore`。** 理由：白名单是 fail-closed——新增的测试、
实验数据、日志文件默认不会进包；而 `.npmignore` 是黑名单，忘记加一行就可能把 `state.db` 或本机路径发上 npm。
两者同时存在时 npm 只认 `files`，所以仓库里刻意不保留 `.npmignore`。

当前白名单：`index.js`、`client.js`、`cordis.patch.yml`、`locale`、`icon.svg`、`README.md`、`README.zh-CN.md`、`docs/ARCHITECTURE.md`。
新增运行时文件（例如拆出的模块）必须同步加进 `files`，否则用户装到的包会缺文件。

发布前必读：[RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md)。

> 包名：`cordis.patch.yml` 的插件 id、`package.json` 的 `name`、`index.js` 的 `export const name` 与 client 注册名统一为 `dsh-poor-agent`，改一处就要全改，否则安装后插件解析不到自身。
