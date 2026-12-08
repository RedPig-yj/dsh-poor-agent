# Poor Agent

> Split work into tickets, run each in an isolated Worker Session in parallel, and let results flow back automatically.

English | [简体中文](README.zh-CN.md)

Poor Agent is an orchestration plugin for DeepSeek Harness (DSH). It does not write code for you — it changes
*who does the work*. A **Router** session understands the request, cuts it into tickets, and summarizes results.
Each **Ticket** is executed by its own **Worker Session**, isolated from the Router and from every other ticket,
and reports back when it is done.

After installing, the preset picker gains **"Poor Agent 主控（Router）"** and the sidebar gains a **"Poor Agent"**
workbench panel.

---

## Why Poor Agent

A single agent session does everything in one context: every file it reads, every command it runs, every failed
attempt stays in the transcript. The longer the task, the more three problems show up:

- **Context rot.** Dozens of file reads and command outputs push the actual requirement out of focus.
- **The session is occupied.** While one long task runs, you cannot ask anything else in that conversation.
- **Work queues up.** Three unrelated investigations still run one after another.

Poor Agent separates orchestration from execution:

| | One agent, serially | Poor Agent |
| --- | --- | --- |
| Router context | Soaked in execution noise | Requirements, ticket summaries, verdicts only |
| During a long task | Session is blocked | Dispatches, replies immediately, stays available |
| Multiple tasks | Queued | Up to 5 Workers in parallel by default |
| Failure handling | Retry in the same context | Retry the ticket alone (capped by `maxAttempts`, default 3) |
| Traceability | One long chat log | Per-ticket status, stage, report history, mandate |
| Deliverables | Scattered in chat | Ticket summary + `deliver_file` records |

The trade-off is real: decomposition and reporting have fixed overhead. **On small tasks Poor Agent is slower**
(median wall time about 1.44× a single session) while using far fewer tokens (about 26%). The payoff appears when
the task is long, parallelizable, and the Router does not have to solve it up front — on the long benchmark it was
slightly *faster* (0.92×). That is the positioning, not a bug.

> Numbers come from an internal headless A/B benchmark (10 runs per arm, 10/10 pass rate). Small sample:
> treat them as directional, not as an SLA.

## Features

- **Context isolation** — one Worker Session per ticket; it sees only the ticket brief, never the Router transcript.
- **Parallel execution** — 5 Workers by default, configurable from 1 to 8.
- **Event-driven wake-up** — when a Worker reports or ends, the Router receives a `[worker_report]` card and wakes up.
  No polling, no sleeping, no waiting in the Router.
- **Resumable tickets** — when a Worker reports `waiting`/`blocked`, the question reaches you; your answer goes back
  to the same Worker with `ticket_send`, without rebuilding context.
- **Durable state** — tickets live in SQLite (`state.db`) with a `tickets.json` export; they survive a DSH restart.
- **Slot accounting** — only running tickets occupy a concurrency slot; waiting, blocked, and ready tickets release it
  immediately, so "waiting for a human" never blocks new dispatches.
- **Retry with a budget** — `ticket_retry` restarts a Worker from the original brief, capped by `maxAttempts`
  (default 3); retried Workers get an `-r<n>` name so they never collide with the previous session.
- **Writable directories and capability requests** — pass `writable_roots` at dispatch time to add existing directories
  outside the workspace; a Worker that needs more access mid-task asks with `capability_request` and waits for a human.
  Escalation (`sandbox_permissions`) is fail-closed in Worker sub-sessions, so retrying it never works.
- **Destructive-operation guard** — delete/move/clear shell commands, and a `write` that overwrites an existing file, are
  blocked by default and queued behind a one-shot "Allow once" card in the workbench.
- **Reusable and resident Workers** — `ticket_reuse` hands a new task to an existing Worker session (it keeps its
  context, no new Worker is spawned); `mode: persistent` keeps a Worker on the board after its ticket closes, with a
  release action and a `maxPersistentWorkers` cap.
- **Worker reasoning effort** — the Router card's dropdown (default / low / medium / high / max) passes
  `agentOptions.reasoningEffort` to newly created Workers; `workerAgentOptions` sets the bundle-level default.
- **Mandates and review** — each ticket carries an authorization record; only a human can revoke it, and a permission
  change puts affected tickets into review before more work can be dispatched.
- **Workbench** — pinned Router chat, live ticket tree, inline approval cards, delivered files, workflow switching,
  shared memory.
- **Readable conversation** — replies render as Markdown (headings, lists, tables, quotes, code fences, inline code,
  bold, links); consecutive tool calls collapse into a single line.
- **No runtime dependencies** — storage uses Node's built-in `node:sqlite`, with an automatic JSON fallback.

- **Branch any turn (v2.3.0)** — a "branch in new session" button under every Router turn forks the session at that
  turn (`sessions.fork`), records the relation with `branch-add`, and switches to the new session.
- **Session tree (v2.3.0)** — the workbench draws the Router conversation as a tree (root / branches / turns); click a
  node to jump to that turn, right-click to annotate it, hover for the full text.
- **One status palette (v2.3.0)** — ticket dots, workflow counters and approval cards share one colour set: running
  blue, done green, archived grey, failed red, waiting-for-approval amber.
- **Reliable wake-ups (v2.2.0 / v2.3.0)** — wake cards are persisted before delivery, claimed by exactly one plugin
  instance and merged inside `wakeMergeMs` (400 ms), so a crash no longer loses them and two panels no longer inject twice.
- **No duplicate finish notices (v2.3.0)** — a settlement gate in all three realms suppresses the native
  `[Background subagent … finished]` notice once a Worker has been continued with `ticket_send`; `[worker_report]` is
  the single completion channel.
- **Self-healing storage (v2.2.0)** — a corrupted `kv.state` is restored from `tickets.json` and the damaged copy is
  kept aside; effects / approval files are quarantined instead of silently overwritten.


- **Approval gate that actually fires (v3.0.0)** — destructive shell detection moved onto `tools/pre-execute`, so
  `pwsh` / `bash` / `powershell` are covered however the host shapes `exec.args`; every decision lands in `guard.log`
  (`shell DENY` / `shell allow` / `shell OVERRIDE`).
- **Waived mode (v3.0.0)** — the "审批：开启 / 已放权" switch runs destructive commands without a card, while still
  recording every waived action in the destructive-operation record.
- **Ticket close (v3.0.0)** — the ⏹ action with a confirmation closes a running ticket and can interrupt its Worker;
  `phases.jsonl` records `ticket_closed` / `worker_stopped`.
- **Capability decisions wake the Worker (v3.0.0)** — granting or denying a capability request resumes the Worker through
  the three-tier wake path, and the decision is also written to `approval-history.json` (`kind=capability`).
- **Source diff in the approval dock (v3.0.0)** — overwrite/edit operations show a real before/after diff with `+N/-M`
  counts; shell commands that can be statically analysed (`Set-Content`, `Out-File`, `Add-Content -Value`) show a diff too,
  otherwise the target file's current content is shown.
- **One-button approval cards (v3.0.0)** — cards keep a single "审批详情" entry; the dock holds the editable command and the
  allow / allow-once / reject decisions.
- **Running indicator on workflow chips (v3.0.1)** — a workflow session or a busy workflow ticket shows a small
  rotating arc in its chip while it runs; static under `prefers-reduced-motion`.
- **Annotations in the destructive-operation record (v3.0.1)** — an annotation appears as soon as it is written, the tree
  stops jumping to the newest entry, and the editor closes on Escape, on `×`, or on a click outside it.

- **Approval cards act in place (v3.1.0)** — permission, capability and destructive-operation cards now carry
  Confirm / Deny / View details buttons. Confirm always runs the original command, and `answerOnce` keeps one card
  to a single answer, so double clicks cannot submit twice.
- **Side-by-side diff in the approval sheet (v3.1.0)** — the sheet lists the execution facts first (workflow, ticket,
  operation type, tool, file, command, time), then shows a two-column before/after diff with independent line numbers,
  red deletions and green additions. Shell commands that can be statically analysed show the target file's own diff;
  otherwise the command stays editable.
- **Readable chat rendering (v3.1.0)** — the first paragraph is emphasized, a leading 结论 / 总结 / TL;DR line becomes a
  highlighted summary block, Chinese soft line breaks merge without stray spaces, user messages render Markdown,
  and the final answer sits in a card whose copy / branch actions appear on hover.

## Requirements and compatibility

| Item | Requirement |
| --- | --- |
| DSH | Desktop / web build with `dsh.client` and Connection RPC. Minimum version: not pinned yet |
| Node | 22.5 or newer for `node:sqlite`; without it the plugin falls back to JSON storage |
| OS | Windows, macOS, Linux. Workers use PowerShell on Windows and bash elsewhere |
| Workbench | Requires the web UI; in headless mode wake-ups degrade to `agents.followup` and the panel is unavailable |
| Multiple instances | Not supported. Two DSH processes writing the same `storeDir` is out of scope |

## Installation

### From GitHub (recommended)

```powershell
# Pinned to the release commit. Requires git on PATH — the DSH desktop app does not bundle git.
dsh plugin --profile desktop add "github:RedPig-yj/dsh-poor-agent#v3.1.0"
```

**Restart DSH** afterwards (Host-side tools, the state endpoint and the presets load at startup; hot reload is not
enough), then refresh the page. The **"Poor Agent"** sidebar entry means it is live.

### From a local tarball (no git, no network)

1. Download `dsh-poor-agent-3.1.0.tgz` from the Releases page, or build it yourself with `npm pack`.
2. DSH → **Settings → Plugins** → install, and paste the **absolute** path of the `.tgz` — for example
   `C:\tmp\dsh-poor-agent-3.1.0.tgz`.
3. Restart DSH, then refresh the page.

> The plugin ships as a bundle (`dsh.bundle.patch` + `dsh.client`). Installation inserts two presets and a host row;
> you do not edit `cordis.patch.yml` by hand. There is no npm release yet — install from GitHub or from a tarball.

### From a local directory (development)

Use the plugin manager's "install local bundle" and point it at the repository root. After editing `index.js`,
`client.js`, or `cordis.patch.yml`, toggle the plugin off and on, restart DSH, then refresh the page.

### Post-install check

1. Create a session and pick the **Poor Agent 主控（Router）** preset.
2. Confirm the tool list contains `ticket_create`, `ticket_list`, `ticket_get`, `ticket_close`, `ticket_retry`,
   `ticket_send`, `deliver_file`, `memory_read`, `memory_save`.
3. Send: `Create a test ticket: write hello.txt with content "hello" in the current directory, then report.`
4. Expect an immediate "Dispatched T-xxx" reply, a child session named `worker-t-xxx`, and a summary back in the
   Router once the Worker finishes.

## Quick start

The minimal reproducible flow, in four steps:

```
1. New session → preset "Poor Agent 主控（Router）"
2. Ask for something, e.g.
   "Document the API in docs/ in English, and rewrite the install section of the README; check links in both."
3. The Router decides it is worth splitting → ticket_create ×2 → replies "Dispatched T-xxx / T-yyy" immediately
4. Two Workers run in parallel, each calling ticket_report(progress) …
   → on completion the host injects a [worker_report] card and wakes the Router
   → the Router summarizes, closes the tickets, and delivers artifacts with deliver_file
```

A typical exchange (illustrative; ticket IDs are random):

```
You    : Rewrite the README install section, and translate the docs/ API notes into English.
Router : Dispatched T-abc123xyz (README install) and T-def456uvw (API notes). I'll report when they finish.
         (turn ends — you can keep asking other things)
...
[worker_report] T-abc123xyz  README install section
status=ready stage=done
Rewrote the install section, covering npm and local-directory paths; link check passes.
...
Router : Both tickets are done. The install section is rewritten and link-checked; the English API notes are in
         docs/ and delivered with deliver_file. Want me to fold both changes into one PR?
```

### When it dispatches (and when it does not)

- Multi-step, parallelizable, long-running, read/write heavy, or context-polluting → ticket.
- A one-line question, chit-chat, a single step → answered directly, no ticket.
- If you do not want delegation, say "do it yourself, don't dispatch".

## Core concepts

| Concept | Meaning |
| --- | --- |
| **Router** | The session you talk to. It decides whether to dispatch, writes tickets, aggregates, and follows up. It does not do the heavy work. |
| **Ticket** | The record of one delegation: title, brief, status/stage, Worker session, report history, mandate. |
| **Worker** | One isolated DSH session per ticket. Sees only the brief; works, reports, ends. It cannot delegate further. |
| **Report** | A one-line status written by the Worker via `ticket_report`: `progress/waiting/blocked/ready/failed/dropped` + stage + summary. |
| **Mandate** | Answers "why is this ticket still allowed to proceed": `basis=user`, `strength=inferred`, the permission version at creation, and whether it was revoked. |
| **Workflow** | One Router session is one workflow. Separate topics so dispatches and reports do not pile into a single context. |
| **Delivery** | A file record created by `deliver_file`; previewable and downloadable from the workbench. |
| **Memory** | `MEMORY.md`: stable, cross-workflow facts (conventions / architecture decisions / common paths / pitfalls). Written only by the Router, deletable by a human. |
| **Playground** | The free-form canvas on the right of the workbench, for human note-taking only. It takes no part in execution. |

## Ticket state machine

```
         ticket_create
               │
               ▼
           running ──progress──▶ progress
               │                    │
               ├── waiting ─────────┤   (awaiting a human; releases its slot)
               ├── blocked ─────────┤   (blocked externally; releases its slot)
               ├── ready ───────────┤   (ready for review; releases its slot)
               ├── failed ──────────┤
               └── dropped ─────────┘
                        │
                        ▼
                 done / failed / dropped   (archived by ticket_close)
```

| Status | Meaning | Occupies a slot | Wakes the Router |
| --- | --- | --- | --- |
| `running` | Worker is executing | yes | — |
| `progress` | Stage progress | yes | no (too noisy) |
| `waiting` | Needs a human answer | no | yes |
| `blocked` | Blocked by an external condition | no | yes |
| `ready` | Result ready for review | no | yes |
| `done` | Reviewed and archived | no | yes |
| `failed` | Failed | no | yes |
| `dropped` | Abandoned | no | yes |

A machine-readable `stageGroup` (`queued` / `working` / `waiting` / `review` / `ended`) drives the colour dots,
slot counting, and board grouping.

One-shot (`ephemeral`) tickets are archived automatically when closed and move to the **Archived** filter. Persistent
tickets keep their row in the active list after closing, badged Resident, until you press **Release**.

## Tools

Router session:

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `ticket_create` | `title`, `brief`, `cwd?`, `mode?`, `writable_roots?` | Create a ticket and spawn its Worker; the Worker sees only the brief. `mode` is `ephemeral` (default) or `persistent`. `writable_roots` adds already-existing directories outside the workspace (missing paths fail fast) |
| `ticket_send` | `ticket_id`, `message` | Send a follow-up; an ended Worker is cold-resumed |
| `ticket_list` | `status?`, `limit?` | The board: status, stage, Worker, last update |
| `ticket_get` | `ticket_id` | Full ticket: brief, summary, last 8 reports |
| `ticket_close` | `ticket_id`, `status?`, `summary?`, `stop_worker?` | Archive with `done`/`failed`/`dropped`; one-shot tickets are auto-archived and writable roots are released |
| `ticket_retry` | `ticket_id` | Restart from the original brief; capped by `maxAttempts` (default 3); retried Workers get an `-r<n>` name |
| `ticket_reuse` | `ticket_id`, `title`, `brief` | Give a new task to an existing Worker session: same context, no new Worker, new mandate and brief |
| `deliver_file` | `path`, `caption?` | Deliver a local file to the workbench, ≤ 512 MB per file |
| `memory_read` | — | Read shared memory |
| `memory_save` | `section`, `text` | Add one entry: four fixed sections, one line ≤ 200 chars, max 40 entries |
| `write` / `edit` | `file_path`, `content`, … | Host-owned file tools: creating a file needs no approval; overwriting an existing file is blocked and queued for approval |

Worker session:

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `ticket_report` | `ticket_id`, `status`, `summary`, `stage?` | Report status and results; the Worker's only way to affect the board (keep `summary` to 2 sentences) |
| `capability_request` | `ticket_id`, `kind`, `target?`, `reason` | Ask for more access: `writable_dir` (adds a writable directory, needs `target`) or `full_access` (raises the Worker to `danger-full-access`). The turn ends until a human answers |

## Worker lifecycle, reuse, and reasoning effort

- **One-shot or resident** — `ticket_create`'s `mode` defaults to `ephemeral`: closing the ticket archives it.
  `persistent` is for long-lived collaborators — the ticket stays on the board after it is closed and leaves only when
  you press **Release**. The cap defaults to 3 resident Workers; `maxPersistentWorkers` accepts 0–8.
- **Reuse** — a ticket's expanded view has **New task**: the task goes to that ticket's Worker session (`ticket_reuse`)
  and keeps its context. The new ticket still gets its own mandate and brief.
- **Reasoning effort** — the Router card's **Worker effort** dropdown (default / low / medium / high / max) is passed to
  newly created Workers as `agentOptions.reasoningEffort`. It does not apply retroactively to Workers that already exist.
- **Archiving** — the board filters tickets by **Active / Archived**. After `ticket_close`, one-shot tickets are
  archived automatically: the history is kept and the default list stays clean.
- **Reasoning display** — the **Reasoning** button in the panel header shows or hides Poor Agent's collapsible reasoning
  blocks (off by default; the preference lives in localStorage).

## Writable directories and capability requests

A Worker can write only inside its own cwd by default. Two ways to reach further:

- **At dispatch time** — `ticket_create(title="export", brief="write D:\\exports\\report.csv", writable_roots=["D:\\exports"])`.
  Each path must exist and be a directory, otherwise `ticket_create` fails before a Worker starts; the root is released on
  `ticket_close` and re-registered on retry. Pass the narrowest directory — never a whole drive or the home folder.
- **Mid-task** — the Worker calls `capability_request(ticket_id, kind="writable_dir", target="D:\\exports", reason="…")`
  or `kind="full_access"`. Its turn ends and the workbench shows a capability card; **Approve** registers the writable root
  (or raises that Worker session to `danger-full-access`) and sends "granted, continue" back to the Worker; **Deny** moves
  the ticket to `blocked / capability-denied`.

Writable roots only cover file tools (`read` / `write` / `edit`). `pwsh` / `bash` subprocesses stay bound by the sandbox
roots the session started with — for shell writes outside the workspace, run the command in the top-level session (it goes
through the approval UI) or use a platform temp directory.

> Why not just escalate: `sandbox_permissions` is fail-closed inside a Worker sub-session — retrying with
> `danger-full-access` only returns a fixed refusal and never reaches the approval bridge. Use `capability_request`.

## Destructive-operation guard (v2.2.0)

Deleting, moving, clearing, or overwriting existing files no longer relies on prompt discipline alone:

- **Shell commands** — `pwsh` / `bash` matching `Remove-Item`, `Clear-Content`, `Move-Item`, `Rename-Item`, `rm`, `del`,
  `mv`, `rmdir`, `unlink`, `truncate`, `git clean`, `git reset --hard`, `reg delete` and friends are refused; the workbench
  shows a **destructive operation pending approval** card (command, ticket, Allow once / Deny).
- **File tools** — the Host-owned `write` refuses to overwrite an existing file and `edit` refuses to touch one at all
  (creating is unaffected); the official `tool-fs` `applyPatch` / `write` / `edit` are switched off in the preset so
  nothing slips past it.
- **One-shot approval** — Allow once applies to the same command/path for that agent only, expires after 10 minutes, and is
  consumed on first use. The ticket returns to `running` and the Worker receives `[ops_granted]` and may retry once;
  Deny moves it to `blocked / ops-denied`.
- **Approved writes land (v2.3.0)** — clicking Allow once for a path outside the workspace now writes it from the
  plugin process (`fallback: 'approved-direct-write'`) instead of being refused a second time by the DSH sandbox; the
  `ctx.fs.resolve` shape bug (its `{ targetKey, displayPath }` result was concatenated as a string) is fixed too.
- The command detection is a regex heuristic (obfuscated forms can slip through); keep `workspace-write` and DSH approval
  policies for real data safety.
- Controlled environments can set `allowDestructiveOps: true` to skip the guard (default `false`).

## Configuration

The `config` block on the bundle row (defaults are usually fine):

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `role` | `router` / `worker` / `host` | `router` | Which half to load. The bundle inserts all three; users normally do not touch this |
| `maxWorkers` | integer 1–8 | `5` | Concurrent Worker limit; `ticket_create` fails fast when exceeded |
| `workerPreset` | string | `poor-agent-worker` | Preset id used for new Workers |
| `storeDir` | string | `~/.dsh/poor-agent` | Where tickets, memory, and logs live (`$DSH_HOME` wins when set) |
| `wakeMergeMs` | integer 50–60000 | `3000` | Wake-card merge window; cards raised inside it are injected as one message |
| `wakeFastMs` | integer 0–60000 | `800` | How long a single card waits at most before injection (never above `wakeMergeMs`); `0` restores plain window batching |
| `maxAttempts` | integer 1–9 | `3` | Per-ticket cap on `ticket_retry` |
| `allowDestructiveOps` | boolean | `false` | Skip the destructive-operation guard (controlled environments only) |
| `maxPersistentWorkers` | integer 0–8 | `3` | Cap on resident (`persistent`) tickets that are not archived; `ticket_create` fails fast when exceeded |
| `workerAgentOptions` | object | — | Default start options for new Workers: `provider`, `model`, `reasoningEffort` (`low`/`medium`/`high`/`max`). Unknown keys are ignored; the workbench dropdown overrides `reasoningEffort` |

> Note: the table lists **code defaults**. The Router preset shipped in the bundle sets
> `wakeMergeMs: 5000` explicitly, so out of the box the merge window is 5 seconds — edit the
> preset to change it; changing the code default does not affect an installed preset.

Example:

```yaml
- id: poor-agent
  name: dsh-poor-agent
  config:
    role: router
    maxWorkers: 5
    workerPreset: poor-agent-worker
    wakeMergeMs: 3000
```

## Data and storage

Everything under `storeDir` (default `~/.dsh/poor-agent`):

| File | Purpose |
| --- | --- |
| `state.db` | Source of truth: SQLite via `node:sqlite` (WAL, single-writer transactions); a `journal` table records each save/import/corrupt event |
| `tickets.json` | Read-only export for the board, scripts, and tests; external edits are detected and re-imported |
| `effects.json` | Durable side-effect queue (wake injection); retries back off 2s/6s/18s/60s/180s, then marks the item `dead` |
| `MEMORY.md` | Shared memory: four fixed sections, max 40 entries / 16 KB |
| `wake-log.jsonl` | One line per wake attempt with `ok` / `channel` / `error` |
| `phases.jsonl` | Stage timings: `dispatched` / `worker_started` / `worker_ready` / `wake_queued` / `wake_delivered` |
| `approvals-log.jsonl` | Approval events: `request` / `delegated` / `decided` |
| `pending-ops.json` | Destructive operations waiting for approval (latest 100) |
| `destructive-allow.json` | One-shot allow entries (command/path + agent, 10-minute expiry) |
| `host-rpc.json` | Host state endpoint registration; `ok: true` means the workbench has data |
| `client-log.jsonl`, `client-graph.json` | Client registration and diagnostics |

## The workbench

Open **"Poor Agent"** in the sidebar:

- **Left** — chat with the pinned Router session: stop the current turn, streaming output, tool calls as grey lines,
  jump-to-turn timeline, and "open full conversation".
- **Right** — status counters and a live ticket tree. Open a ticket for its stage, Worker, summary, recent reports,
  and a link into the Worker session itself.
- **Approvals** — tool permission requests from the Router or a Worker appear as cards; allow once or deny.
  Per-ticket permission (`read-only` / `workspace-write` / `danger-full-access`) can also be changed there.
- **Capability requests** — a Worker's `capability_request` shows as a card (ticket, kind, target directory, reason);
  approving it grants the access immediately and wakes the Worker.
- **Destructive operations** — pending deletes, moves, and overwrites are listed with Allow once / Deny.
- **Chat retry** — if the pinned Router session fails to open, the chat shows an error bar with Retry / New workflow instead
  of requiring a page refresh.
- **Deliveries** — files sent with `deliver_file` are listed chronologically with preview/play/download.
- **Workflows** — separate Router sessions per topic; chat and tickets follow the selected workflow.
- **Shared memory** — view and delete entries at the bottom of the board.
- **Ticket actions** — open a ticket for its full history, then close, retry, or delete the record (running tickets must be closed first).
- **Ticket modes** — a badge marks one-shot vs resident; resident tickets have a **Release** button that archives them
  (and interrupts a Worker that is still running).
- **Reuse from the board** — an idle ticket's **New task** form dispatches a new ticket onto that Worker's session.
- **Active / Archived filter** — closed one-shot tickets move to the archived view instead of piling up on the board.
- **Approval expiry** — unanswered permission cards are cancelled after 30 minutes and the Worker is released.
- **Delivery history** — the board keeps the latest 200 delivery records and shows the latest 50.
- **Local-only workbench state** — the canvas lives in browser localStorage (`dsh.poor-agent.canvas.v1`); workflow titles live under `sessions` in `tickets.json`.

On first open, if no session is bound yet, the workbench creates and binds a Router-preset session automatically.

### Conversation readability

- Your messages sit on the right in a light-blue bubble; Poor Agent replies render as Markdown (headings, lists,
  tables, quotes, code fences, inline code, bold, links). Code blocks get a background and a language label, and
  streaming output shows a blinking cursor.
- Consecutive tool calls collapse into one "⚙ tool calls N" row; expand it to see the commands and arguments, so they
  do not bury the conclusion.
- Output has hierarchy: conclusion paragraphs keep body size, while headings, code, and tables each get their own
  block, which makes long conversations easier to scan.
- Reasoning stays out of the reply: the header's **Reasoning** toggle reveals a collapsible, scrollable block instead of
  mixing the model's thinking into the answer.

## Limitations

- **No external event sources.** No GitHub, Feishu, or cron triggers; it acts when you speak or when a card wakes it.
- **Workers cannot delegate** (`maxDepth: 1`), which keeps the tree one level deep by design.
- **Single machine, single process.** No multi-instance coordination; a shared `storeDir` across machines is unsupported.
- **A mandate is not a sandbox.** It governs whether the Router may push a ticket further, not what a Worker can touch.
  The real boundary is DSH's sandbox and permission presets.
- **Workers cannot escalate on their own.** `sandbox_permissions` is fail-closed in a sub-session; a human grants access
  through `capability_request`. `full_access` raises the session permission preset outright, so reserve it for trusted tickets.
- **The destructive guard is heuristic.** It blocks explicit delete/move/overwrite verbs; obfuscated forms can slip through,
  so it does not replace human review or DSH approval policies.
- **Approvals are not durable.** Pending requests lapse after a restart; the Worker follows its suspended policy.
- **Auto-archive relies on `subagent/end`.** If the event is missing or the Worker never reports, close the ticket manually.
- **The workbench polls** (2s panel, 0.7s chat). The Router itself never polls.

## FAQ

**1. Will this blow up my token bill?**
Usually the opposite. The Router no longer carries dozens of file reads, and total tokens came out around 26% of a
single-session run. Two caveats: decomposition has a cost (writing briefs, reading reports), and each Worker spends
its own tokens. Small tasks are also slower in wall time (about 1.44×). **Do not dispatch short tasks.**

**2. How many Workers can run at once?**
5 by default, configurable 1–8 (DSH allows 8 subagents per tree). Only `running` and `progress` occupy a slot;
`waiting`, `blocked`, and `ready` release it immediately, so a pending human answer never blocks new work.
Exceeding the limit makes `ticket_create` fail with an explicit message.

**3. What happens when a ticket fails?**
The Router gets a card. For recoverable failures (flaky environment, timeout, a missing step) use `ticket_retry`,
which restarts the Worker from the original brief — capped by `maxAttempts` (default 3); beyond that, open a new ticket.
Never retry to bypass a decision the user already rejected. If a Worker forgets to report, `subagent/end` archives
the ticket anyway.

**4. Does it work offline?**
The plugin makes no outbound network requests; tickets, memory, and logs stay in the local `storeDir`.
Model calls are still whatever DSH is configured to use — fully offline operation requires your own local model,
which is outside this plugin's scope.

**5. How is this different from a normal agent?**
A normal agent is one session, one context, start to finish. Poor Agent is one Router plus N isolated execution
sessions. The difference is not the model but where context boundaries sit: execution noise stays in the Worker,
and the Router only sees conclusions. The costs are the dispatch/summary overhead and the fact that the Router
deliberately does not pre-solve the task.

**6. How do I uninstall it, and will my tickets be deleted?**
Remove the plugin in the DSH plugin manager and restart. Ticket data lives in `~/.dsh/poor-agent` and is **not**
deleted by uninstalling; remove that directory yourself once you are sure. The playground canvas is stored in
browser localStorage — clear site data to drop it.

**7. Can a Worker see my earlier conversation?**
No. A Worker receives only the ticket's `brief` and `cwd`. That is exactly what makes context isolation possible,
and why the brief must be self-contained: goal, scope, constraints, acceptance criteria, relevant files and commands.

**8. Will it dispatch tickets on its own?**
The Router preset defines the rule: multi-step, parallelizable, long, or read/write-heavy work gets a ticket;
quick questions are answered directly. If you do not want delegation, say "do it yourself, don't dispatch".
Every dispatch is announced ("Dispatched T-xxx") before the Router yields the turn.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md); architecture notes live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). For security issues, follow [SECURITY.md](SECURITY.md) and report privately —
do not open a public issue. This project follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © 2026 RedPig-yj
