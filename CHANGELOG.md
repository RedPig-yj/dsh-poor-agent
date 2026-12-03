# Changelog

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [2.1.6] - 2026-12-03

与内部版本 2.1.6 对齐。这一版补上 v1 就缺的「A 类破坏性操作没有护栏」：删除、移动、覆盖已有文件默认被硬拦，前台批准一次才放行一次。

### Added

- **破坏性操作硬护栏**：`pwsh` / `bash` 命令命中删除、移动、清空类模式（`Remove-Item`、`Clear-Content`、
  `Move-Item`、`Rename-Item`、`rm`、`rmdir`、`del`、`mv`、`unlink`、`truncate`、`git clean`、`git reset --hard`、
  `reg delete` 等）时，Host 直接拒绝本次调用并登记待批准，返回固定文本 `DESTRUCTIVE_APPROVAL_REQUIRED`，前台任务面板
  出现「破坏性操作待批准」卡片（命令/路径、所属工单、允许一次 / 拒绝）。
- **Host 自带 `write` / `edit` 工具**：新建文件直接写；写一个**已存在**的文件会被拦下并登记待批准（`kind: overwrite`，
  带前后内容快照）；预设里关闭官方 `tool-fs` 的 `applyPatch` / `write` / `edit`，避免从官方工具绕过护栏。
- **`ops-answer` RPC**（`{ opId, decision: 'allow' | 'deny' }`）：一次性放行记录在 `destructive-allow.json`
  （`kind + agentId + path`，10 分钟过期，消费一次即失效）；严格按 Agent 身份匹配，`agentId` 缺失时使用 `''`。
- **`allowDestructiveOps` 配置**：为 `true` 时跳过破坏性操作拦截（默认 `false`，仅供受控环境）。
- 被拒后 Worker / Router 收到 `[ops_granted]`（可重试一次）或 `[ops_denied]`（要求说明原因并 `ticket_report(blocked)`）。

### Changed

- 状态接口新增 `pendingOps`；工单在 `pendingOps` 处理期间进入 `waiting / ops`，批准后回到 `running`。
- 破坏性操作没有自动放行通道：命令/路径必须由人点一次「允许」，且只对当前 Agent 的同一个路径生效。

## [2.1.5] - 2026-12-03

与内部版本 2.1.5 对齐。这一版让「重试」更耐用：重试次数可配，重试后的 Worker 不再撞名；前台会话打不开时也能就地重试。

### Added

- **`maxAttempts` 配置**（默认 3，可配 1–9）：单张工单 `ticket_retry` 的上限从写死的 2 次改为可配。
- **前台「重试 / 新建工作流」**：前台固定的 Router 会话打开失败时，聊天区显示错误条并提供「重试」（最多自动重试 2 次，
  退避 1.2s / 2.4s）与「新建工作流」按钮，不用刷新整个页面。

### Fixed

- 重试后的 Worker 名字带 `-r<attempt>` 后缀（`worker-t-xxx-r1`），不再与上一轮同名会话冲突、覆盖或串号。
- 重试上限文案按 `maxAttempts` 计算（「已重试过 N 次（上限 M）」）。

### Changed

- 前台 locale 新增 `chat.retry` / `chat.recreate`。

## [2.1.4] - 2026-12-03

与内部版本 2.1.4 对齐。唤醒不再固定攒批，单张卡片可以很快回流；阶段耗时也落盘可查。

### Added

- **`wakeFastMs` 配置**（默认 800ms，可配 0–60000，且不超过 `wakeMergeMs`）：单张唤醒卡片最多等 800ms 就注入；
  同一会话已有卡片待发时，第二张立即合并发出。设置 `wakeFastMs: 0` 恢复旧的「攒满 `wakeMergeMs` 再发」行为。
- **阶段埋点 `phases.jsonl`**：记录 `dispatched` / `worker_started` / `worker_ready` / `wake_queued` / `wake_delivered`，
  可拆解「派单、Worker 执行、等待唤醒」各占多少时间。

### Changed

- Router persona 增加「1.1 快速派单」：小任务直接 `ticket_create` 交给 Worker，不再先自己跑一遍；`sleep` 与长等待类调用保持禁用。

## [2.1.3] - 2026-12-03

与内部版本 2.1.3 对齐。Worker 写工作区外目录有了正经通道：派单时给可写根，运行中也能申请。

### Added

- **`ticket_create` 的 `writable_roots` 参数**：把工作区外**已存在**的目录追加为 Worker 的可写根
  （`sandboxPolicy.registerWritableRoot`），目录不存在或不是目录时直接报错、不启动 Worker；
  `ticket_close` 时释放，重试时重新登记。
- **`capability_request` 工具**（Worker 侧唯一可用的权限通道）：运行中发现需要写别的目录或需要完全访问时向主控/前台申请
  （`kind: writable_dir | full_access`），工单进入 `waiting / capability`，Worker 本轮结束等待。
- **`capability-answer` RPC** 与前台「能力申请」卡片：批准 `writable_dir` 立刻登记可写根（文件工具生效），
  批准 `full_access` 把该 Worker 会话提升为 `danger-full-access`（shell 一并放开），随后以 Router 身份把「已授权，请继续」
  发回 Worker，工单回到 `running`；拒绝则工单进 `blocked / capability-denied`。
- Worker brief 内置提权说明：子会话里 `sandbox_permissions` 提权是 fail-closed 的，需要权限请用 `capability_request`。

### Changed

- 状态接口的工单视图新增 `writableRoots` 与 `pendingCapability` 两个字段。

## [2.1.2] - 2026-12-03

与内部版本 2.1.2 对齐。修掉一个判定问题：Worker 的权限申请有时会被当成外部会话，甩给默认审批 UI。

### Fixed

- **审批匹配兜底**：`approval/request` 里 `agent.id` 与工单记录的 `workerSessionId` 对不上时，改用
  `subagents.namesOf(agent).self` 与工单 `workerName` 比对；命中即挂到前台「权限申请」卡片，不再落到默认审批。

### Added

- **审批日志 `approvals-log.jsonl`**：记录每次 `request` / `delegated` / `decided`，排查「为什么没弹卡片」时有据可查。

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

[Unreleased]: https://github.com/RedPig-yj/dsh-poor-agent/compare/v2.1.6...HEAD
[2.1.6]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.6
[2.1.5]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.5
[2.1.4]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.4
[2.1.3]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.3
[2.1.2]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.2
[2.1.1]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.1
[2.1.0]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.0
