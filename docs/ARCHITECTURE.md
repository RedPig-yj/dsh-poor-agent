# Poor Agent 架构与运作原理

> Poor Agent 是 DeepSeek Harness（DSH）的一个 bundle 插件：把「一个主控会话 + 多个独立执行会话」的委派编排做成系统层能力，并提供一个可直接对话、可实时看工单的独立前台界面。
>
> 名字是自嘲：它不追求全自动，也不假装比人聪明；它只是把「谁负责、做到哪、凭什么继续」这三件事变成可见、可控、可恢复的工程问题。

---

## 1. 一句话

**Poor Agent = 固定 Router 会话（主控）+ 每工单一个 Worker 会话（执行）+ 一个把两者连起来的前台界面。**

你在前台说一句话，主控把它拆成工单（Ticket），派给独立的 Worker 会话并行执行；Worker 的进度/结果自动回流，主控汇总后回你；所有工单、授权、交付文件、记忆都在界面里可查。

---

## 2. 为什么做这个（设计取舍）

### 问题

- **上下文被污染**：一个会话里塞进不同工作，模型越跑越糊涂，压缩后关键信息丢失。
- **大任务阻塞主线程**：主 Agent 亲自读文件、跑命令时，没法同时接收新消息，用户只能干等。
- **委派靠自觉**：普通 Agent 里「要不要叫子 Agent」是模型自由决定，经常不叫、叫错、或叫了不管。
- **过程不可见**：子 Agent 跑完只丢回一段最终文本，中间做了什么、卡在哪，人看不见。

### 取舍

| 选择 | 原因 |
| --- | --- |
| 委派提升到系统层，而不是提示词建议 | 不依赖模型自觉；主控「必须派单」才能干活 |
| 一工单一会话一目录 | Worker 上下文天然隔离；失败/重试/审计都按工单粒度 |
| 主控禁止轮询/长等待 | 主控的注意力是最贵的资源；派完就结束回合 |
| 用事件注入唤醒主控，而不是让主控 `wait_agent` | 唤醒成本 = 一条系统卡片；轮询成本 = 每次一个 LLM 回合 |
| 状态外置（SQLite），会话可丢、工单不可丢 | 恢复、审计、跨会话统计都依赖它 |
| 不做主动事件源（GitHub/飞书/定时） | 本插件定位是「人驱动的编排」，不是无人值守 Agent |

---

## 3. 概念模型

| 概念 | 含义 |
| --- | --- |
| **工作流（Workflow）** | 一个 Router 会话 = 一条工作流。不同主题用不同工作流隔离上下文；工单归属 `routerSessionId` |
| **Ticket（工单）** | 一次委派任务的记录：标题、任务书（brief）、状态、阶段、Worker 会话、汇报历史、授权凭证 |
| **Worker** | 一个独立 DSH 会话，继承 Worker 预设，只看到工单 brief，执行完汇报 |
| **Report（汇报）** | Worker 主动写回的一行状态：`progress/waiting/blocked/ready/failed/dropped/done + stage + summary` |
| **Mandate（授权凭证）** | 「凭什么允许这张工单继续」：授权依据、强度（显式/推断）、权限版本、是否被撤销 |
| **Delivery（交付）** | 主控通过 `deliver_file` 投递的文件记录，前台按工作流分组展示、可预览/下载 |
| **Memory（共享记忆）** | `MEMORY.md`：跨工作流共享的稳定事实（约定/架构决策/常用路径/踩坑），只由 Router 写入、人可删 |
| **Playground（草稿画布）** | 前台右侧的自由画布，仅用于人脑辅助记忆，不参与任何执行逻辑 |

---

## 4. 一次任务的生命周期

```
用户在前台输入
   │  session.prompt("在 a 目录创建 x，在 b 目录创建 y，跑测试后汇报")
   ▼
Router 会话（主控）
   │  ticket_create ×N（每张工单：title + 自包含 brief）
   │  → 写 state.db / tickets.json
   │  → ctx.subagents.startActivation(provider:'spawn', agentPreset:'super-agent-worker',
   │                                   maxDepth:1, delivery:'parent')
   │  → 立刻结束回合，回复用户「已派 2 个工单」
   ▼
Worker 会话（每工单一会话、一目录）
   │  只看到 brief；干活；关键节点 ticket_report
   │  → Host 写库 + scheduleWake(卡片)
   ▼
唤醒队列（effects.json，持久 + 退避重试）
   │  合并窗口（默认 3s）→ 注入主控会话：
   │    [worker_report] T-xxx 状态/阶段/摘要
   ▼
Router 会话被唤醒（新一轮 LLM 回合）
   │  读卡片 → ticket_get 确认 → 汇总 → 回复用户
   │  需要人工：ticket_report(waiting) → 卡片提示「等人工/等外部」
   ▼
前台界面（每 2s 轮询 RPC / 0.7s 跟会话事件）
   │  更新工单树 / 状态点 / 交付文件 / 权限申请 / 通知
```

> 关键点：主控没有 `wait_agent`、没有 sleep；它只在**被卡片唤醒**时行动。Worker 结束后由 `subagent/end` 事件兜底归档，即使 Worker 忘了汇报也能收口。

---

## 5. 组件与文件结构

```
dsh-poor-agent/
├─ index.js            Host 半：工具、RPC、审批桥、存储、唤醒、SQLite、Mandate
├─ client.js           Web 半：前台面板（对话 + 任务面板 + 文件胶囊 + 画布 + 记录条）
├─ cordis.patch.yml    bundle 补丁：host 行 + 两个预设（Router / Worker）
├─ package.json        bundle 清单（dsh.bundle.patch + dsh.client）
├─ locale/             zh/en 显示元数据
├─ icon.svg
├─ docs/               ARCHITECTURE.md（本文）、AUDIT-v2.1.6.md（2.1.6 体检报告）
└─ test/               离线测试（无需 DSH 运行时）
```

### Host 半（`index.js`）

一个函数式 Cordis 插件，按 `config.role` 加载三种形态：

- `role: 'host'` — 只注册状态 RPC（`connection.fetch.register`），保证前台在没有 Router 会话时也能读数据；
- `role: 'router'` — 注册 12 个工具（10 个工单/交付/记忆工具 + 自带 `write` / `edit`）+ 审批桥 + 破坏性操作护栏 + 唤醒消费者；
- `role: 'worker'` — 只注册 `ticket_report` 与 `capability_request`（`write` / `edit` 与护栏同样注册）。

### Web 半（`client.js`）

通过 `dsh.client` 声明 + `window.__ModuleLoader__.load` 加载，用两次插槽注册进入宿主界面：

```js
ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'super-agent', order: 12, ... }))
ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'super-agent', ... }))
```

> 插槽由宿主声明，第三方包只能用 `inject` 等待，不能直接 `register`——这是踩过的坑。

---

## 6. 工单状态机与工位

`stageGroup` 是机器可读的粗粒度阶段，决定「是否占用 Worker 工位」；`status`/`stage` 是细粒度展示。

| stageGroup | 何时进入 | 占用工位 |
| --- | --- | --- |
| `queued` | 已建单、Worker 尚未启动 | 是（排队） |
| `working` | Worker 启动/执行中 | **是** |
| `waiting` | `waiting`/`blocked`（等触发、等人工、等外部） | 否（立即释放） |
| `review` | `ready`（等主控验收） | 否 |
| `ended` | `done` / `failed` / `dropped` | 否 |

- 工位上限 = `maxWorkers`（默认 5，可配 1–8）；满时 `ticket_create` 直接抛错，不让主控「先建着等」。
- 工单分 `ephemeral`（默认，关闭即归档）与 `persistent`（常驻，关闭后留在活跃列表，等人工「释放」归档）；
  常驻上限 = `maxPersistentWorkers`（默认 3，可配 0–8），超出时 `ticket_create` 报错。
- `failed/blocked/dropped` 且 `attempts < maxAttempts` 的工单可 `ticket_retry`：同 brief 重开 Worker，`attempts += 1`，阶段 `retrying`；
  `maxAttempts` 默认 3、可配 1–9；重试的 Worker 名字带 `-r<attempt>` 后缀（`worker-t-xxx-r1`），避免与上一轮同名会话撞车。
- `capability_request`（`waiting` + `stage: capability`）与待批准的破坏性操作（`waiting` + `stage: ops`）同样归 `waiting` 组，不占工位。
- `ticket_reuse` 不新建 Worker：校验源工单有 `workerSessionId` 且不在运行中，新工单记 `reusedFrom`，把新 brief 投给原会话。
- 工单状态不跟随 Worker 会话生命周期；会话结束只触发兜底归档，不覆盖人工状态。

---

## 7. 事件驱动唤醒（M1）

### 触发点

1. Worker 调 `ticket_report`（Host 工具）→ 写库；
2. Worker 会话结束（`subagent/end`）→ 若工单仍 running/progress，自动归档并按状态唤醒；
3. 人工操作（`ticket_send`/`ticket_retry`）→ 重新激活工单。

### 注入通道（自动降级）

| 优先级 | 通道 | 说明 |
| --- | --- | --- |
| 1 | `ctx.sessionController.prompt({ sessionId, content, requestId, mode:'queue' })` | 官方 Remote；内部走 `agent.followup`，带 requestId 去重；带 30s `AbortController` 超时，失败时本次尝试自动降级到通道 2 |
| 2 | `ctx.get('agents').get(routerId).followup(message)` | headless 组合没有 sessionController（或通道 1 报错/被拒）时使用；消息需 `{ id: uuid, role:'user', content, source }` |
| 3 | 记录 `unavailable`，等下次事件 | 进程内无可用通道时只丢弃本次卡片，不阻塞 |

`prompt` 的 `signal` 是硬约束：DSH rc.5 起缺省会抛 `this.signal is not defined`（`signal.throwIfAborted()` 回归），
所以唤醒注入必须显式传 signal；超时/抛错时同一次尝试内降级 `followup`，不浪费一次唤醒机会。

### 卡片格式

```
[worker_report] T-xxxx 运行测试
status=ready  stage=done
worker 已实现导出并跑通 3 个测试，改动在 src/export.mjs。
下一步：摘要够用就直接汇报并 ticket_close，不要 ticket_get，不要跑命令复核。
```

### 合并与重试

- 同一会话的卡片在 `wakeMergeMs`（默认 3000ms）内合并注入一次，减少主控回合数；单张卡片额外等 `wakeFastMs`
  （默认 800ms，可配 0–60000，且不超过 `wakeMergeMs`）就放出，同一会话已有卡片待发时第二张立即合并发出；
  `wakeFastMs: 0` 恢复旧的「攒满 `wakeMergeMs` 再发」行为；
- 每张工单每个「状态」只唤醒一次（`wakeStatuses` 去重）；`progress` 不唤醒；
- 唤醒本身是**持久 effect**：写入 `effects.json` → `drainEffects` 按 `dueAt` 重试，退避 `2s/6s/18s/60s/180s`，5 次失败标记 `dead`；进程重启后自动续跑；
- 阶段埋点写 `<storeDir>/phases.jsonl`（`dispatched` / `worker_started` / `worker_ready` / `wake_queued` / `wake_delivered`），
  用来拆解「派单、Worker 执行、等待唤醒」各占多少时间。

---

## 8. 持久化与恢复

```
~/.dsh/super-agent/            （或 config.storeDir）
├─ state.db                    SQLite：kv(state) + journal（每次 save/import 记录）
├─ tickets.json                只读导出（兼容看板/脚本/测试；外部改 mtime 会重新导入）
├─ effects.json                唤醒/投递副作用队列（原子写）
├─ MEMORY.md                   共享记忆（人工可编辑）
├─ wake-log.jsonl              每次唤醒尝试（通道、成功/失败、错误）
├─ phases.jsonl                阶段埋点（dispatched/worker_started/worker_ready/wake_queued/wake_delivered）
├─ approvals-log.jsonl         审批事件（request/delegated/decided）
├─ pending-ops.json            待批准的破坏性操作（最近 100 条）
├─ destructive-allow.json      一次性放行记录（kind+agentId+path，10 分钟过期）
├─ client-log.jsonl            浏览器→Host 诊断（apply/注册/board-stats 等）
├─ client-graph.json           client 模块 boot graph 快照
└─ host-rpc.json               Host RPC 注册状态（ok/rpc/http/pid）
```

- **单写者**：所有状态改动经过一个进程内串行队列 `enqueue(fn)`，避免并发写坏。
- **SQLite 主选、JSON 降级**：`node:sqlite`（Electron 自带）可用时用 `state.db`；不可用时回退 JSON 并 warn。SQLite 用 `BEGIN IMMEDIATE` 单写事务 + WAL + `busy_timeout`。
- **短连接**：每次操作开→读→关，避免 Windows 下目录删除 EBUSY。
- **损坏留档**：`tickets.json` 解析失败时改名 `.corrupt-<ts>`，不静默丢数据。
- **导出即备份**：`tickets.json` 永远是最新状态的可读快照，人可手工修，修完 mtime 更新会自动重新导入。

---

## 9. 权限、审批与 Mandate

### 9.1 审批桥（把「允许吗」弹到前台）

- Host 注册全局 `approval/request`（`{ prepend: true }`），用 `request.agent.id` 匹配工单的 `workerSessionId` 或当前 Router；
- 匹配 → 挂进 `pendingApprovals`（内存 Map），30 分钟超时按 `cancelled` 处理，abort 信号同样取消；
- 前台每 2s 拉状态，把工具名、工单号、原因渲染成「权限申请」卡片，两个按钮：**允许一次 / 拒绝**；
- 点按钮 → RPC `approval-answer` → `entry.decide('allowed-once'|'rejected')` → Worker 的审批 Promise 被 resolve；
- **身份兜底**：`agent.id` 与工单的 `workerSessionId` 对不上时，用 `subagents.namesOf(request.agent).self` 与工单
  `workerName` 比对，命中即认领——避免 Worker 的申请被误判成外部会话、落到默认审批 UI；
- 每次 request / delegated / decided 写 `<storeDir>/approvals-log.jsonl`，排查「为什么没弹卡片」时有据可查。

> 注：DSH 的 `approval/request` 是进程内 waterfall，**没有持久化**；重启后未决请求丢失（Worker 会收到 `unavailable`）。

### 9.2 Mandate（授权凭证）

每张工单在创建时生成：

```
{ id: 'M-…', ticketId, routerSessionId, basis: 'user', strength: 'inferred',
  policyVersion: <建单时 Router 权限预设>, createdAt, revokedAt: null }
```

- `strength`：`explicit`（界面显式允许，预留） / `inferred`（从用户消息推断）；
- `basis`：`user` / `resume` / `policy`（预留扩展）；
- **只有人能撤销**（前台「撤销授权」→ RPC `mandate-revoke`）；
- 授权失效的两种情况：① 被撤销；② Router 权限版本变化。二者都会让 `ticket_send` / `ticket_retry` 被拒；
- 权限变化时**立即**把该工作流下所有未结束工单标 `needsReview`（不等主控下次动），前台显示「确认继续」，人点后 `mandate-refresh` 更新 `policyVersion`；
- 旧工单（无 Mandate）在撤销/复核时自动补记，保证历史工单也能被治理。

### 9.3 可写目录与能力申请（capability）

DSH 的沙箱提权在 Worker 子会话里是 **fail-closed** 的：`sandbox_permissions` 会被直接拒绝，也不会进 `approval/request`。
所以「Worker 需要更大权限」必须走权限申请通道，而不是重试提权：

- **前置**：`ticket_create(..., writable_roots: [绝对路径])` 在派单时把已存在目录登记为 Worker 的可写根
  （`ctx.get('sandboxPolicy').registerWritableRoot(session, root)`，注册函数收集在 `workerRootCleanups`）；
  目录不存在或不是目录直接报错、不启动 Worker。`ticket_close` 释放，重试时按 `ticket.writableRoots` 重新登记；
- **运行中**：Worker 调 `capability_request(ticket_id, kind: 'writable_dir' | 'full_access', target?, reason)` →
  工单 `status: waiting`、`stage: capability`、`pendingCapability` 落库，Worker 本轮结束；
- **前台**：「能力申请」卡片显示工单 / 类型 / 目标 / 原因，按钮「批准 / 拒绝」→ RPC `capability-answer`；
  - `writable_dir`：`normalizeRoots` 校验后登记可写根并并入 `ticket.writableRoots`；
  - `full_access`：对该 Worker 会话 `applyPreset(workerSessionId, 'danger-full-access')`；
  - 批准后用 Router 身份 `subagents.sendMessage` 发 `[capability_granted] …` 唤醒 Worker，工单回到 `running`
    （`stage: capability-granted`）；拒绝则 `blocked` / `capability-denied`，Worker 不继续；
- 可写根只对文件工具（`read` / `write` / `edit`）生效，`pwsh` / `bash` 子进程仍受会话启动时的沙箱根约束。

### 9.4 破坏性操作护栏（v2.2.0）

v1 的缺口是「删除/移动/覆盖已有文件」没有硬拦截，全靠 persona 约束。2.1.6 起在 Host 侧兜底：

- **拦截点一：shell 命令**。`ctx.tools.guard(...)`（effect id `super-agent: destructive guard`）对 `pwsh` / `bash`
  的 `command` 跑正则 `DESTRUCTIVE_SHELL`（`Remove-Item`、`Clear-Content`、`Move-Item`、`Rename-Item`、`rm`、`rmdir`、
  `del`、`erase`、`mv`、`rename`、`unlink`、`shred`、`format-volume`、`diskpart`、`reg delete`、`git clean`、
  `git reset --hard`、`truncate` 等）；命中即登记 `{ kind: 'shell', agentId, ticketId, path: 命令, reason }`
  并抛出 `DESTRUCTIVE_APPROVAL_REQUIRED`；
- **拦截点二：自带 `write` 工具**。写**已存在**的文件 → 登记 `{ kind: 'overwrite', path, before, after }` 并拒绝；
  写新文件直接放行（`createIfAbsent`）。`edit` 编辑**已存在**的文件同样登记 `kind: 'edit'` 待批准（2.2.0 起与 `write` 同级）。预设里官方 `tool-fs` 的 `applyPatch` / `write` / `edit`
  已置 `false`，防止绕过；
- **放行是一次性、按身份算**：`ops-answer` 批准后写 `destructive-allow.json`（`kind + agentId + path`，10 分钟过期，
  消费一次即失效）；`agentId` 缺失时按 `''` 匹配；
- **前台**：「破坏性操作待批准」卡片（命令/路径、所属工单、「允许一次 / 拒绝」）→ 批准后 Worker 收到 `[ops_granted]`
  可重试一次，拒绝收到 `[ops_denied]` 要求说明原因并 `ticket_report(blocked)`；工单分别进 `running / ops-granted`
  或 `blocked / ops-denied`；
- **逃生口**：配置 `allowDestructiveOps: true` 跳过拦截（默认 `false`）。
- **批准后直写工作区外（v2.3.0）**：批准卡片放行后，工作区外的目标由插件进程直接写入并标记 `fallback: 'approved-direct-write'`；
  2.1.6 里它会被 DSH 沙箱二次拒绝（`file access denied under workspace-write mode`）。同一版修掉了 `ctx.fs.resolve`
  返回 `{ targetKey, displayPath }` 被当字符串拼路径的问题（报 `无法解析目标文件路径：[object Object]`）。
- **边界**：shell 识别是正则启发式，混淆写法可能绕过；真正的数据安全仍需 DSH 审批策略 + `workspace-write` 预设。

---

## 10. 工作流分片与共享记忆

### 工作流

- 一个 Router 会话 = 一个工作流；前台顶部可切换/新建（`sessions.create({ agentPreset:'super-agent-router' })`）；
- 工单、交付、统计都按 `routerSessionId` 归属；「全部」视图可汇总所有工作流；
- 切换工作流不会污染彼此上下文——这是解决「所有工作塞一个会话」的答案。

### 共享记忆（保守写入）

- 文件 `MEMORY.md`，固定四节：`约定 / 架构决策 / 常用路径 / 踩坑`；
- 只允许 Router 用 `memory_save(section, text)` 写入单行、≤200 字；疑似凭据（`sk-…`、`api_key=`、`password=` 等）直接拒收；
- 硬上限 40 条 / 16KB，满了抛错要求先整理；人可在前台逐条删除；
- Router persona 要求：新会话先 `memory_read`，只写**稳定、已验证**的结论；已结案工单不回放细节；
- 记忆**不会**每轮自动注入，避免错误结论反复污染上下文。

---

## 11. 前台界面（Web 半）

单一面板（sidebar id `super-agent`，order 12），左右两栏：

### 左：对话

- 直接驱动固定 Router 会话：`ctx.get('sessions').retain(routerId, { source:'gateway' })`，读 `eventSource` 快照渲染；
- 发送 `session.prompt([{type:'text'}, {type:'file', receiptId}], 'queue')`，支持上传附件（`ctx.fileUpload.upload`）；
- 流式文本、工具行、停止本轮、打开完整对话；
- 自动跟随最新消息，上翻历史时暂停；右侧「对话记录条」（轮次刻度 + hover 预览 + 点击跳转，对齐常规会话 TurnNavigator 样式）；
- 会话打开失败时显示错误条 + 「重试 / 新建工作流」按钮（最多自动重试 2 次，退避 1.2s / 2.4s，前端状态 `chatRetry`）。

### 右：任务面板

- Router 卡片：工作流切换/新建/双击改名/×删除、权限下拉、运行态、槽位占用（used/limit）、状态计数、Worker 推理强度下拉（default/low/medium/high/max，存进 state 并随新建 Worker 生效）；
- 权限申请卡片（允许一次 / 拒绝）；
- 能力申请卡片（工单 / 类型 writable_dir·full_access / 目标目录 / 原因，批准 / 拒绝 → `capability-answer`）；
- 破坏性操作待批准卡片（命令或路径、所属工单，允许一次 / 拒绝 → `ops-answer`）；
- 工单树：状态点（蓝执行/黄等待/红失败/绿完成）、阶段、摘要、展开看汇报与 Worker 会话入口、重试（↻）、删除（×）、本 Worker 权限、授权行（有效/待复核/已撤销）、模式徽标（临时/常驻）、常驻工单的「释放」按钮、展开体的「派新任务」内联表单；
- 筛选栏：进行中 / 已归档（一次性工单关闭后自动归档，默认列表只显示进行中）；
- 共享记忆卡片（可折叠、可滚动、逐条删除）；
- 交付文件胶囊（按工作流分组 → 文件；预览浮窗可拖拽/缩放；删除只删记录）；
- 草稿画布（图形/颜色/大小/拖动/文字/直线曲线连接/label，localStorage 持久化，不参与工作流）。

---

## 12. 对外接口

### 工具（Host，Router 预设）

| 工具 | 用途 |
| --- | --- |
| `ticket_create(title, brief, cwd?, mode?, writable_roots?)` | 建单 + 启动 Worker（并发满 / 常驻满则报错）；`mode` 为 `ephemeral`(默认)/`persistent`；`writable_roots` 追加已存在的可写目录（不存在则报错） |
| `ticket_send(ticket_id, message)` | 给 Worker 追加消息 / 恢复已结束工单（受 Mandate 约束） |
| `ticket_list(status?, limit?)` | 看板（绑定工作流） |
| `ticket_get(ticket_id)` | 工单详情 + 最近 8 条汇报 |
| `ticket_close(ticket_id, status, summary?)` | 关闭工单（done/failed/dropped）；一次性工单自动归档 |
| `ticket_retry(ticket_id)` | 重开失败工单（上限 `maxAttempts`，默认 3） |
| `ticket_reuse(ticket_id, title, brief)` | 把新任务派给已有 Worker 会话：沿用上下文，不新建 Worker；被打开销的工单记 `reusedFrom` |
| `deliver_file(path, caption?)` | 把文件投递到前台交付区 |
| `memory_read()` / `memory_save(section, text)` | 共享记忆读写 |
| `write(file_path, content)` / `edit(...)` | Host 自带文件工具：新建文件免审批，覆盖已有文件登记待批准 |

Worker 预设只有 `ticket_report(ticket_id, status, summary, stage?)` 与 `capability_request(ticket_id, kind, target?, reason?)`
（`write` / `edit` 同样注册）。

### RPC（前台 ↔ Host，`/api/dsh-poor-agent/state`）

| method | 作用 |
| --- | --- |
| `state` | 全量快照（工单/工作流/交付/记忆/权限申请/能力申请/待批准操作/槽位） |
| `bind` | 绑定当前 Router 会话（可带 title） |
| `rename-workflow` / `workflow-delete` | 工作流改名 / 删除（含运行中拦截） |
| `ticket-delete` / `ticket-retry` | 工单删除（运行中拦截）/ 重试 |
| `worker-release` | 归档常驻工单（附 `ticketId`；仍在运行时尽力中断） |
| `set-worker-options` | 设置新建 Worker 的推理强度（`reasoningEffort`: low/medium/high/max，空值=默认） |
| `approval-answer` | 允许一次 / 拒绝 |
| `capability-answer` | 批准 / 拒绝 Worker 的 `capability_request`（`{ ticketId, decision }`） |
| `ops-answer` | 破坏性操作批准 / 拒绝（`{ opId, decision }`） |
| `branch-add` / `tree-turns` / `tree-annotate` | 记录会话分支关系 / 取每轮摘要（≤200 轮，每轮 ≤4000 字）/ 写入轮次注释（v2.3.0） |
| `set-preset` | 改 Router/Worker 权限（Router 改动会触发待复核） |
| `mandate-revoke` / `mandate-refresh` | 撤销授权 / 确认继续 |
| `delivery-delete` / `delivery-workflow-delete` | 删交付记录 |
| `memory-delete` | 删记忆条目 |
| `client-log` | 浏览器诊断上报 |

RPC 走 DSH 官方 Connection 通道（`connection.fetch.register` + `connection.rpc.call`），自带鉴权与信封校验。

---

## 13. 安装、配置与预设

### 安装

1. 从 GitHub 源安装：`dsh plugin --profile desktop add "github:RedPig-yj/dsh-poor-agent#v2.3.0"`（需本机 PATH 有 git；也可下载 Releases 里的 `dsh-poor-agent-2.3.0.tgz` 用绝对路径安装；开发时选「安装本地 bundle」指向本仓库根目录）；
2. 重启 DSH（Host 半改动必须）；刷新页面；
3. 新建会话 → 预设选「Poor Agent 主控（Router）」；
4. 侧栏打开「Poor Agent」前台，首次发消息会自动绑定该会话。

### 配置（bundle 行）

```yaml
- id: super-agent-router-top          # host 行（注册前台状态 RPC）
  name: 'dsh-poor-agent'
  config: { role: host }

- id: super-agent-router-preset       # 预设声明
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: super-agent-router
    plugins: [ { id: super-agent, name: 'dsh-poor-agent',
                 config: { role: router, maxWorkers: 5, wakeMergeMs: 3000, wakeFastMs: 800 } } ]
```

可配项：`role`、`maxWorkers`(1–8)、`maxPersistentWorkers`(0–8)、`maxAttempts`(1–9，默认 3)、`workerAgentOptions`、
`workerPreset`、`storeDir`、`wakeMergeMs`(50–60000)、`wakeFastMs`(0–60000，默认 800，且不超过 `wakeMergeMs`)、
`allowDestructiveOps`(默认 `false`)。

---

## 14. 安全边界与已知限制

- **不主动监听外部事件**：GitHub/飞书/定时任务都不接；只在人发消息或被唤醒时行动。
- **Worker 无更深委派**（`maxDepth: 1`）：Worker 不能再开子 Agent，避免失控。
- **审批不持久**：重启后未决请求变 `unavailable`，Worker 会按挂起策略处理。
- **Mandate 不是沙箱**：它约束「主控还能不能让 Worker 继续」，不限制 Worker 已经拿到的文件/命令权限；真正的权限边界仍是 DSH 的沙箱 + 权限预设。
- **Worker 无法自行提权**：`sandbox_permissions` 在子会话里 fail-closed，必须由人经 `capability_request` 授权；`full_access` 会直接改会话权限预设，属高影响操作，仅限可信工单。
- **破坏性护栏是正则启发式**：混淆写法（变量拼接、编码后执行）可能绕过；它只挡「显式的破坏性动词」，不替代 DSH 审批策略与人工复核。
- **单机单进程**：没有多实例协调；同一 storeDir 被两个 DSH 同时写不在支持范围。
- **前台轮询**：面板 2s 轮询 + 聊天 0.7s 跟事件；主控本身不轮询。
- **实验结论的边界**：小任务上 Poor Agent 更慢（固定开销），长任务才可能反超；详见第 15 节。

---

## 15. 工程验证

离线测试（`test/`，无需 DSH 运行时）：`validate.cjs`、`smoke.mjs`（23 项）、`host.mjs`、`client.mjs`、`wake.mjs`、`state.mjs`、`effects.mjs`、`store.mjs`、`mandate.mjs`、`markdown.mjs`、`regression.mjs`（12 项）、`approved-write.mjs`、`settlement-gate.mjs`，13 个文件 87 条断言，全部通过。

headless 对照实验（内部实验，4+1 个任务 × 2 组 × 2 重复）：

| 指标 | 原版单会话（A） | Poor Agent（C） |
| --- | --- | --- |
| 小任务总中位耗时 | 53.6s | 77.0s（1.44×） |
| Token 总量 | 126,505 | 33,147（26%） |
| 通过率 | 10/10 | 10/10 |
| 长任务 csv（多文件+测试） | 124.3s | 114.6s（0.92×，反超） |

结论：**Poor Agent 的收益在「任务足够长、可拆、主控不必预解」时出现；小任务上它更慢但便宜得多。** 这不是缺陷，是架构定位。

---

## 16. 路线图

- [x] M1 事件驱动唤醒（去轮询）
- [x] M2 状态机与工位
- [x] M3 SQLite/JSONL 持久化 + effects 队列
- [x] M4 Mandate 授权凭证
- [x] 可写目录 + 能力申请通道（v2.1.3）
- [x] 破坏性操作硬护栏（v2.1.6）
- [x] 体检修复：edit 同级护栏、唤醒先落盘、存储自愈、RPC 契约（v2.2.0）
- [x] 主控会话分支 + 会话树（v2.3.0）
- [ ] 多实例/多机（store 层锁与服务化）
- [ ] Mandate 显式授权 UI（basis/scope 编辑）
- [ ] Worker 侧结构化产物（diff/artifact 归档）
- [ ] 前台通知（浏览器 Notification /桌面角标）

---

## 17. 会话分支与会话树（v2.3.0）

### 分支

- 主控每轮 `session.turn` 结束（该轮有 assistant 消息）后，前台在回复下方渲染「在新会话中分支」；
- 点击 → `sessions.fork({ sessionId, atSeq, increaseTitle: true })` 得到新会话 → 调 RPC `branch-add` 落一条关系
  `{ sessionId, parentId, workflowId, atSeq, turn, title }`；
- `state` 载荷带 `branches`，工作台据此把分支会话画进树；分支是**快照复制**，不共享原会话之后的上下文。

### 会话树

- RPC `tree-turns`：按 `sessionId` 返回每一轮的 `seq` / 角色 / 摘要，最多 200 轮、每轮截断 4000 字；
- RPC `tree-annotate`：写入或清空某一轮的注释（随 `tickets.json` 一起持久化）；
- 前台用 SVG 画圆点与连线：竖线表示同一会话的轮次，斜线表示分支；点节点跳转并滚动到该轮，悬停显示该轮全文，
  右键加注释，200 轮以内不折叠；
- 节点标题过长时截断显示、悬停给全文；时间统一为 `YYYY-MM-DD HH:MM`。

---

## 18. 开源发布信息

- **许可证**：MIT。仓库根有 `LICENSE`，`package.json` 已声明 `license: "MIT"`，版权行 `Copyright (c) 2026 RedPig-yj`。
- **仓库结构**：本仓库根即插件根。npm 包只带 `index.js`、`client.js`、`cordis.patch.yml`、`locale/`、`icon.svg`、`README.md`、`README.zh-CN.md`、`docs/ARCHITECTURE.md`、`docs/AUDIT-v2.1.6.md`（见 `package.json` 的 `files`）；`test/` 留在仓库但不进 npm 包。
- **命名**：对外名 Poor Agent，npm 包名 `dsh-poor-agent`；`dsh.bundle.patch` 与 `dsh.client` 声明保持不变。存储目录仍为 `~/.dsh/super-agent`，这是已安装用户的兼容约定，不随改名迁移。
- **发布坐标**：`https://github.com/RedPig-yj/dsh-poor-agent`，版本 `2.3.0`。
- **贡献**：先跑 `npm test` 全绿；改 Host 逻辑需补对应 harness 测试（`test/host.mjs` 的 fake ctx 模式可直接复用）。
- **敏感信息**：仓库内不要带 `.credentials.yaml`、`~/.dsh` 数据、实验过程日志（`.dsh-restore`、`runs/`、`client-log.jsonl`）。
