# Changelog

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [3.1.0] - 2026-12-08

### Added

- Approval cards carry inline decisions: permission, capability and destructive-operation cards show
  **Confirm / Deny / View details**. Confirm and Deny call `approval-answer` / `capability-answer` / `ops-answer`
  directly (Confirm runs the original command); `answerOnce` keeps one card to a single answer, so double clicks
  cannot submit twice.
- The approval sheet opens with an execution summary — workflow, ticket, operation type, tool, file, command and
  time — before the change details.
- Side-by-side source diff (`DiffView` + `diffSideBySide()`): before/after columns with independent line numbers,
  red deletions and green additions, built on the existing line-level `diffRows()` LCS. File overwrites/edits always
  get it; shell commands that can be statically analysed show the target file's diff; otherwise the command stays
  editable.
- New UI strings `ops.confirm` / `ops.viewDetail` / `ops.execDetail` / `ops.changeDetail` (zh + en).
- Readable chat rendering: the first paragraph is emphasized (`sa-lead`), a leading 结论/总结/一句话/摘要/TL;DR
  paragraph becomes a highlighted summary block (`sa-summary`), soft line breaks merge without a stray space
  between CJK characters, user messages render Markdown, the final answer gets a card with hover copy/branch
  actions, and thinking-only fragments fold into the tool group (`sa-tool-think`).

### Changed

- Build markers bumped to `r36-2026-12-08` (host `BUILD` and client `CLIENT_BUILD`); the panel title shows them.
- The card entry "审批详情" is now "查看详情": the card answers in place and the sheet is read-only detail.

## [3.0.1] - 2026-12-07

### Added

- Workflow chips show a running indicator (`.sa-wf-spin` + `WorkflowSpinner`): a 13 px arc rotating in 1.5 s while a
  workflow session or a workflow ticket is busy; static under `prefers-reduced-motion`.
- `test/history-annotation.mjs`: the annotation RPC must return the annotation table, the table must be readable back
  after it is written, and clearing an annotation must remove its key.

### Fixed

- Annotations in the destructive-operation record ("破坏性记录") now appear as soon as they are written.
  `approval-history-annotate` used to reply `{ ok: true }` only, so the client replaced its local table with
  `value.annotations` (`undefined`); the host now returns the latest `annotations`, and the client falls back to one
  `approval-history` read for older hosts.
- The destructive-operation record no longer jumps to the newest entry after every annotation: auto-scroll is gated by
  `pendingScrollRef`, so it only happens when the tree opens or the view switches.
- The annotation editor can be cancelled again: Enter / Escape inside the input stop propagation (the tree container
  checks `!event.defaultPrevented`), a `×` button was added, and a click anywhere outside the editor (tree, node,
  title, overlay) closes it.
- Build markers bumped to `r35-2026-12-07` (host `BUILD` and client `CLIENT_BUILD`); the panel title shows them.

## [3.0.0] - 2026-12-07

### Breaking

- Renamed the whole plugin from super-agent to poor-agent: package `dsh-poor-agent`, patch ids
  `poor-agent-host` / `poor-agent-worker-preset` / `poor-agent-router-preset`, presets `poor-agent-worker` /
  `poor-agent-router`, state directory `.dsh/poor-agent`, RPC `/api/dsh-poor-agent/state`, HTTP
  `/poor-agent/api/state`, localStorage prefix `dsh.poor-agent.*` (drafts and the canvas reset once).
- Approval protocol extended: `ops-answer` accepts `overrideCommand`; new `ticket-close`; `capability-answer`
  decisions are written to the approval history.

### Added

- Destructive-command guard now hooks `tools/pre-execute`, covering `pwsh` / `bash` / `powershell` regardless of the
  `exec.args` shape (`ARG_KEYS` + `argsText/execArgs` fallback); every decision is written to `guard.log`.
- Waived mode switch ("审批：开启 / 已放权"): destructive commands run without a card but every waived action is recorded.
- Ticket close: `ticket-close` RPC, ⏹ action with confirmation, optional Worker interrupt, `ticket_closed` /
  `worker_stopped` phases.
- Capability decisions always wake the Worker (three-tier path) and are recorded in `approval-history.json`
  (`kind=capability`) so the destructive-operation record can show them.
- Approval cards keep a single "审批详情" entry; the dock holds the editable command and the allow / allow-once / reject
  decisions.
- Source diff in the approval dock: overwrite/edit show a before/after diff with `+N/-M`; statically analysable shell
  commands (`Set-Content`, `Out-File`, `Add-Content -Value`) show a diff too, otherwise the target file content.
- Ticket counters are self-consistent: running / waiting / archived / rest always sum to the "全部（N）" total, and
  deleting a ticket decreases them.
- Composer: per-session drafts, image paste with thumbnail and double-click preview, copy button per message.

### Changed

- "审批历史" renamed to "破坏性记录"; the "全部" button embeds the red/green counters and the build marker moved into
  its tooltip.
- Worker preset registers `tool-fs.applyPatch` by default (still guarded).

### Fixed

- Destructive shell commands were not detected at all (`exec.args` empty -> every call logged `shell-nonmatch`).
- The waived-mode switch had no effect (stored under the real session id, compared against the literal `router`).
- Granting a capability request did not resume the Worker.
- Running tickets could neither be closed nor deleted.
- Duplicate pending ops for the same target; missing ticket attribution on history entries.
- Capability decisions were only written to `phases.jsonl` (audit gap).

### Known gaps

- Session-tree entry point is missing in the Desktop panel.
- Worker-lost banner, delivery cards outside the delivery panel, and `ticketId=null` on shell pending ops.

## [2.3.0] - 2026-12-04

与内部版本 2.3.0 对齐。内部 2.1.7 从未单独开源发布，其修复已并入 [2.2.0]，本条目直接从 2.2.0 跳到 2.3.0。

### Added

- **主控会话分支**：主控每一轮结束都可以「在新会话中分支」——基于该轮快照 `sessions.fork` 新建会话，Host 记一条 `branch-add` 关系（父会话 / 分支会话 / 工作流 / 第几轮 / 标题），`state` 载荷返回 `branches`，工作台据此把分支画进会话树。
- **会话树**：新增 RPC `tree-turns`（按会话取每轮 `seq` / 角色 / 摘要，最多 200 轮、每轮截断 4000 字）与 `tree-annotate`（写入 / 清空轮次注释）。前台用 SVG 画圆点与连线：竖线是同会话的轮次，斜线是分支；点节点跳转并滚动到该轮，右键加注释，悬停显示该轮全文。
- **状态色统一**：工单状态点、工作流计数、审批卡片共用一套调色板（进行中蓝 `#3b82f6`、完成绿 `#15803d`、归档灰 `#6b7280`、失败红 `#dc2626`、待批琥珀 `#d97706`），失败优先于归档显示。
- **`test/approved-write.mjs` / `test/settlement-gate.mjs`**：两套新测试，覆盖「批准写工作区外文件走直写」与「结算闸门只拦本 Worker 的原生完成通知」。

### Changed

- **唤醒改领取制**：唤醒卡片先落盘再标记，由某个插件实例 `effects.claim` 领取后才注入，多个面板不会再重复注入；`wakeMergeMs`（400ms）合并窗口 + 200ms 容差真正生效。
- **长文本与时间戳**：会话树节点标题支持悬停看全文，时间统一显示为 `YYYY-MM-DD HH:MM`。
- **图标与说明**：侧栏与树头改用内联 `PA_ICON`，不再依赖 `icon.svg` 的加载时序；会话树注释编辑框改为浮层，不再挤压节点。

### Fixed

- **`ctx.fs.resolve` 返回值被当字符串拼路径**：该 API 返回 `{ targetKey, displayPath }`，2.1.6 直接拿它拼字符串，导致报错 `The "path" argument must be of type string` / `无法解析目标文件路径：[object Object]`；2.3.0 优先取 `targetKey`。
- **批准后写工作区外文件仍被拒**：点了「允许一次」，写入仍被 DSH 沙箱挡下（`file access denied under workspace-write mode`）。2.3.0 起由插件进程直写，标记 `fallback: approved-direct-write`。

### Tests

- 离线测试 13 套 87 条断言全部通过（新增 2 套，`test/regression.mjs` 扩到 12 条）。


## [2.2.0] - 2026-12-03

与内部版本 2.2.0 对齐。这一版是体检修复版：对 2.1.6 做了一次完整审阅（`docs/AUDIT-v2.1.6.md`），修掉全部 P1 与关键 P2——状态机闭环、护栏收口、唤醒正确性、存储自愈、RPC 契约、前端 UI bug。无公开 API 删除、无数据格式破坏。

### Added

- **`edit` 覆盖审批**：编辑一个已存在的文件现在与 `write` 同级——登记 `kind: edit` 待批准并抛 `DESTRUCTIVE_APPROVAL_REQUIRED`，批准一次才放行一次（2.1.6 里 `edit` 完全绕过护栏）。
- **唤醒合并窗口**：唤醒卡片先落盘再标记（崩溃/重启不丢卡），同窗口的卡片合并成一张 prompt 注入；`wakeMergeMs`（默认 400ms）真正生效。
- **Host RPC `ticket-reuse`**：前台「复用」按钮不再假成功；未知 RPC 方法返回 `bad-request`（2.1.6 是静默返回全量 state）。
- **存储自愈**：SQLite `kv.state` 损坏时自动从 `tickets.json` 恢复并留档（`state.corrupt.<ts>` + journal `corrupt-state`）；effects / pending-ops / destructive-allow 损坏时隔离留档而不是下次静默覆盖。
- **`test/regression.mjs`**：11 条回归断言，覆盖 edit 护栏、一次性放行命令绑定与过期、`ticket_send` 重置唤醒、越权/迟到汇报拒绝、reuse 归属、未知 RPC、`kv.state` 自愈。

### Changed

- **Worker 改 `delivery:'caller'`**：原生 `[Background subagent … finished]` 不再投给 Router，`[worker_report]` 成为唯一完成通知（2.1.6 每次完成可能唤醒 Router 两轮）。
- **状态机闭环**：`ticket_report` 校验工单归属与终态（迟到的汇报不再复活已关闭/归档工单）；`send/retry/close/capability-answer/worker-release` 统一状态守卫；`send/retry` 清 `archivedAt` 并重置唤醒闩锁；`ticket_close` 幂等且清理悬挂能力申请；spawn 失败自动归档不再占配额；reuse 的 `subagent/end` 归到最新工单。
- **护栏收口**：破坏性 shell 正则补上 `Set-Content`/`Out-File`/重定向/`node -e` 等写语义；一次性放行现在绑定命令内容并校验 TTL（过期不再生效）；`ops-answer` 先校验工单存在再落放行记录。
- **RPC 版 `ticket-retry`** 与工具版对齐：注册可写根、失败也落盘归档、不再有无效的 progress 唤醒调用。
- 前端：工单「最近汇报」摘要正常渲染、发送失败恢复草稿、轮询不再冲掉错误提示、切换工作流不再残留旧聊天、补齐 5 个状态键、`bindRouter` 透传标题、Markdown 围栏精确闭合。

### Fixed

- 状态机：归档工单被 send/retry/capability-answer 复活成僵尸并占用并发名额；任意 Worker 可修改别人的工单；reuse 后被关闭的是源工单。
- 唤醒：同一工单 `waiting → 回答 → 再次 waiting` 因闩锁永久不再唤醒；能力申请不唤醒 Router；进程在投递窗口内退出导致唤醒丢失。
- 存储：`kv.state` 损坏后所有工具/RPC 永久报 `Unexpected end of JSON input`；effects 并发写入互相覆盖。
- 前端：「复用」按钮假成功；汇报摘要永远空白；`ticket-reuse` / 未知 RPC 静默成功。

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

[Unreleased]: https://github.com/RedPig-yj/dsh-poor-agent/compare/v3.1.0...HEAD
[3.1.0]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v3.1.0
[3.0.1]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v3.0.1
[3.0.0]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v3.0.0
[2.3.0]: https://github.com/RedPig-yj/dsh-poor-agent/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/RedPig-yj/dsh-poor-agent/compare/v2.1.6...v2.2.0
[2.1.6]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.6
[2.1.5]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.5
[2.1.4]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.4
[2.1.3]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.3
[2.1.2]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.2
[2.1.1]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.1
[2.1.0]: https://github.com/RedPig-yj/dsh-poor-agent/releases/tag/v2.1.0
