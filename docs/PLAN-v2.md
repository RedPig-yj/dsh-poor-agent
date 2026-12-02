# Poor Agent v2 方案（冻结版 · 先设计不实施）

> 状态：**方案冻结**，不写代码。目标是把「能用的原型」补成「能放心托付大量工作」的编排层。
> 适用范围：单机、桌面端、由人发起工作；**不接外部 Source**（GitHub / 飞书 / 定时主动接单）。
> 原则：对用户与现有 UI 保持兼容；Router 工具名不变；先解决"效率与安全"，再谈扩展。

---

## 0. 一句话总纲

把 v1 的「Router 轮询 + JSON 账本 + 自由状态」换成：

**事件驱动唤醒 + 授权凭证（Mandate）+ 固定状态机与工位管理 + 事务型存储与重试队列**。

四项有依赖顺序：**事件驱动 → 状态机/工位 → 存储/效果队列 → Mandate 收口**。
（Mandate 的"恢复"依赖事件驱动先能跑通；存储是所有项的地基，可以并行开工。）

---

## 1. 事件驱动（P0）

### 1.1 目标

Router 派单后**立即回复用户并结束回合**；Worker 完成/提问/失败时，系统**主动唤醒** Router，
Router 只在收到唤醒后才继续处理。彻底移除 `ticket_get` / `wait_agent` 轮询。

### 1.2 机制

1. Worker 的 `ticket_report` 写库（保持不变），Host 在**写库成功后**投递一条"事件"。
2. 事件来源三处：
   - `ticket_report(ticket, report)` —— Worker 主动汇报（含 waiting/blocked/failed）；
   - `subagent/end` —— Worker 会话结束（兜底自动归档）；
   - `ticket_close` / 工单被删除 —— 结束通知。
3. 唤醒通道（按优先级）：
   - **A：SessionController 注入**。Host 用 session-controller 的 Remote `session.prompt` 向
     Router 会话写一条 `user-rpc` 消息（内容为短卡片），Router 因此开启新一轮。
   - **B：Agent follow-up**。若 `ctx.agents.get(routerId)` 提供 followup/inbox 注入能力，直接唤醒。
   - **C（降级，不推荐）**：无可用注入通道时，Router 保留一次**有上限**的 `wait_agent`
     （≤30s），并在返回中标记 `degraded: true`，提示用户升级 DSH。
4. 注入内容（短卡片，≤600 字）：

   ```
   [worker_report] T-xxxx <title>
   status=ready stage=done
   summary: ...
   下一步：ticket_get / ticket_close
   ```

   按事件合并：同一工单 500ms 内的多条汇报合并；attention（提问）单独一条并置顶。
5. 去重与顺序：
   - 每个工单每个 status 只唤醒一次（`notifiedAt[status]`）；
   - 同一 Router 的唤醒串行（队列），先 attention 后 report 后 ended；
   - 注入失败重试 3 次（2s/6s/18s），仍失败落 `effects`，标记 degraded。

### 1.3 Router 侧约束

- Persona 增加硬规则：**派单后不得轮询、不得 sleep、不得等待**；收到 `[worker_report]` 才继续。
- 工具包装层加 noWait 守卫：shell `timeoutMs > 30000`、`job_output wait > 5000`、`sleep` 类命令直接拒绝。
- 用户随时可以问"进展如何"：此时才允许 `ticket_list`（被动查询，不算轮询）。

### 1.4 验收

- 并行任务：C 组总耗时 ≤ 2×A 组（v1 实测约 4.2×）。
- 日志断言：Router 回合中不再出现连续 `ticket_get`/`wait_agent`。
- 注入成功率 ≥ 99%；降级路径可观测（health 计数）。

---

## 2. 固定状态机 + 工位管理（P1）

### 2.1 状态模型

Ticket 分 **open（进行中）** 与 **ended（已结束）** 两段，字段不可自由写。

| 段 | 状态 | 含义 | 是否占工位 |
|---|---|---|---|
| open | `queued` | 已创建，等待工位 | 否 |
| open | `working` | Worker 正在执行 | **是** |
| open | `waiting/person` | 等人工回答 | 否 |
| open | `waiting/external` | 等外部条件（CI、审批、用户授权） | 否 |
| open | `review/person` | 结果待人工验收 | 否 |
| open | `paused` | 用户暂停 | 否 |
| ended | `done` | 正常完成（closed / merged） | 否 |
| ended | `failed` | 失败且未恢复 | 否 |
| ended | `dropped` | 被放弃/取消 | 否 |

**Report 六态映射**（Worker 只允许报这六个）：

| Report | 迁移 |
|---|---|
| `progress` | → working（stage 更新，不释放工位） |
| `waiting` | → waiting/person（**释放工位**，记录 resumeOn） |
| `blocked` | → waiting/external（**释放工位**） |
| `ready` | → review/person → 人工验收 → done |
| `failed` | → failed（可 retry） |
| `dropped` | → dropped（结束） |

### 2.2 工位（Slot）

- 全局 `maxWorkers`（默认 5，上限 8）；`queued` 工单 FIFO 出队。
- **只有 `working` 占工位**；`waiting/*`、`review/person` 立即释放。
- 每个工作流可选配额（默认不设），避免一个工作流吃满。
- 工位由 Host 单点分配（内存 + DB 双写），重启后按 `working` 记录恢复占用；孤儿记录标记 `interrupted`。

### 2.3 重试与恢复

- `failed` → `ticket_retry`（人工触发）或自动重试（默认关；开启后最多 2 次，5s/30s 退避）。
- 重启恢复：`working` 且无活 Worker → 标记 `interrupted`，给出"重试/放弃"按钮。
- `ticket_send` 续派：`waiting/person` + 人工消息 → 复用原 Worker 会话（`ticket_send`），回到 `working`。
- 输入回执：每次 `ticket_send` 生成 `input {id, deliveredAt, readAt}`；Worker 下一回合即视为 read。

### 2.4 验收

- 状态迁移有测试表（24+ 用例）。
- `waiting` 期间新工单可立即获得工位。
- 杀掉 DSH 重启后，状态与恢复建议正确。

---

## 3. 存储与效果队列（P0/P1）

### 3.1 存储选型（冻结决策）

- **主选：SQLite**（`node:sqlite`，DSH 自带 Node 24 可用；启动时探测，不可用则降级）。
- **降级：加固版 JSONL**（append-only 事件日志 + 周期快照），接口与 SQLite 一致。
- 文件：`<DSH_HOME>/super-agent/state.db`（或 `state.jsonl`），v1 的 `tickets.json` 一次性迁移并备份。

### 3.2 表结构 v1

```
schema_version(version)
tickets(id, title, brief, status, stage, workflow_id, router_session_id,
        worker_name, worker_session_id, cwd, mandate_id, created_at, updated_at, ended_at, meta_json)
assignments(id, ticket_id, attempt, state, started_at, ended_at, error)
reports(id, ticket_id, status, stage, summary, at, raw_json)
approvals(id, agent_id, ticket_id, tool_name, call_id, reason, decision, at)
inputs(id, ticket_id, kind, text, delivered_at, read_at)
deliveries(id, ticket_id, path, name, bytes, caption, at)
workflows(session_id, title, created_at, updated_at)
mandates(id, ticket_id, basis, scope_json, strength, policy_version, revoked_at, revoked_by)
effects(id, kind, dedupe_key, payload_json, due_at, attempts, last_error, state)
kv(key, value)
```

迁移：`schema_version` 单调递增，启动时逐版本执行；**迁移前自动备份**。

### 3.3 Engine 单写者

- 所有写操作经 Host 内 Engine 的命令方法（`createTicket` / `report` / `close` / …），每个命令一个事务。
- 读操作可并发；写命令串行（JS 单线程 + 事务）。
- **进程锁**：store 目录 `lock` 文件（pid + 启动时间 + 心跳）；GUI 与 headless 同时启动时，后启动者只读并告警。
- 写失败重试 2 次；事务回滚后返回结构化错误，不留下半截状态。

### 3.4 效果队列（Effects）

- 每类效果一个处理器，`kind`：`wake`（唤醒 Router）、`delivery`（投递文件）、`notice`（结束通知）、`retry`（自动重试）。
- 字段：`dedupe_key`（幂等）、`due_at`、`attempts`、`last_error`、`state`。
- 退避：2s → 6s → 18s → 60s，最多 5 次；失败进 health。
- 启停：启动时恢复 `pending`；关机 `drain`（不丢队列），超时 5s 保留待下次。
- 队列状态写 `kv`，启动时打印一条 `effects: pending=N`。

### 3.5 验收

- 断电模拟（kill -9）：重启后状态一致、无半截工单。
- 双进程并发写：后启动者被锁拒绝，有明确提示。
- 注入失败会自动重试并在 health 可见。

---

## 4. Mandate：授权凭证（P1）

### 4.1 数据结构

```
Mandate {
  id, ticketId,
  basis: 'user' | 'resume' | 'policy',
  strength: 'explicit' | 'inferred',
  scope: { cwd, preset, toolsAllow: [...], writeRoots: [...] },
  policyVersion: n,
  createdAt, revokedAt?, revokedBy?
}
```

- `user`：用户在消息里明确要求（默认，最高强度）。
- `resume`：人回答旧工单时，继承原 Mandate（`strength=explicit`）。
- `inferred`：Router 自行扩展的活（如"顺手"），必须走审批才能落地。

### 4.2 生命周期

- **创建**：`ticket_create` 时由 Engine 自动写 Mandate（快照当时权限预设、cwd、可用工具）。
- **执行校验**：Worker 每次工具调用前，Host 检查是否在 `scope` 内；越界 → 走 approval（而不是直接失败）。
- **撤销**：只有人可撤销——`ticket_close(stop)`、删除工单、把权限降到更低、点"停止"。
  撤销写 `revokedAt/revokedBy`，并终止 Worker。
- **恢复**：已结束工单（done/failed/dropped 中非人工 stop 的）收到**人**的消息
  （`source.kind === 'user'` 且来自前台聊天）→ 在原 Mandate 下重开（`resume`）。
  bot/系统消息不能恢复。
- **Policy 变化**：权限预设变化 → 打 `needsReview` 标记（不自动降权）；提示用户确认。

### 4.3 与现有能力的关系

- 权限预设仍是"实时闸门"；Mandate 是"历史授权快照"，两者不冲突。
- 审批卡片仍保留：越界/一次性授权仍需人点。
- 前台"重新打开 Worker 会话"改为受 Mandate 校验。

### 4.4 验收

- 工单详情显示 Mandate（依据/范围/是否可恢复）。
- 人工消息可恢复已结束工单；被撤销的拒绝恢复。
- 越界工具调用触发审批而不是静默拒绝。

---

## 5. 兼容与迁移

| 兼容项 | 处理 |
|---|---|
| 工具名与参数 | 不变（新增可选字段） |
| RPC | 现有 `state`/`bind`/`approval-answer`/`set-preset`/`ticket-delete` 保留 |
| `tickets.json` | 一次性迁移到新库，保留备份；只读导出仍可用 |
| 前台 UI | 看板/聊天/胶囊/画布不动；新增"需人处理"入口与工单 Mandate 徽标 |
| 工作流 | 继续多 Router 会话；工单归属 `workflow_id` |

---

## 6. 里程碑（每步可独立验收）

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M1（1 周） | 事件驱动唤醒 + noWait；去轮询 | 16-run 复测 C/A ≤ 1.2；无轮询日志 |
| M2（1 周） | 状态机 + slot 释放 + retry | 状态迁移测试全绿；waiting 不占位 |
| M3（1 周） | 存储（SQLite/JSONL）+ effects 队列 | 断电/并发测试通过 |
| M4（1 周） | Mandate + 恢复语义 + UI 徽标 | 恢复/撤销用例通过 |

并行：M3 可与 M1 同时开工；M4 依赖 M1 注入通道。

---

## 7. 风险与对策

| 风险 | 概率 | 对策 |
|---|---|---|
| 注入通道 API 不可用 | 中 | 设计 A/B 双通道；C 降级带标记；先做 1 天 spike 验证 |
| `node:sqlite` 在 Electron 内不可用 | 中 | 启动探测；JSONL 降级实现同接口 |
| waiting 释放工位导致 Worker 会话闲置成本 | 低 | 会话保留但空闲不耗模型；超时 24h 回收 |
| 事件风暴（大量短任务） | 中 | 500ms 合并窗口 + 每工单每状态只唤醒一次 + 队列背压 |
| 状态机改造破坏现有 UI | 中 | 状态值保留旧名映射；UI 逐字段兼容 |

---

## 8. 冻结决策清单（实施时不再讨论）

- D1 单机单写者：GUI 与 headless 共享一个 store，文件锁仲裁。
- D2 唤醒走 SessionController 注入，Agent followup 为备选，轮询仅作降级。
- D3 只有 `working` 占工位；`waiting/*` 立即释放。
- D4 Mandate 只能由**人**撤销；系统只能标记 needsReview。
- D5 存储主选 `node:sqlite`，JSONL 为同接口降级实现。
- D6 Effects 必须幂等（dedupe_key），失败重试有上限并进 health。
- D7 不接外部 Source；`threads/evals` 事件域不在本期范围。
- D8 现有工具与 RPC 签名不变，新增字段一律可选。
- D9 前台 UI 仍 2s 轮询数据面；**Router 侧不轮询**。
- D10 保留 `tickets.json` 只读导出，便于备份与排障。

---

## 9. 出来之后怎么证明有效

1. 复跑 16-run MVP：预期 C/A 从 2.07（中位）降到 ≤1.2。
2. 新增长任务（3 个各 5–10 分钟的独立模块）验证并行收益。
3. GUI 异步场景：长任务运行中提交第二个请求，测"第二次响应时间"。
4. 故障注入：kill -9、双进程、注入失败，验证恢复与告警。
