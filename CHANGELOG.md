# Changelog

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [2.1.1] - 2026-12-03

与内部版本 2.1.1 对齐。这一版补上「Worker 可以复用、可以常驻、可以调推理强度」，并修掉一次唤醒通道的回归。

### Added

- **`ticket_reuse` 工具**：把新任务派给已存在的 Worker 会话（沿用它的上下文，不新建 Worker）。
  源工单必须有 `workerSessionId` 且当前不在运行中；新工单记录 `reusedFrom`，照常写 mandate 与 brief。
- **一次性 / 常驻工单**：`ticket_create` 新增 `mode` 参数（`ephemeral` 默认 / `persistent`）。
  常驻工单关闭后仍留在活跃列表，可从前台「释放」手动归档；新增 `maxPersistentWorkers` 配置
  （默认 3，可配 0–8），常驻数量超限时 `ticket_create` 报错。
- **Worker 推理强度**：新增 `set-worker-options` RPC 与前台「Worker 推理强度」下拉
  （默认 / low / medium / high / max），通过 subagent `agentOptions.reasoningEffort` 传给新建 Worker；
  也可用 bundle 配置 `workerAgentOptions`（`provider` / `model` / `reasoningEffort`）给默认值。
- **`worker-release` RPC**：从前台释放一张 Worker —— 归档常驻工单，仍在运行时尽力中断。
- **前台新增**：工单区「进行中 / 已归档」筛选、工单 mode 徽标（临时 / 常驻）、工单展开体的
  「派新任务」内联表单（标题 + 说明，走 `ticket_reuse`）、常驻工单的「释放」按钮。
- **思考过程开关**：面板头部「思考中…」按钮显示/隐藏 Poor Agent 的 reasoning 折叠块
  （默认关闭，偏好存 localStorage `dsh.super-agent.thinking`）。
- **唤醒注入加固**：`sessionController.prompt` 加 30 秒 `AbortController` 超时；调用抛错或拒绝时
  同一次尝试内降级到 `agents.followup`，不再直接判死。

### Fixed

- 英文 locale 里 `chat.thinking` 误写成中文「思考中…」，改回 `Reasoning…`。
- `subagent` 唤醒在 `sessionController.prompt` 同步抛错（rc.5 `throwIfAborted` 行为）时没有兜底，
  现在会降级 followup 并记录原因。

### Changed

- `ticket_close` 关闭一次性工单后自动归档（`archivedAt`），常驻工单保留在活跃列表等人工释放。
- 状态接口 `buildPayload` 增加 `workerOptions` 与 `maxPersistentWorkers`；工单视图增加
  `mode` / `archivedAt` / `reusedFrom` 三个字段。
- 文档与测试同步：Router 工具数 9 → 10（新增 `ticket_reuse`）；`test/smoke.mjs` 覆盖复用路径，
  `test/wake.mjs` 覆盖 prompt 抛错降级。

## [2.1.0] - 2026-12-02

首个公开版本，版本号与内部版本对齐（2.1.0）。Poor Agent 以 DSH 插件形式发布：Router 主控把工作拆成工单，交给独立的
Worker 会话并行执行，结果自动回流。

### Added

- **Router / Worker 双预设**：安装后预设选择器出现「Poor Agent 主控（Router）」；每张工单自动启动一个
  `super-agent-worker` 预设的独立会话（`maxDepth: 1`，Worker 不再向下委派）。
- **工单工具集**：`ticket_create`、`ticket_send`、`ticket_list`、`ticket_get`、`ticket_close`、
  `ticket_retry`；Worker 侧 `ticket_report`（`progress` / `waiting` / `blocked` / `ready` / `failed` / `dropped`）。
- **事件驱动唤醒**：Worker 汇报或会话结束时向 Router 注入 `[worker_report]` 卡片；按 `wakeMergeMs`
  （代码默认 3000ms，随包 Router 预设为 5000ms）合并、按终态去重，`progress` 不唤醒；注入优先走 `sessionController.prompt`，
  headless 下降级为 `agents.followup`。
- **持久化副作用队列**：唤醒先落盘到 `effects.json` 再发送，失败按 2s/6s/18s/60s/180s 退避，
  5 次后标记 `dead` 并保留现场；进程重启后补发遗留的 pending 唤醒。
- **工单状态机与工位**：`status` + 机器可读的 `stageGroup`（`queued` / `working` / `waiting` / `review` / `ended`）；
  等人工、阻塞、待验收的工单立即释放并发名额；`ticket_retry` 用原 brief 重开 Worker，每张工单最多 2 次尝试。
- **SQLite 存储**：`state.db`（Node 内置 `node:sqlite`，WAL，单写事务）作为唯一真相源；
  `tickets.json` 作为只读导出，外部修改会按 mtime 重新导入；`journal` 表记录 save / import / corrupt。
  SQLite 不可用时自动回退 JSON 存储。
- **工单授权（Mandate）**：每张工单记录 `basis`、`strength`、创建时的权限版本与撤销时间；
  只有人能在前台撤销；Router 权限变更后工单进入「待复核」，确认后才能继续派发。
- **前台工作台**：固定 Router 会话的聊天窗（流式输出、停止本轮、工具灰行、对话记录跳转）、
  实时工单树、状态计数、按工单打开 Worker 会话、工单删除、工作流切换与重命名。
- **对话可读性（Markdown 渲染）**：前台助手消息按 Markdown 渲染——标题、列表、表格、引用、
  代码块（带底色与语言标签）、行内代码、加粗与链接；流式输出带闪烁光标；连续工具调用折叠为
  「⚙ 工具调用 N」一行。新增 `test/markdown.mjs` 覆盖解析与行内标记。
- **权限审批桥**：Router / Worker 的权限申请直接弹到前台，可「允许一次」或「拒绝」，
  结果作为 `approval` 阶段汇报写入工单；每张工单可单独切换 `read-only` / `workspace-write` / `danger-full-access`。
- **文件双向传输**：入站上传（单文件 ≤ 512MB，Router 拿到只读路径写进 brief）；
  出站 `deliver_file`，前台按类型预览、播放、下载，`deliveries` 最多保留 200 条。
- **工作流与共享记忆**：工单按 `routerSessionId` 归属工作流；`memory_read` / `memory_save` 维护
  `MEMORY.md`（四固定分节、单行 ≤ 200 字、上限 40 条 / 16KB、拒收疑似凭据），前台可逐条删除。
- **工作树草稿画布**：前台右侧自由画布（图形、连线、文字、缩放），仅本地 localStorage，不参与执行逻辑。
- **离线测试**：`test/` 下 10 个 harness（`validate` / `smoke` / `host` / `client` / `wake` / `state` /
  `effects` / `store` / `mandate` / `markdown`），不需要 DSH 运行时。
- **文档**：中英 README、`docs/ARCHITECTURE.md`（架构与原理）、`docs/PLAN-v2.md`（冻结方案）。

[Unreleased]: https://github.com/RedPig-yj/dsh-poor-agent/compare/v2.1.1...HEAD
[2.1.1]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.1
[2.1.0]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.0
