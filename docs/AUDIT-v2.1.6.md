# dsh-poor-agent v2.1.6 全面体检报告

> 审计日期：2026-12-03 · 对象：`dsh-poor-agent` v2.1.6（`index.js` 2893 行 / `client.js` 2789 行）
> 方法：4 条并行深度审计（Host / 前端 / 一致性 / 场景模拟）+ 负责人通读复核；所有结论附行号或可复现脚本。
> 证据目录：`sa-audit/host/`、`sa-audit/client/`、`sa-audit/consistency/`、`sa-audit/sim/`

---

## 0. 结论速览

| 维度 | 评分 | 一句话 |
|---|---|---|
| 架构设计 | 8.0 / 10 | 三角色分离、RPC 契约、持久化副作用队列设计成熟；缺一个统一状态机 |
| 代码质量 | 7.0 / 10 | 可读性好、注释到位；巨型文件 + 复制粘贴 + 死代码 |
| 状态机健壮性 | 5.5 / 10 | **最大短板**：归档后仍 running、关闭后被复活、越权改写 |
| 安全护栏 | 6.5 / 10 | 思路对（一次性放行 + 前台卡片），但漏网路径多（edit / apply_patch / allow 不绑内容） |
| 前端 | 7.0 / 10 | 无 XSS、功能齐全；竞态与错误处理偏弱，Dashboard 845 行 |
| 测试 | 7.5 / 10 | 72 条断言全绿、场景 14×190 断言；缺状态机边角与损坏恢复回归 |
| 文档一致性 | 6.5 / 10 | README 很详细，但与代码有 10+ 处漂移 |
| **综合** | **7.0 / 10** | 可用、设计不错，但**不建议直接作为「稳定版」对外**；修完 P1 再发版 |

**无 P0**（无远程代码执行、无条件全量数据毁坏）。**P1 × 9、P2 × 20、P3 × 22**。

场景模拟：14 场景 / 190 断言，**7 场景通过、7 场景 9 条断言失败**（失败全部能归因到下方 P1/P2）。

---

## 1. P1（建议 2.1.7 必须修）

| # | 问题 | 位置 | 证据 | 验证 |
|---|---|---|---|---|
| A1 | **唤醒永久闩锁**：`wakeStatuses[status]` 一旦写入永不重置，`ticket_send`/`ticket_retry` 也不清。多轮 waiting、二次 ready、重试后再次 failed 都**不再通知 Router** | `index.js:966-989`（写入）；`ticket_send 1452-1485`、`ticket_retry 1753-1817` 无清理 | 场景 B7/B8/B11/C6：第二次 waiting 时 prompts 仍为 1 | 已复现 |
| A2 | **`edit` 完全绕过覆盖审批**：`fsEdit` 只 stat 不校验，可直接改已有文件（甚至改成空）且不生成审批卡 | `index.js:775-783`；注释 761 行却称「写/编辑都审批」 | 探测：`secret-config=1` → `pwned=1`；场景 F12 | 已复现 |
| A3 | **`DESTRUCTIVE_SHELL` 大量漏网**：`Set-Content`、`Out-File`、`>` 重定向、`Copy-Item -Force`、`cmd /c type nul > x`、`node -e "fs.writeFileSync(...)"` 全部放行 | `index.js:716` | probe-guard：6 类写命令 ALLOWED，无 pending op | 已复现 |
| A4 | **一次性放行不绑定命令内容**：批准 `Remove-Item C:\tmp\stale` 后可执行 `Remove-Item D:\important-data`；10 分钟 TTL 只在新增时过滤，消费时不校验（11 分钟前的 allow 仍生效） | `index.js:786-813` | probe-guard：换目标直接放行；过期 allow 仍 WRITTEN | 已复现 |
| A5 | **`ticket_report` 无归属校验**：任意 Worker 可改任意工单（`exec` 完全不参与） | `index.js:2864-2890` | probe-foreign / 场景 M7：worker-A 把 T-B 改成 ready | 已复现 |
| A6 | **已关闭/归档工单可被 report 复活**：`report` 不校验 `closedAt/archivedAt`，复活后仍占 Worker 配额，且 `ticket-delete` 又以「仍在运行」拒绝删除 | `index.js:2871-2889`、`occupiesSlot 103-105` | 场景 N7：status=progress 而 closedAt/archivedAt 仍在 | 已复现 |
| A7 | **reuse 工单归属错乱**：新旧工单共享 `workerSessionId`，`subagent/end` 用 `find` 命中数组更早的源工单 → 新工单永不归档 | `ticket_reuse 1549`、`subagent/end 1929` | probe-state2 F1：T-1 done、T-2 running，end 后 T-2 仍 running | 已复现 |
| A8 | **archived + running 僵尸**：`ticket_send`/`ticket_retry` 不校验也不清 `archivedAt`，复活后永久占用 `maxWorkers` 名额 | `1462-1476`、`1738-1818`、`activeWorkerCount 103-110` | probe-state2 F3 / probe-state3 T2 | 已复现 |
| A9 | **SQLite `kv.state` 损坏即永久锁死**：`JSON.parse(kvGet('state'))` 无 try/catch、无留档，所有工具与 RPC 报 `Unexpected end of JSON input`；比 tickets.json 损坏严重得多 | `index.js:330-340` | probe-store E2 | 已复现 |

---

## 2. P2（重要，建议 2.1.7 修大半）

| # | 问题 | 位置 |
|---|---|---|
| B1 | `capability_request` 置 waiting 但不 `scheduleWake` → Router 无感，只有前台卡片 | `index.js:2820-2837`（场景 H3） |
| B2 | 未知 RPC method 静默成功并返回全量 state（拼错方法名无法察觉） | `index.js:2700`（场景 J28） |
| B3 | `ops-answer` 先写 allow/清 op 再校验工单，工单不存在时 allow 已落盘 | `index.js:2592-2645` |
| B4 | RPC `ticket-retry` 与工具版漂移：无 `signal`、无 `registerWorkerRoots`、无 `workerTickets.set`、失败不落盘；`scheduleWake(...,'progress')` 是死调用 | `2336-2388` vs `1738-1818`；`822 行 WAKE_STATUSES` |
| B5 | `worker-release` 半清理：pendingCapability 残留、needsReview 仍 true、不释放 writableRoots | `2390-2428` |
| B6 | `capability-answer` 可复活 done+archived 工单（只查 pendingCapability） | `2537-2590` |
| B7 | 能力申请单槽覆盖 + 审批忽略 requestId（旧 requestId 能批准最新申请） | `2823`、`2537-2590` |
| B8 | spawn 失败工单不归档 → 常驻配额永久泄漏（3 张 failed 占满 3/3） | `1422-1431`、`1347` |
| B9 | `workflow-delete`/`ticket-delete` 不拦 waiting，删后 Worker 仍活着、能力申请悬空 | `2279-2334` |
| B10 | wake 先写 `wakeStatuses` 后投递：800ms 合并窗口内进程退出 → 标记已通知、卡片永久丢失 | `966-989`、`928-937` |
| B11 | `effects.json` 损坏静默返回 `[]`，下次 push 覆盖，旧 pending 唤醒全丢（与 tickets.json 的留档策略相反） | `389-398` |
| B12 | `createEffects.push/finish` 为 load→改→save，`flushWakes` 多会话并发 push + 定时 drain 并发写，可能互相覆盖 | `419-451` |
| B13 | 跨进程同 storeDir 网络化不成立：`enqueue` 仅内存队列，两进程同写丢更新 + `database is locked` | `125-129`、`251-362` |
| B14 | 审批只存内存 Map，host 重启即丢（挂起的 Worker 只能等 30 分钟超时） | `2066-2123` |
| B15 | `pending-ops.json`/`destructive-allow.json` 解析失败静默 `[]`——**fail-open** | `725`、`791` |
| B16 | `ticket_close` 无状态守卫：可覆盖 ready/done、非幂等、不清 pendingApprovals/pendingCapability、不释放 roots | `1699-1736` |
| B17 | 前端「最近汇报」摘要永不渲染：`reports.slice(0,6).map(cb, h('div',…))` 把第二参放进 `map` 的 thisArg，`report` 解析到模块级函数 | `client.js:948-954`（探针复现） |
| B18 | `ticket-reuse` 前端孤儿：`client.js:889` 发 RPC，Host 无分支 → 兜底 ok:true，按钮假成功 | `client.js:889`、`index.js:2700` |
| B19 | 前端发送失败草稿丢失；2s 轮询每轮清空错误横幅（错误 <2s 消失） | `client.js:2321`、`1925-1930` |
| B20 | 前端切工作流聊天残留旧消息（rows 依赖 `[tick]` 却读 ref）；`refreshBoard` 无序号可被旧快照覆盖 | `client.js:2033-2037`、`1923-1934` |

---

## 3. P3（可进后续版本）

- 状态键缺失：`released/revoked/reviewed/review/pending` 无 i18n 词条，`t()` 返回键名使 `||` 兜底失效（`client.js:952`、`index.js:2423/2463/2488`）。
- `deliver_file` 相对路径按进程 cwd 而非会话 cwd（`index.js:1837-1848`）。
- 记忆密钥过滤漏网：中文「密码：hunter2」、`Bearer`、`ghp_`、`AKIA` 均可写入 `MEMORY.md`（`index.js:123/455-530`）。
- `rename-workflow` 对不存在会话**创建**会话（`598-616`）；`bind` 不校验会话存在 → 幽灵工作流（`2242-2256`）。
- `set-preset` 不校验 preset 名，且 `applyPreset` 在 enqueue 外先执行（`2663-2699`）。
- `approval-answer` 返回不含 payload，与其他变更 RPC 契约不一致（`2646-2661`）。
- 删除不级联清 mandates/deliveries（`2279-2334`）。
- `delivery-workflow-delete` keep 条件易误删（`2511-2523`）。
- `deleteMemoryEntry` 删全文件首个匹配而非分区内（`568-577`）。
- pending op 无去重：同一 path 连写 3 次生成 3 张卡片（`737-744`）。
- fsWrite 先消费 allow 再写，写失败需重新批准（`762-774`）。
- 4 个 jsonl 日志无 rotate；`client-log` 接受任意 payload（`1959-2009`）。
- `tickets.slice(-300)` 按插入序而非 updatedAt，长会话看不到最新（`buildPayload`）。
- 前端：md 围栏闭合过宽（`client.js:1765`）、`bindRouter` 丢 title 第三参（`521-527`）、多标签无同步、删除最后一个工作流后空态悬空、画布提示渲染在 svg 内永不显示、上传闭包捕获旧 routerId、`fmtTime` 无日期。
- `subagent/end` 不写 stageGroup；摘要策略不一致（report 原样存 5000，end 截 4000）。

---

## 4. 代码重复 / 错乱 / 死代码

| 类型 | 位置 | 说明 |
|---|---|---|
| 复制粘贴 | `index.js:1380-1387` ↔ `1558-1565` | mandate 构造 8 行逐字相同 |
| 复制粘贴 | `index.js:1789-1796` ↔ `2372-2379` | 重试 startActivation ~85% 相同，RPC 版**丢 signal**（B4 根因） |
| 逻辑重复 | `1723-1735` ↔ `2415-2427` | close 与 release 各写一套归档，口径不同 |
| 逻辑重复 | `1340-1351` ↔ `1533-1541` | create / reuse 的配额检查两套口径 |
| 死代码 | `745-752` `removePendingOp` | 声明后无调用 |
| 死变量 | `717-718` `destructiveOps` | 只 push 不读 |
| 死分支 | `2274-2276` | `!renamed` 不可达（renameSession 恒 true） |
| 死配置 | `823-824` | `wakeMergeMs` 只用于给 `wakeFastMs` 设上限，生产设 5000 无效果 |
| 死调用 | `2383` | `scheduleWake(t,'progress',…)` 因 progress 不在 `WAKE_STATUSES` 立即 return |
| 死键 | 前端 17 个未用 i18n 键；重复键 zh `chat.retry`、en `workflow.statsWaiting` | |
| 静默吞异常 | 29 处 `catch {}` / `.catch(()=>{})` | 6 组有功能风险（B7/B11/B15 等），其余为日志/清理类可接受 |
| 前端巨型组件 | `Dashboard client.js:1888-2733` | 845 行、43 useState、14 useEffect、0 useCallback |

---

## 5. 文档 / 配置一致性

- 版本号一致（package.json / README / CHANGELOG 均为 2.1.6）。
- **漂移**：Router 实注册 12 个工具（README 写 10、ARCHITECTURE 写 8）；Worker 实为 `ticket_report + capability_request`（README 只写 1 个）；ARCH RPC 表缺 `set-worker-options/worker-release/capability-answer/ops-answer`；ARCH 工具表漏 `ticket_reuse/write/edit`；README:190 把 `wakeFastMs:0` 语义写反；README 测试断言数写 11/16，实为 22/72；README 自称「破坏性操作没有硬拦截」与同文「v2.1.6 已实现」矛盾；根目录缺 SECURITY/CHANGELOG/LICENSE/CI（开源仓库里有，bundle 没有）。
- 无测试覆盖：ops-answer、delivery-delete、delivery-workflow-delete、memory-delete、set-worker-options、RPC ticket-retry、worker-release、store 损坏恢复、client 渲染。

---

## 6. 场景模拟结果（14 场景 / 190 断言）

**通过 7**：正常生命周期（17）、并发上限（10）、常驻/释放（15）、shell 护栏（10）、授权（11）、唤醒合并降级（11）、持久化与损坏离线恢复（11）。

**失败 7 场景 / 9 断言**：B7/B8/B11/C6（唤醒闩锁，高）、F12（edit 绕过，高）、H3（能力不唤醒，中）、J28（未知 RPC，低）、M7（越权汇报，高）、N7（关闭后复活，高）。

结论：**主流程稳、边界脆**。状态机入口缺少统一守卫，是失败集中的根因。

---

## 7. 结构评估

**优点**
1. 三角色（host/router/worker）+ RPC 信封 + 短连接 SQLite 的架构是合理工程取舍；崩溃恢复思路（effects 退避、tickets 留档）正确。
2. 护栏「默认拒绝 + 一次性放行 + 前台卡片」方向正确，`ops-answer` 审计落盘齐全。
3. 场景 A/D/G/I/K/L 全绿说明核心链路可靠；文档与注释密度高，接手成本低。

**风险**
1. **状态机没有单一写入口**：status/stage/closedAt/archivedAt 散落 20+ 处手写 → A5-A8、B16、P3 多数由此而来。建议引入 `transition(ticket, {status, stage})` 统一校验合法迁移与配额。
2. **安全模型有结构性缺口**：edit / apply_patch / allow-once 不绑内容 / 正则漏网，四者叠加后「覆盖已有文件必须审批」实际不成立。建议：护栏改为「写语义」判定 + allow 绑定内容哈希 + 关闭 Router `apply_patch` + `fsEdit` 同构校验。
3. **跨进程假设不成立**：若未来 Router/Worker 分进程，store 需改为 SQLite 条件更新 + 文件锁，否则丢更新。
4. **前端是单文件大组件**：845 行 Dashboard 已到维护拐点，建议拆 hook（`useBoardPolling`、`useWorkflowChat`、`useCanvas`）。

---

## 8. 建议修复顺序（供 2.1.7 排期）

1. 状态机统一守卫（`transition()` + `assertMutable`）：A5-A8、B16、B17 相关。
2. 护栏收口：A2、A3、A4 + `fsEdit` 同构、allow 绑内容、TTL 消费校验。
3. 唤醒正确性：A1（send/retry 时重置对应 `wakeStatuses`）、B1、B4、B10、B11/B12。
4. 存储健壮性：A9、B13-B15（损坏留档 + fail-closed）。
5. RPC 契约：B2、B3、B5-B7、B9。
6. 前端：B17-B20 + 状态键补齐 + title 传递。
7. 文档同步与测试补齐（把本次探针固化为回归用例）。

---

## 附录：已复核排除的「疑似问题」

审计过程中有两条一度被判为缺陷，复核后**不成立**，记录以免后续误改：

1. **Router 预设未显式关闭 `apply_patch`**——不成立。`@deepseek-ai/dsh-tool-fs` 的配置 schema 为 `applyPatch: z.boolean().default(false)`（rc.5 实测），默认为关；Worker 预设里显式写 `applyPatch: false` 只是冗余，不是 Router 的漏洞。Router 绕过护栏的风险只来自 A2（自带 `edit` 不校验）。
2. **`subagent/end` 覆盖 ready 工单**——不成立。`index.js:1930` 只处理 `running/progress`，ready 工单不会被归档逻辑改写（场景 A9 已验证）。

