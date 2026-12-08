# Poor Agent

> 把工作拆成工单，交给独立的 Worker 会话并行执行，结果自动回流。

[English](README.md) | 简体中文

Poor Agent 是 DeepSeek Harness（DSH）的编排插件。它不替你写代码，而是改变「谁来做」：
一个 **Router 主控会话** 负责理解需求、拆工单、汇总结果；每张 **Ticket（工单）**
由一个独立的 **Worker 会话** 执行，彼此互不干扰，完成后自动把结果送回主控。

安装后，预设选择器里会多出 **「Poor Agent 主控（Router）」**，侧栏会多出 **「Poor Agent」** 前台工作台。

---

## 为什么用它

一个普通 agent 会话是从头做到尾的：读到的东西、跑过的命令、失败的尝试，全部堆在同一段上下文里。
任务一长，就会同时出现三个问题：

- **上下文越跑越脏**：几十次文件读取和命令输出把真正重要的需求挤到后面，模型开始忘事。
- **人被任务占住**：一个耗时任务在跑，你就不能在同一会话里继续问别的事。
- **任务只能排队**：三个互不相关的调研，也只能一个接一个。

Poor Agent 把「编排」从「执行」里拆出来：

| | 单个 agent 串行做 | Poor Agent |
| --- | --- | --- |
| 主控上下文 | 混入所有执行噪音 | 只保留需求、工单摘要、验收结论 |
| 长任务期间 | 会话被占住 | 派单后立即回复，可继续对话 |
| 多任务 | 排队 | 默认 5 个 Worker 并行 |
| 失败处理 | 在同一上下文里反复重试 | 单独重试，次数可配（默认 3 次），不污染主控 |
| 过程可追溯 | 只有一段聊天记录 | 每张工单有状态、阶段、汇报历史、授权记录 |
| 结果交付 | 散落在对话里 | 工单摘要 + `deliver_file` 交付记录 |

代价也要说清楚：拆单和回流有固定开销。**小任务上 Poor Agent 更慢**（实测中位耗时约为单会话的 1.44 倍），
省下的是 token（约为单会话的 26%）和主控上下文。**任务足够长、可拆、且主控不必预先解题时，收益才明显**——
在长任务基准里它反而略快（0.92 倍）。这不是缺陷，是定位。

> 数据来自内部的 headless 对照实验（每行为 10 次运行、通过率均 10/10）。样本量有限，请当成方向参考，不是 SLA。

## 特性

- **上下文隔离**：一张工单一个 Worker 会话，只看到工单里的任务书（brief），看不到主控的聊天记录。
- **并行执行**：默认 5 个 Worker 同时跑（可配 1–8）。
- **事件驱动回流**：Worker 汇报或会话结束时，主控会收到一张 `[worker_report]` 卡片并被唤醒；主控不轮询、不 sleep、不等待。
- **可续派**：Worker 报 `waiting`/`blocked` 时，问题转到你面前；你回答后，同一张工单、同一个 Worker 接着干，不必重建上下文。
- **状态落盘**：工单存在 SQLite（`state.db`），另导出 `tickets.json`；重启 DSH 后仍在。
- **工位管理**：只有真正在跑的工单占用并发名额；等人工、待验收、阻塞的工单会立刻让出工位。
- **失败可重试**：`ticket_retry` 用原任务书重开 Worker，上限由 `maxAttempts` 控制（默认 3 次）；重试的 Worker
  名字带 `-r<n>` 后缀，不会和上一轮会话撞车。
- **可写目录与能力申请**：派单时用 `writable_roots` 追加工作区外的已存在目录；Worker 运行中发现需要更大权限时
  用 `capability_request` 向主控/前台申请，人点「批准」才生效——**提权在 Worker 子会话里是 fail-closed 的，重试没用**。
- **破坏性操作护栏**：删除、移动、清空类 shell 命令，以及覆盖已存在文件的 `write`，默认被硬拦并挂到前台「允许一次」。
- **可复用 / 可常驻的 Worker**：`ticket_reuse` 把新任务派给已有的 Worker 会话（沿用它的上下文，不新建 Worker）；
  `mode: persistent` 的常驻工单关闭后仍留在看板，可手动「释放」，数量受 `maxPersistentWorkers` 限制。
- **Worker 推理强度**：Router 卡片的下拉（默认 / low / medium / high / max）通过 `agentOptions.reasoningEffort`
  传给新建 Worker；bundle 配置 `workerAgentOptions` 可给默认值。
- **授权与复核**：每张工单带一张授权凭证（Mandate）；只有人能在前台撤销，权限变更后需人工确认才能继续派活。
- **前台工作台**：固定 Router 会话的聊天窗 + 实时工单树 + 权限 / 能力 / 破坏性操作三类卡片 + 交付文件 + 工作流切换 + 共享记忆。
- **对话可读性**：回复按 Markdown 渲染（标题、列表、表格、引用、代码块、行内代码、加粗、链接），连续工具调用折叠成一行。
- **零额外依赖**：插件本身不拉运行时依赖，存储用 Node 内置 `node:sqlite`（不可用时自动回退 JSON）。

## 2.2.0 体检修复（2026-12-03）

对 2.1.6 做了一次完整审阅（结论见 `docs/AUDIT-v2.1.6.md`），修掉全部 P1 与关键 P2：

- `edit` 编辑已存在文件现在与 `write` 同级，同样要「允许一次」（2.1.6 里 `edit` 完全绕过护栏）；
- 唤醒卡片先落盘再标记，崩溃/重启不丢，`wakeMergeMs` 合并窗口真正生效；
- 存储自愈：SQLite 状态损坏时自动从 `tickets.json` 恢复并留档（`state.corrupt.<ts>`）；
- 未知 RPC 方法返回 `bad-request`（此前静默返回全量快照）；
- Worker 改 `delivery: 'caller'`，完成通知只走 `[worker_report]`，不再重复唤醒主控。

## 3.1.0 审批卡直达、并排对比与对话排版（2026-12-08）

- **审批卡上直接按钮**：权限申请、能力申请、破坏性操作三类卡片上有「确认 / 拒绝 / 查看详情」。确认一律按**原命令**执行，
  同一张卡只受理一次（`answerOnce`），连点不会重复提交。
- **详情先给执行细节**：工作流、工单、操作类型、工具、文件、命令、时间一屏看全，再看改动。
- **并排源码对比**：覆盖/编辑文件左右两栏对比（左侧改动前、右侧改动后，各自行号，红底删除、绿底新增）；
  能静态推断目标文件的 shell 命令同样给并排对比，推不出时保留可编辑的命令框。
- **对话排版更易读**：首段加重（`sa-lead`）；首段以「结论 / 总结 / 一句话 / 摘要 / TL;DR」开头时渲染成高亮结论块（`sa-summary`）；
  中文软换行合并后不留多余空格；用户消息也走 Markdown；最终答复单独成卡片，悬停显示复制 / 分支按钮；
  只有思考没有正文的中间态收进工具折叠组（`sa-tool-think`）。
- 判定为次版本（MINOR）：只新增卡片按钮与详情展示，包名、补丁 id、RPC 路径、存储结构均未变，覆盖升级即可。

## 3.0.1 破坏性记录的注释与运行指示（2026-12-07）

- **工作流 chip 运行指示**：工作流会话或工单忙碌时，chip 里出现 13px 旋转弧线（1.5s 一圈 + 虚线描边），
  系统开启「减少动态效果」时保持静止。
- **注释写完立刻显示**：破坏性记录里给节点/连线写注释后立即出现在树上——Host 的 `approval-history-annotate`
  现在回传最新 `annotations`，前端对旧宿主会补拉一次 `approval-history`。
- **列表不再被拽到底部**：写注释、刷新数据不再把记录树滚到最新一条，只有刚打开或切换视图时才滚到底。
- **注释输入框能取消了**：Esc / 「×」/ 点编辑框以外的任何地方都收起输入框，Esc 不再顺带关闭整个记录弹窗。
- 判定为补丁版（PATCH）：包名、补丁 id、存储结构、RPC 与 HTTP 路径均未变，直接覆盖升级。

## 3.0.0 审批网关与源码对比（2026-12-07）

- **破坏性命令护栏重做**：判定改挂 `tools/pre-execute`，`pwsh` / `bash` / `powershell` 一致生效，判定写 `guard.log`。
- **放权开关**：「审批：开启 / 已放权」，放权后不弹卡但仍记账。
- **工单关闭**：`ticket-close`，可中断 Worker，记 `ticket_closed` / `worker_stopped`。
- **能力申请必唤醒**：批准/拒绝都唤醒 Worker，并写入 `approval-history.json`（`kind=capability`）。
- **审批详情源码对比**：覆盖/编辑显示前后 diff（+N/-M）；可静态推断的 shell 命令同样给 diff，否则显示目标文件当前内容。
- **破坏性**：插件改名 `dsh-poor-agent`，存储 `.dsh/poor-agent`、RPC `/api/dsh-poor-agent/state`、localStorage 前缀变更。

## 2.3.0 会话分支与会话树（2026-12-04）

- **任意一轮都能分叉**：主控每轮回复下面有「在新会话中分支」按钮，基于该轮快照 `sessions.fork` 新建会话；
  Host 侧记一条 `branch-add` 关系（父会话 / 分支会话 / 工作流 / 第几轮），分支是快照复制，不继承原会话之后的上下文。
- **会话树**：工作台把主控对话画成树——根、分支、每一轮各是一个节点；点节点跳到该轮，右键加注释，悬停看全文，
  200 轮以内的长会话一眼看得清走向。
- **状态色统一**：工单状态点、工作流计数、审批卡片共用一套调色板（进行中蓝、完成绿、归档灰、失败红、待批琥珀）。
- **批准后直写**：批准写工作区外的文件后由插件直接落盘，不再被 DSH 沙箱二次拒绝；同时修掉了 `ctx.fs.resolve`
  返回值（`{ targetKey, displayPath }`）被当字符串拼路径、报「无法解析目标文件路径：[object Object]」的问题。

## 环境与兼容性

| 项目 | 要求 |
| --- | --- |
| DSH | 桌面端 / Web 端（带 `dsh.client` 与 Connection RPC 的版本）。具体最低版本号：尚未锁定 |
| Node | 22.5 及以上（`node:sqlite` 需要；缺失时插件自动回退到 JSON 存储） |
| 操作系统 | Windows / macOS / Linux；Windows 下 Worker 使用 PowerShell 工具，其它平台用 bash |
| 前台面板 | 需要 Web 端 UI；headless 场景下唤醒会降级为 `agents.followup`，工作台不可用 |
| 多实例 | 不支持。同一 `storeDir` 被两个 DSH 同时写不在支持范围内 |

## 安装

### 从 GitHub 源安装（推荐）

```powershell
# 锁定到发布提交。需要本机 PATH 里有 git —— DSH 桌面端不自带 git。
dsh plugin --profile desktop add "github:RedPig-yj/dsh-poor-agent#v3.1.0"
```

装完**重启 DSH**（Host 侧的工具、状态接口和预设只在启动时加载，热重载不生效），然后刷新页面：侧栏出现
**「Poor Agent」** 即安装成功。

### 从本地 tgz 安装（无 git、无外网）

1. 从 Releases 页下载 `dsh-poor-agent-3.1.0.tgz`，或自己跑 `npm pack` 打一个。
2. DSH → **设置 → 插件** → 安装，粘贴该 `.tgz` 的**绝对路径**，例如 `C:\tmp\dsh-poor-agent-3.1.0.tgz`。
3. 重启 DSH，刷新页面。

> 插件以 bundle 形式发布（`dsh.bundle.patch` + `dsh.client`），安装时会自动插入两个预设和一个 Host 行，
> 不需要你手改 `cordis.patch.yml`。目前还没有 npm 发布，请从 GitHub 源或 tgz 安装。

### 从本地目录安装（开发自测）

在插件管理器里选择「安装本地 bundle」，指向仓库根目录即可。改完 `index.js` / `client.js` /
`cordis.patch.yml` 后，需要先在插件管理器里把插件关掉再打开，然后重启 DSH、刷新页面。

### 安装后自检

1. 新建会话，预设选 **Poor Agent 主控（Router）**。
2. 确认工具列表里有 `ticket_create`、`ticket_list`、`ticket_get`、`ticket_close`、`ticket_retry`、
   `ticket_send`、`deliver_file`、`memory_read`、`memory_save`。
3. 发一句：`建一个测试工单：在当前目录写 hello.txt，内容为 hello，完成后报告。`
4. 预期：Router 立刻回你「已派发 T-xxx」，随后出现一个名为 `worker-t-xxx` 的子会话；
   Worker 完成后，主控收到卡片并汇总。

## 快速开始

最小可复现流程（四步）：

```
1. 新建会话 → 预设「Poor Agent 主控（Router）」
2. 提需求，例如：
   "把 docs/ 下的接口说明补成英文，同时把 README 的安装段落改清楚；两边都跑一遍链接检查。"
3. Router 判断值得拆单 → ticket_create ×2 → 立即回复"已派发 T-xxx / T-yyy"
4. 两个 Worker 并行干活，各自 ticket_report(progress) …
   → 完成后 Host 注入 [worker_report] 卡片唤醒 Router
   → Router 汇总、ticket_close 归档、把产物 deliver_file 给你
```

一次典型的对话长这样（示意，工单号是随机的）：

```
你   ：帮我把 README 的安装段落改清楚，再把 docs/ 的接口说明补成英文。
Router：已派发 T-abc123xyz（README 安装段）、T-def456uvw（接口说明英文化），完成后汇报。
       （本轮结束，你可以继续问别的事）
...
[worker_report] T-abc123xyz  README 安装段
status=ready stage=done
改写了安装小节，补了 npm 与本地目录两种方式；链接检查通过。
...
Router：两张工单都完成了。README 安装段已改写并通过链接检查；接口说明英文版在 docs/ 下，
       已用 deliver_file 交付。需要我把两处改动合成一个 PR 吗？
```

### 什么时候该派单

- 多步骤、可拆分、耗时长、需要大量读写、会污染主控上下文 → 派单。
- 一句话问答、闲聊、单步操作 → Router 直接回答，不建工单。
- 你想让它别拆：明说「直接做，不要派单」。

## 核心概念

| 概念 | 含义 |
| --- | --- |
| **Router（主控）** | 你直接对话的会话。只做四件事：判断要不要派、写工单、汇总、追问。不亲自做重活。 |
| **Ticket（工单）** | 一次委派的记录：标题、任务书（brief）、状态/阶段、Worker 会话、汇报历史、授权凭证。 |
| **Worker（执行会话）** | 每张工单一个独立 DSH 会话，只看到 brief；干活、汇报、结束。不能再向下委派。 |
| **Report（汇报）** | Worker 用 `ticket_report` 写回的一行状态：`progress/waiting/blocked/ready/failed/dropped` + 阶段 + 摘要。 |
| **Mandate（授权凭证）** | 回答「凭什么继续派这活」：`basis=user`、`strength=inferred`、创建时的权限版本、是否被撤销。 |
| **Workflow（工作流）** | 一个 Router 会话 = 一条工作流。不同主题分开，避免所有派单和汇报挤进同一段上下文。 |
| **Delivery（交付）** | Router 用 `deliver_file` 投递的文件记录；前台可预览、播放、下载。 |
| **Memory（共享记忆）** | `MEMORY.md`：跨工作流共享的稳定事实（约定 / 架构决策 / 常用路径 / 踩坑），只由 Router 写入、人可删。 |
| **Playground（草稿画布）** | 前台右侧的自由画布，只用于人脑辅助记忆，不参与任何执行逻辑。 |

## 工单状态机

```
         ticket_create
               │
               ▼
           running ──progress──▶ progress
               │                    │
               ├── waiting ─────────┤   （等人工；释放工位）
               ├── blocked ─────────┤   （被阻塞；释放工位）
               ├── ready ───────────┤   （待验收；释放工位）
               ├── failed ──────────┤
               └── dropped ─────────┘
                        │
                        ▼
                 done / failed / dropped   （ticket_close 归档）
```

| 状态 | 含义 | 占用工位 | 唤醒 Router |
| --- | --- | --- | --- |
| `running` | Worker 正在跑 | 是 | — |
| `progress` | 阶段进展 | 是 | 否（太频繁） |
| `waiting` | 等人工回答 | 否 | 是 |
| `blocked` | 被外部条件阻塞 | 否 | 是 |
| `ready` | 结果可验收 | 否 | 是 |
| `done` | 已验收归档 | 否 | 是 |
| `failed` | 失败 | 否 | 是 |
| `dropped` | 主动放弃 | 否 | 是 |

另有机器可读的 `stageGroup`（`queued` / `working` / `waiting` / `review` / `ended`），
前台的颜色点、工位统计、看板分组都以它为准。

两类「等人」的 `waiting` 细分阶段：`waiting / capability`（Worker 调了 `capability_request`，等批准）与
`waiting / ops`（有破坏性操作等批准）；两者都不占工位。

一次性（`ephemeral`）工单关闭后自动归档，移进「已归档」筛选；常驻（`persistent`）工单关闭后仍留在活跃列表，
带「常驻」徽标，直到点「释放」才归档。

## 工具

Router 会话：

| 工具 | 参数 | 作用 |
| --- | --- | --- |
| `ticket_create` | `title`、`brief`、`cwd?`、`mode?`、`writable_roots?` | 建工单并启动 Worker 会话；Worker 只看到 brief。`mode` 取 `ephemeral`（默认）或 `persistent`。`writable_roots` 追加工作区外**已存在**的目录（不存在直接报错） |
| `ticket_send` | `ticket_id`、`message` | 给 Worker 续派；已结束的会话会被冷恢复 |
| `ticket_list` | `status?`、`limit?` | 看板：状态、阶段、Worker、更新时间 |
| `ticket_get` | `ticket_id` | 单张工单全文：brief、摘要、最近 8 条汇报 |
| `ticket_close` | `ticket_id`、`status?`、`summary?`、`stop_worker?` | 归档，`status` 取 `done`/`failed`/`dropped`；一次性工单关闭后自动归档，可写根同时释放 |
| `ticket_retry` | `ticket_id` | 用原 brief 重开 Worker，上限 `maxAttempts`（默认 3）；重试名带 `-r<n>` |
| `ticket_reuse` | `ticket_id`、`title`、`brief` | 把新任务派给已有 Worker 会话：沿用上下文、不新建 Worker，新工单照常写 mandate 与 brief |
| `deliver_file` | `path`、`caption?` | 把本机文件投到前台，单文件 ≤ 512MB |
| `memory_read` | — | 读共享记忆 |
| `memory_save` | `section`、`text` | 写一条记忆：四固定分节、单行 ≤ 200 字、上限 40 条 |
| `write` / `edit` | `file_path`、`content` 等 | Host 自带文件工具：新建文件免审批；覆盖已存在文件会被拦下并登记「待批准」 |

Worker 会话：

| 工具 | 参数 | 作用 |
| --- | --- | --- |
| `ticket_report` | `ticket_id`、`status`、`summary`、`stage?` | 汇报工单状态与结果；这是 Worker 唯一能影响看板的入口（`summary` 建议 ≤ 2 句） |
| `capability_request` | `ticket_id`、`kind`、`target?`、`reason` | 申请权限：`writable_dir`（追加可写目录，需填 `target`）或 `full_access`（提升为 `danger-full-access`）。提交后本轮结束，等前台批准 |

## Worker 生命周期、复用与推理强度

- **一次性 / 常驻**：`ticket_create` 的 `mode` 默认 `ephemeral`（关闭即归档）；`persistent` 用于长期协作的
  Worker——关闭后仍留在活跃列表，点「释放」才归档。常驻数量上限默认 3，`maxPersistentWorkers` 可调 0–8。
- **复用**：工单展开体的「派新任务」把任务发给该工单的 Worker 会话（`ticket_reuse`），沿用旧上下文；
  新工单照常写自己的 mandate 与 brief。
- **推理强度**：Router 卡片「Worker 推理强度」下拉（默认 / low / medium / high / max）通过
  `agentOptions.reasoningEffort` 传给新建 Worker；对已存在的 Worker 不回溯生效。
- **归档**：工单区可按「进行中 / 已归档」筛选；`ticket_close` 后一次性工单自动归档，历史保留、默认列表更清爽。
- **思考过程**：面板头部「思考中…」按钮显示/隐藏 Poor Agent 的 reasoning 折叠块（默认关闭，偏好存 localStorage）。

## 可写目录与能力申请

Worker 默认只能写自己的 cwd。要写工作区之外的目录，走两条路：

- **派单时给**：`ticket_create(title="导出报表", brief="写到 D:\\exports\\report.csv", writable_roots=["D:\\exports"])`。
  目录必须已存在且是目录，否则 `ticket_create` 直接报错、不启动 Worker；`ticket_close` 时释放，重试时重新登记。
  不要给整盘（`C:\\`）或用户主目录，按需给最窄的目录。
- **运行中申请**：Worker 用 `capability_request(ticket_id, kind="writable_dir", target="D:\\exports", reason="…")`，
  或 `kind="full_access"`。提交后 Worker 本轮结束，前台出现「能力申请」卡片；点「批准」后 Host 立刻登记可写根
  （`full_access` 则把该 Worker 提升为 `danger-full-access`），再把「已授权，请继续」发回 Worker；点「拒绝」工单进
  `blocked / capability-denied`，Worker 不会继续。

只对文件工具有效：可写根放开的是 `read` / `write` / `edit`，`pwsh` / `bash` 子进程仍按会话启动时的沙箱根限制。
需要 shell 写工作区外时，把命令放到顶层会话执行（会弹前台审批），或改用 `%TEMP%` 等平台白名单目录。

> 为什么不能直接提权：Worker 子会话里的 `sandbox_permissions` 是 fail-closed 的，带 `danger-full-access` 重试只会拿到固定
> 拒绝文本，不会进审批、也不会出卡片。**不要让 Worker 重试提权**，用 `capability_request`。

## 破坏性操作护栏（v2.2.0）

删除、移动、清空、覆盖已有文件这类操作不再只靠提示词自律：

- **shell 命令**：`pwsh` / `bash` 命中 `Remove-Item`、`Clear-Content`、`Move-Item`、`Rename-Item`、`rm`、`del`、`mv`、
  `rmdir`、`unlink`、`truncate`、`git clean`、`git reset --hard`、`reg delete` 等模式 → 命令不执行，前台出现
  「破坏性操作待批准」卡片（命令、所属工单、允许一次 / 拒绝）。
- **文件工具**：Host 自带的 `write` 写**已存在**的文件会被拦下并登记待批准，`edit` 编辑已存在文件同样要批准
  （新建文件不受影响）；官方 `tool-fs` 的 `applyPatch` / `write` / `edit` 在预设里已关闭，避免从官方工具绕过。
- **放行是一次性的**：点「允许一次」只对当前 Agent 的同一个命令/路径生效，10 分钟后失效；工单回到 `running`，
  Worker 收到 `[ops_granted]`，可重试一次。点「拒绝」则工单进 `blocked / ops-denied`，Worker 需说明原因并汇报阻塞。
- **批准后直写（v2.3.0）**：批准写工作区外的文件后，由插件进程直接落盘（`fallback: 'approved-direct-write'`），
  不会再被 DSH 沙箱二次拒绝。
- 命令行识别是正则启发式，混淆写法（变量拼接、编码执行）可能绕过；真正的数据安全仍建议保持 `workspace-write`
  并配合 DSH 审批策略。
- 受控环境可用 `allowDestructiveOps: true` 关掉拦截（默认关闭）。

## 配置

bundle 行里的 `config`（一般不用手改，默认值即可用）：

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `role` | `router` / `worker` / `host` | `router` | 插件加载角色。bundle 会自动插入三行，用户不需要改 |
| `maxWorkers` | 整数 1–8 | `5` | 同时运行的 Worker 上限；超出时 `ticket_create` 直接报错 |
| `workerPreset` | 字符串 | `super-agent-worker` | 新 Worker 使用的预设 id |
| `storeDir` | 字符串 | `~/.dsh/super-agent` | 工单、记忆、日志的落盘目录（`$DSH_HOME` 存在时以其为准） |
| `wakeMergeMs` | 整数 50–60000 | `3000` | 唤醒卡片合并窗口：窗口内的多张卡片合成一条注入 |
| `wakeFastMs` | 整数 0–60000 | `800` | 单张卡片最多等这么久就注入（不超过 `wakeMergeMs`）；设 `0` 恢复「攒满窗口再发」 |
| `maxAttempts` | 整数 1–9 | `3` | 单张工单 `ticket_retry` 的次数上限 |
| `allowDestructiveOps` | 布尔 | `false` | 为 `true` 时跳过破坏性操作拦截（仅限受控环境） |
| `maxPersistentWorkers` | 整数 0–8 | `3` | 未归档的常驻（`persistent`）工单上限；超出时 `ticket_create` 直接报错 |
| `workerAgentOptions` | 对象 | — | 新 Worker 的默认启动参数：`provider`、`model`、`reasoningEffort`（`low`/`medium`/`high`/`max`）。未知字段忽略；前台下拉会覆盖 `reasoningEffort` |

> 注意：上表是**代码默认值**。随包发布的 Router 预设里显式写了 `wakeMergeMs: 5000`，
> 所以开箱状态下合并窗口是 5 秒；要改就改预设配置，改代码默认值不会影响已装好的预设。

示例（放在 bundle 配置里）：

```yaml
- id: super-agent
  name: dsh-poor-agent
  config:
    role: router
    maxWorkers: 5
    workerPreset: super-agent-worker
    wakeMergeMs: 3000
```

## 数据与存储

全部在 `storeDir`（默认 `~/.dsh/super-agent`）下：

| 文件 | 作用 |
| --- | --- |
| `state.db` | 唯一真相源：SQLite（Node 内置 `node:sqlite`，WAL，单写事务）；`journal` 表记录每次 save/import/corrupt |
| `tickets.json` | 只读导出，给看板、脚本、测试用；手工改它会被检测到并重新导入 |
| `effects.json` | 持久化副作用队列（唤醒注入）；失败按 2s/6s/18s/60s/180s 退避，5 次后标 `dead` |
| `MEMORY.md` | 共享记忆，四固定分节，上限 40 条 / 16KB |
| `wake-log.jsonl` | 每次唤醒尝试的 `ok` / `channel` / `error`，排障用 |
| `phases.jsonl` | 阶段埋点：`dispatched` / `worker_started` / `worker_ready` / `wake_queued` / `wake_delivered` |
| `approvals-log.jsonl` | 审批事件：`request` / `delegated` / `decided`，查「为什么没弹卡片」 |
| `pending-ops.json` | 待批准的破坏性操作（最近 100 条） |
| `destructive-allow.json` | 一次性放行记录（命令/路径 + Agent，10 分钟过期） |
| `host-rpc.json` | Host 状态接口注册结果，`ok: true` 表示前台数据源可用 |
| `client-log.jsonl` / `client-graph.json` | 前端登记与诊断 |

## 前台工作台

侧栏 **「Poor Agent」** 打开后：

- **左侧**：与固定 Router 会话对话，支持停止本轮、流式输出、工具调用灰行、对话记录跳转；
  「打开完整对话」可跳回标准会话界面。
- **右侧**：状态计数 + 实时工单树；点开工单可看阶段、Worker、摘要、最近汇报，并能直接打开 Worker 会话。
- **权限申请**：Router/Worker 请求工具权限时，面板顶部弹出卡片，可「允许一次」或「拒绝」；
  工单上还能单独调整 `read-only` / `workspace-write` / `danger-full-access`。
- **能力申请**：Worker 调 `capability_request` 后出现卡片（工单、类型、目标目录、原因），「批准」会立即放开对应权限并唤醒 Worker。
- **破坏性操作待批准**：待执行的删除/移动/覆盖操作列在这里，逐条「允许一次 / 拒绝」。
- **对话重试**：固定 Router 会话打不开时，聊天区会显示错误条和「重试 / 新建工作流」，不用刷新页面。
- **交付文件**：`deliver_file` 投递的图片、视频、音频、文档在这里按时间列出，可预览、播放、下载。
- **工作流**：不同主题用不同 Router 会话，聊天与工单随工作流切换。
- **共享记忆**：看板底部逐条查看与删除。
- **工单操作**：点开可看完整历史，可关闭 / 重试 / 删除记录（运行中的工单需先关闭）。
- **工单模式**：工单行有「临时 / 常驻」徽标；常驻工单带「释放」按钮，归档它（仍在运行时尽力中断）。
- **就地复用**：空闲工单的「派新任务」表单把新任务派到该 Worker 的会话上。
- **进行中 / 已归档筛选**：关闭的一次性工单进「已归档」，不再堆在活跃列表里。
- **审批过期**：30 分钟无人处理的权限卡自动取消，并释放 Worker。
- **交付记录**：看板保留最近 200 条交付记录，面板展示最近 50 条。
- **本地工作台状态**：画布存在浏览器 localStorage（`dsh.super-agent.canvas.v1`），工作流标题存在 `tickets.json` 的 `sessions` 下。

首次打开若还没绑定会话，前台会自动创建一个 Router 预设会话并绑定。

### 对话可读性

- 你的消息靠右、浅蓝气泡；Poor Agent 的消息用 Markdown 渲染（标题、列表、表格、引用、
  代码块、行内代码、加粗、链接），代码块有底色与语言标签，流式输出带闪烁光标。
- 连续的工具调用自动折叠为「⚙ 工具调用 N」一行，点开才看具体命令与参数，避免淹没结论。
- 输出有主次：结论段落保持正文大小，标题/代码/表格各自成块，长对话更容易扫读。
- 思考过程不混进正文：面板头部的「思考中…」开关展开一个可折叠、可滚动的 reasoning 块。

## 限制与取舍

- **不主动监听外部事件**：不接 GitHub / 飞书 / 定时任务，只在你发消息或被卡片唤醒时行动。
- **Worker 不能再委派**（`maxDepth: 1`）：避免一条链无限套娃。
- **单机单进程**：没有多实例协调；两台机器共享一个 `storeDir` 不在支持范围。
- **授权不是沙箱**：Mandate 只约束「主控还能不能让 Worker 继续」，真正的权限边界仍是 DSH 沙箱与权限预设。
- **Worker 不能自行提权**：`sandbox_permissions` 在子会话里 fail-closed，只能由人经 `capability_request` 授权；
  `full_access` 会直接改会话权限预设，属高影响操作，仅给可信工单。
- **破坏性护栏是启发式**：只挡显式的删除/移动/覆盖动词，混淆写法可能绕过，不替代人工复核与 DSH 审批策略。
- **审批不持久**：重启后未处理的权限申请会失效，Worker 按挂起策略处理。
- **自动归档依赖 `subagent/end` 事件**：事件缺失或 Worker 没汇报时，用 `ticket_close` 手动收尾。
- **前台是轮询的**：面板 2 秒、聊天 0.7 秒；主控本身不轮询。

## FAQ

**1. 会不会 token 花费暴涨？**
通常不会，反而更省。主控不再把几十次文件读取塞进自己的上下文，实测总 token 约为单会话的 26%。
但要注意两点：拆单本身有成本（写 brief、读汇报），单张工单的 Worker 也会独立消耗 token；
小任务上总耗时还更慢（约 1.44 倍）。**短任务别派单**，直接让 Router 做。

**2. 最多能同时跑几个 Worker？**
默认 5 个，可配 1–8（DSH subagent 每树 8 个的上限）。只有 `running` / `progress` 占工位：
`waiting`、`blocked`、`ready` 一出现就释放名额，所以「等用户回答」不会堵住其它派单。
超出上限时 `ticket_create` 会直接报错，让你先关掉不需要的工单。

**3. 任务失败了怎么办？**
Worker 报 `failed` 后，主控会收到卡片。可恢复的失败（环境抖动、命令超时、漏了一步）用 `ticket_retry`
按原 brief 重开 Worker，上限默认 3 次（`maxAttempts` 可调 1–9）；超过就新建工单。用户明确拒绝过的方案不要靠重试绕过。
Worker 忘了汇报也不会卡死：会话结束时 `subagent/end` 会自动归档。

**4. 能不能离线用？**
插件不发起任何外部网络请求，工单、记忆、日志都写在本地 `storeDir`。
但模型调用本身仍由 DSH 配置决定——完全离线需要你自己接本地模型，这不是本插件的能力。

**5. 和普通 agent 到底差在哪？**
普通 agent 是「一个会话、一段上下文、从头做到尾」；Poor Agent 是「一个主控 + N 个隔离的执行会话」。
差别不在模型，而在上下文边界：执行噪音留在 Worker 里，主控只看到结论。
代价是多一层派单/汇总的固定开销，以及你需要接受「主控不会替 Worker 预先解题」。

**6. 怎么卸载？会删我的工单吗？**
在 DSH 插件管理器里移除插件并重启即可。工单数据在 `~/.dsh/super-agent`，**卸载不会删除**；
确认不再需要时手动删掉该目录。工作树草稿画布存在浏览器 localStorage，清站点数据即可。

**7. Worker 能看到我之前的对话吗？**
不能。Worker 只拿到工单的 `brief` 和 `cwd`，看不到主控的聊天记录。所以 brief 必须自包含：
目标、范围、约束、验收标准、涉及的文件与命令。这也是 Poor Agent 能隔离上下文的原因。

**8. 它会不会自作主张乱派单？**
Router 的预设里写明了判据：多步骤、可并行、耗时、大量读写的活才派单，简单问答直接答。
如果你不希望拆，直接说「不要派单，你自己做」。每次派单都会先回你一句「已派发 T-xxx」，不会静默开工。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)，架构说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下上报，不要开公开 issue。
行为准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 许可证

[MIT](LICENSE) © 2026 RedPig-yj
