/** DSH Poor Agent 前台：固定 Router 会话的对话界面 + 实时任务面板。 */
window.__ModuleLoader__.load({
  id: 'dsh-poor-agent',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    const NS = 'super-agent'
    const PANEL_ID = 'super-agent'
    const RPC_ENDPOINT = 'dsh-poor-agent/state'
    const BOARD_POLL_MS = 2000
    const CHAT_POLL_MS = 700
    const STORAGE_KEY = 'dsh.super-agent.router-session'
    const MAX_ROWS = 260

    const DICT = {
      zh: {
        title: 'Poor Agent',
        'chat.placeholder': '把任务交给前台，它会派给 Worker 并汇总结果…（Enter 发送，Shift+Enter 换行）',
        'chat.send': '发送',
        'chat.stop': '停止本轮',
        'chat.thinking': '思考中…',
        'chat.thinkingToggle': '显示思考过程',
        'chat.thinkingHint': '显示/隐藏 Poor Agent 的思考过程',
        'chat.reasoning': '思考过程',
        'chat.you': '你',
        'chat.tools': '工具调用',
        'chat.empty': '还没有对话。直接输入任务，前台会拆解、派给 Worker，并把结果总结回来。',
        'chat.openFull': '打开完整对话',
        'chat.starting': '正在准备前台会话…',
        'chat.retry': '重试',
        'chat.running': '运行中',
        'chat.idle': '空闲',
        'chat.attach': '添加文件',
        'chat.uploading': '上传中…',
        'chat.drop': '松开以添加文件',
        'chat.fileOnly': '仅附件',
        'chat.staged': '待发送',
        'chat.retry': '重试',
        'chat.recreate': '新建工作流',
        'chat.branch': '在新对话中分支',
        'chat.branchUnavailable': '仅可从已完成轮次的最后一条消息分支',
        'chat.branchFailed': '创建分支失败',
        'tree.title': '会话树',
        'tree.root': '当前工作流',
        'tree.turns': '轮次',
        'tree.branches': '分支会话',
        'tree.empty': '暂无分支会话',
        'tree.current': '当前',
        'tree.close': '收起会话树',
        'tree.annotate': '注释',
        'tree.annotateHint': '单击节点跳转；右键节点或连线写注释。注释只作草稿，不影响定位。',
        'tree.reset': '清除注释',
        'files.title': 'Poor Agent 交付的文件',
        'files.capsule': '交付文件',
        'files.close': '收起',
        'files.preview': '预览',
        'files.hide': '收起预览',
        'files.loading': '加载中…',
        'files.previewFailed': '预览加载失败，请下载查看',
        'files.previewUnavailable': '该类型暂不支持预览，请下载查看',
        'files.empty': '还没有交付文件',
        'files.download': '下载',
        'files.open': '打开',
        'files.path': '路径',
        'files.remove': '移除',
        'files.uploadFailed': '上传失败',
        'files.tooLarge': '文件过大（单文件上限 512MB）',
        'files.back': '返回',
        'files.deleteFile': '从交付区删除',
        'files.deleteGroup': '删除该工作流在交付区的文件',
        'files.deleteConfirm': '从交付区删除这个文件记录？原文件仍保留在磁盘和原会话里。',
        'files.deleteGroupConfirm': '从交付区删除该工作流的全部文件记录？工作流本身和磁盘上的原文件都会保留。',
        'files.legacyGroup': '未归属（旧记录）',
        'board.title': '任务面板',
        'board.router': '固定 Router 会话',
        'board.routerUnbound': '尚未绑定',
        'board.bind': '绑定',
        'board.open': '打开',
        'board.empty': '暂无工单。派单后，这里会实时显示工单和 Worker 状态。',
        'board.updated': '更新',
        'board.refresh': '刷新',
        'stat.running': '进行中',
        'stat.waiting': '等人工',
        'stat.blocked': '阻塞',
        'stat.ready': '待验收',
        'stat.done': '已完成',
        'stat.failed': '失败',
        'ticket.openWorker': '打开 Worker 会话',
        'ticket.worker': 'Worker',
        'ticket.stage': '阶段',
        'ticket.reports': '最近汇报',
        'ticket.delete': '删除工单',
'ticket.deleteConfirm': '删除这张工单？只从看板移除记录，Worker 会话本身不会被断开。',
'ticket.deleteBlocked': 'Worker 仍在运行，先关闭工单再删除。',
        'ticket.deleteFailed': '删除失败',
        'ticket.retry': '重试',
        'ticket.retryConfirm': '用原任务说明重新启动一个 Worker？',
        'mandate.pending': '授权有效',
        'mandate.revoked': '授权已撤销',
        'mandate.review': '权限变更，待复核',
        'mandate.explicit': '显式',
        'mandate.inferred': '推断',
        'mandate.revoke': '撤销授权',
        'mandate.revokeConfirm': '撤销这张工单的授权？撤销后主控不能再给该工单续派或重试。',
        'mandate.missing': '授权：未记录（旧工单）',
        'mandate.confirm': '确认继续',
        'group.queued': '排队',
        'group.working': '进行中',
        'group.waiting': '等人工',
        'group.review': '待验收',
        'group.ended': '已结束',
        'approvals.title': '权限申请',
        'approvals.allow': '允许一次',
        'approvals.reject': '拒绝',
        'approvals.reason': '原因',
        'approvals.scope.router': 'Router',
        'capability.title': '能力申请',
        'capability.grant': '批准',
        'capability.deny': '拒绝',
        'capability.writableDir': '可写目录',
        'capability.fullAccess': '完全访问',
        'ops.title': '破坏性操作待批准',
        'ops.allow': '允许一次',
        'ops.deny': '拒绝',
        'ops.kindShell': '删除/移动命令',
        'ops.kindOverwrite': '覆盖已有文件',
        'preset.router': 'Router 权限',
        'preset.worker': '本 Worker 权限',
        'error.action': '操作失败',
        'status.allowed-once': '已批准',
        'status.rejected': '已拒绝',
        'status.cancelled': '已取消',
        'canvas.title': '工作树草稿',
        'canvas.select': '选择',
        'canvas.rect': '矩形',
        'canvas.square': '正方形',
        'canvas.circle': '圆形',
        'canvas.ellipse': '椭圆',
        'canvas.diamond': '菱形',
        'canvas.line': '直线',
        'canvas.curve': '曲线',
        'canvas.size': '大小',
        'canvas.remove': '删除选中',
        'canvas.clear': '清空',
        'canvas.clearConfirm': '清空整块草稿画布？此操作不可撤销。',
        'canvas.pickTarget': '再点一个图形完成连接（Esc 取消）',
        'canvas.hint': '双击图形/连线编辑文字；选择模式下拖动移位，拖右下角小方块缩放；Delete 删除选中。草稿只保存在本浏览器。',
        'error.load': '读取状态失败',
        'error.noSession': '前台会话尚未就绪',
'workflow.label': '工作流',
        'workflow.new': '新建',
        'workflow.rename': '改名',
'workflow.namePrompt': '给这个工作流起个名字（最多 60 字）',
        'workflow.dblHint': '双击改名',
        'workflow.expand': '展开全部',
        'workflow.collapse': '收起',
'workflow.delete': '删除工作流',
        'workflow.deleteConfirm': '删除这个工作流？',
'workflow.deleteTickets': '它的工单记录也会一并移除，Worker 会话本身保留。',
        'workflow.untitled': '未命名工作流',
        'workflow.all': '全部',
        'workflow.allHint': '汇总所有工作流的工单',
        'workflow.statsRunning': '运',
        'workflow.statsWaiting': '待',
        'workflow.statsTotal': '共',
        'board.tickets': '工单',
        'board.filterActive': '进行中',
        'board.filterArchived': '已归档',
        'preset.workerEffort': 'Worker 推理强度',
        'preset.effortDefault': '默认',
        'preset.effortLow': '低',
        'preset.effortMedium': '中',
        'preset.effortHigh': '高',
        'preset.effortMax': '最高',
        'ticket.modeEphemeral': '临时',
        'ticket.modePersistent': '常驻',
        'ticket.release': '释放',
        'ticket.releaseConfirm': '释放这个 Worker？仍会保留它的工单记录，只是从活跃列表移走。',
        'ticket.reuse': '派新任务',
        'ticket.reuseConfirm': '派给这个 Worker',
        'ticket.reuseCancel': '取消',
        'ticket.reuseTitle': '新任务标题',
        'ticket.reuseBrief': '新任务说明（Worker 已有旧上下文，仍要写清目标与验收）',
        'ticket.reuseDispatched': '已派发',
        'ticket.archived': '已归档',
        'memory.title': '共享记忆',
        'memory.expand': '展开',
        'memory.collapse': '收起',
'memory.empty': '暂无共享记忆。稳定、已验证的结论会让 Router 用 memory_save 记录到这里。',
'memory.hint': '只记录稳定、可复用的事实；不对就删除。',
        'memory.delete': '删除',
        'status.running': '运行中',
        'status.progress': '进行中',
        'status.waiting': '等人工',
        'status.blocked': '阻塞',
        'status.ready': '待验收',
        'status.done': '完成',
        'status.failed': '失败',
        'status.dropped': '放弃',
        'status.review': '待复核',
        'status.released': '已放行',
        'status.revoked': '已撤销',
        'status.reviewed': '已复核',
        'status.pending': '待处理',
      },
      en: {
        title: 'Poor Agent',
        'chat.placeholder': '把任务交给前台，它会派给 Worker 并汇总结果…（Enter 发送，Shift+Enter 换行）',
        'chat.send': 'Send',
        'chat.stop': 'Stop turn',
        'chat.thinking': 'Reasoning…',
        'chat.thinkingToggle': 'Show thinking process',
        'chat.thinkingHint': 'Show or hide Poor Agent reasoning',
        'chat.reasoning': 'Reasoning',
        'chat.you': 'You',
        'chat.tools': 'tool calls',
        'chat.empty': 'No conversation yet. Type a task; the front desk decomposes it, dispatches workers and reports back.',
        'chat.openFull': 'Open full conversation',
        'chat.starting': '正在准备前台会话…',
        'chat.retry': 'Retry',
        'chat.running': 'Running',
        'chat.idle': 'Idle',
        'chat.attach': 'Add files',
        'chat.uploading': '上传中…',
        'chat.drop': 'Drop to attach files',
        'chat.fileOnly': 'Files only',
        'chat.staged': 'Pending',
        'chat.recreate': 'New workflow',
        'chat.branch': 'Branch in new conversation',
        'chat.branchUnavailable': 'Branch is available from a completed turn\'s last message only',
        'chat.branchFailed': 'Failed to branch',
        'tree.title': 'Session tree',
        'tree.root': 'Current workflow',
        'tree.turns': 'Turns',
        'tree.branches': 'Branches',
        'tree.empty': 'No branches yet',
        'tree.current': 'current',
        'tree.close': 'Close session tree',
        'tree.annotate': 'Note',
        'tree.annotateHint': 'Click a node to jump; right-click a node or line to write a note. Notes are drafts and never change where clicks jump to.',
        'tree.reset': 'Clear notes',
        'files.title': 'Files delivered by Poor Agent',
        'files.capsule': 'Files',
        'files.close': 'Close',
        'files.preview': 'Preview',
        'files.hide': 'Hide preview',
        'files.loading': '加载中…',
        'files.previewFailed': 'Preview failed to load; download instead',
        'files.previewUnavailable': 'This file type cannot be previewed; download instead',
        'files.empty': 'No delivered files yet',
        'files.download': 'Download',
        'files.open': 'Open',
        'files.path': 'Path',
        'files.remove': 'Remove',
        'files.uploadFailed': 'Upload failed',
        'files.tooLarge': 'File too large (512MB per file)',
        'files.back': 'Back',
        'files.deleteFile': 'Remove from deliveries',
        'files.deleteGroup': 'Remove this workflow from deliveries',
        'files.deleteConfirm': 'Remove this file from the delivery panel? The original file stays on disk and in its session.',
        'files.deleteGroupConfirm': 'Remove all files of this workflow from the delivery panel? The workflow and the original files keep existing.',
        'files.legacyGroup': 'Unassigned (legacy)',
        'board.title': 'Task board',
        'board.router': 'Pinned Router session',
        'board.routerUnbound': 'Not bound',
        'board.bind': 'Bind',
        'board.open': 'Open',
        'board.empty': 'No tickets yet. Dispatched work appears here with live worker status.',
        'board.updated': 'Updated',
        'board.refresh': 'Refresh',
        'stat.running': 'Running',
        'stat.waiting': 'Waiting',
        'stat.blocked': 'Blocked',
        'stat.ready': 'Ready',
        'stat.done': 'Done',
        'stat.failed': 'Failed',
        'ticket.openWorker': 'Open worker session',
        'ticket.worker': 'Worker',
        'ticket.stage': 'Stage',
        'ticket.reports': 'Recent reports',
        'ticket.delete': 'Delete ticket',
        'ticket.deleteConfirm': 'Delete this ticket? It only removes the board record; the worker session is left untouched.',
        'ticket.deleteBlocked': 'Worker is still running; close the ticket before deleting',
        'ticket.deleteFailed': 'Delete failed',
        'ticket.retry': 'Retry',
        'ticket.retryConfirm': 'Restart a worker with the same brief?',
        'mandate.pending': 'Mandate active',
        'mandate.revoked': 'Mandate revoked',
        'mandate.review': 'Policy changed · review needed',
        'mandate.explicit': 'explicit',
        'mandate.inferred': 'inferred',
        'mandate.revoke': 'Revoke mandate',
        'mandate.revokeConfirm': 'Revoke this ticket mandate? The router will no longer be able to resume or retry it.',
        'mandate.missing': 'Mandate: not recorded (legacy ticket)',
        'mandate.confirm': 'Confirm continue',
        'group.queued': 'Queued',
        'group.working': 'Working',
        'group.waiting': 'Waiting',
        'group.review': 'Review',
        'group.ended': 'Ended',
        'approvals.title': 'Permission requests',
        'approvals.allow': 'Allow once',
        'approvals.reject': 'Reject',
        'approvals.reason': 'Reason',
        'approvals.scope.router': 'Router',
        'capability.title': 'Capability requests',
        'capability.grant': 'Grant',
        'capability.deny': 'Deny',
        'capability.writableDir': 'Writable folder',
        'capability.fullAccess': 'Full access',
        'ops.title': 'Destructive operation awaiting approval',
        'ops.allow': 'Allow once',
        'ops.deny': 'Deny',
        'ops.kindShell': 'Delete/move command',
        'ops.kindOverwrite': 'Overwrite existing file',
        'preset.router': 'Router permissions',
        'preset.worker': 'This worker',
        'error.action': 'Action failed',
        'status.allowed-once': 'Allowed',
        'status.rejected': 'Rejected',
        'status.cancelled': 'Cancelled',
        'canvas.title': 'Work-tree scratchpad',
        'canvas.select': 'Select',
        'canvas.rect': 'Rect',
        'canvas.square': 'Square',
        'canvas.circle': 'Circle',
        'canvas.ellipse': 'Ellipse',
        'canvas.diamond': 'Diamond',
        'canvas.line': 'Line',
        'canvas.curve': 'Curve',
        'canvas.size': 'Size',
        'canvas.remove': 'Delete selected',
        'canvas.clear': 'Clear',
        'canvas.clearConfirm': 'Clear the whole scratchpad? This cannot be undone.',
        'canvas.pickTarget': 'Click another shape to finish the connection (Esc cancels)',
        'canvas.hint': 'Double-click a shape or connector to edit its text; drag to move, drag the corner handle to resize; Delete removes the selection. The scratchpad is stored only in this browser.',
        'error.load': 'Failed to load state',
        'error.noSession': 'Front desk session is not ready',
        'workflow.label': 'Workflow',
        'workflow.new': 'New',
        'workflow.rename': 'Rename',
        'workflow.namePrompt': 'Name this workflow (max 60 chars)',
        'workflow.dblHint': 'Double-click to rename',
        'workflow.expand': 'Show all',
        'workflow.collapse': 'Collapse',
        'workflow.delete': 'Delete workflow',
        'workflow.deleteConfirm': 'Delete this workflow?',
        'workflow.deleteTickets': 'Its ticket records are removed too; worker sessions are kept.',
        'workflow.untitled': 'Untitled workflow',
        'workflow.all': 'All',
        'workflow.allHint': 'Every workflow at a glance',
        'workflow.statsRunning': 'R',
        'workflow.statsWaiting': 'W',
        'workflow.statsTotal': 'Total',
        'board.tickets': 'Tickets',
        'board.filterActive': 'Active',
        'board.filterArchived': 'Archived',
        'preset.workerEffort': 'Worker effort',
        'preset.effortDefault': 'Default',
        'preset.effortLow': 'Low',
        'preset.effortMedium': 'Medium',
        'preset.effortHigh': 'High',
        'preset.effortMax': 'Max',
        'ticket.modeEphemeral': 'one-shot',
        'ticket.modePersistent': 'resident',
        'ticket.release': 'Release',
        'ticket.releaseConfirm': 'Release this worker? Its ticket records stay; it only leaves the active list.',
        'ticket.reuse': 'New task',
        'ticket.reuseConfirm': 'Dispatch',
        'ticket.reuseCancel': 'Cancel',
        'ticket.reuseTitle': 'New task title',
        'ticket.reuseBrief': 'New task brief (the worker keeps its old context; still state goal and acceptance)',
        'ticket.reuseDispatched': 'Dispatched',
        'ticket.archived': 'archived',
        'workflow.statsWaiting': 'W',
        'memory.title': 'Shared memory',
        'memory.expand': 'Expand',
        'memory.collapse': 'Collapse',
        'memory.empty': 'No shared memory yet. Stable, verified conclusions are saved here by the Router via memory_save.',
        'memory.hint': 'Only stable, reusable facts; delete anything wrong.',
        'memory.delete': 'Delete',
        'status.running': 'Running',
        'status.progress': 'In progress',
        'status.waiting': 'Waiting',
        'status.blocked': 'Blocked',
        'status.ready': 'Ready',
        'status.done': 'Done',
        'status.failed': 'Failed',
        'status.dropped': 'Dropped',
        'status.review': 'Needs review',
        'status.released': 'Released',
        'status.revoked': 'Revoked',
        'status.reviewed': 'Reviewed',
        'status.pending': 'Pending',
      },
    }

    // 统一状态色：进行中蓝 / 已完成绿 / 已归档灰 / 报错失败红 / 待审批黄。
    // 工单区、工作流统计、审批卡与能力申请卡全部从这里取色，避免两处口径漂移。
    const DOT = {
      active: 'var(--dsw-alias-state-info, #3b82f6)',
      done: 'var(--dsw-alias-state-success, #15803d)',
      archived: 'var(--dsw-alias-label-secondary, #6b7280)',
      failed: 'var(--dsw-alias-state-danger, #dc2626)',
      pending: 'var(--dsw-alias-state-warning, #d97706)',
    }
    const STATUS_TONE = {
      running: DOT.active,
      progress: DOT.active,
      waiting: DOT.pending,
      blocked: DOT.pending,
      ready: DOT.done,
      done: DOT.done,
      failed: DOT.failed,
      dropped: DOT.archived,
    }
    const STATUS_RANK = { running: 0, progress: 1, waiting: 2, blocked: 3, ready: 4, done: 5, failed: 6, dropped: 7 }
    const GROUP_TONE = {
      queued: DOT.active,
      working: DOT.active,
      waiting: DOT.pending,
      review: DOT.done,
      ended: DOT.archived,
    }
    function ticketDot(ticket) {
      if (!ticket) return DOT.archived
      if (ticket.status === 'failed') return DOT.failed
      if (ticket.archivedAt) return DOT.archived
      const byStatus = STATUS_TONE[ticket.status]
      if (byStatus) return byStatus
      return GROUP_TONE[ticket.stageGroup] ?? DOT.archived
    }

    function makeT(ctx) {
      const locale = ctx.locale
      if (locale && typeof locale.register === 'function' && typeof locale.bind === 'function') {
        try { locale.register(NS, DICT) } catch { /* 已注册或服务不兼容时退回内置词典 */ }
        const bound = locale.bind(NS)
        return (key) => {
          try {
            const value = bound(key)
            if (typeof value === 'string') return value
          } catch { /* fallthrough */ }
          return DICT.zh[key] ?? key
        }
      }
      return (key) => DICT.zh[key] ?? key
    }

    function fmtTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    /** 年月日 + 时分：交付面板里文件需要完整日期。 */
    function fmtDateTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function blocksText(content) {
      if (!Array.isArray(content)) return ''
      return content.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text).join('\n').trim()
    }

    /** 用户消息里的附件块：文件显示名字，图片显示「图片」。 */
    function filesOf(content) {
      if (!Array.isArray(content)) return []
      const names = []
      for (const part of content) {
        if (!part) continue
        if (part.type === 'file') {
          const name = part.attachment && typeof part.attachment.name === 'string' ? part.attachment.name : 'file'
          names.push(name)
        } else if (part.type === 'image') {
          const name = part.attachment && typeof part.attachment.name === 'string' ? part.attachment.name : 'image'
          names.push(name)
        }
      }
      return names
    }

    function shortArgs(raw) {
      if (typeof raw !== 'string' || !raw.trim()) return ''
      try {
        const value = JSON.parse(raw)
        return Object.entries(value).slice(0, 3)
          .map(([key, item]) => `${key}=${typeof item === 'string' ? item.slice(0, 60) : JSON.stringify(item).slice(0, 60)}`)
          .join(', ')
      } catch {
        return raw.slice(0, 80)
      }
    }

    /** 把会话事件窗口折成前台可读的聊天行。 */
    function readChat(entries) {
      const rows = []
      const live = new Map()
      const liveThinking = new Map()
      for (const entry of entries) {
        if (!entry || !entry.event) continue
        const event = entry.event
        const type = event.type
        const seq = typeof event.seq === 'number' ? event.seq : undefined
        if (type === 'user/message') {
          if (event.data?.source?.kind !== 'user') continue
          const text = blocksText(event.data?.content)
          const names = filesOf(event.data?.content)
          const full = [text, ...names.map((name) => `📎 ${name}`)].filter(Boolean).join('\n')
          if (full) rows.push({ kind: 'user', text: full, time: event.time, seq })
        } else if (type === 'assistant/message') {
          const content = event.data?.message?.content
          const text = Array.isArray(content)
            ? content.filter((part) => part?.type === 'text' && typeof part.text === 'string')
              .map((part) => part.text).join('\n').trim()
            : ''
          const thinking = Array.isArray(content)
            ? content.filter((part) => (part?.type === 'reasoning' || part?.type === 'thinking') && typeof part.text === 'string')
              .map((part) => part.text).join('\n').trim()
            : ''
          if (text || thinking) rows.push({ kind: 'assistant', text, thinking, time: event.time, seq })
        } else if (type === 'tool/call') {
          rows.push({
            kind: 'tool',
            name: String(event.data?.name ?? 'tool'),
            args: shortArgs(event.data?.arguments),
            time: event.time,
          })
        } else if (type === 'assistant/live-chunk') {
          const chunk = event.data?.chunk
          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
            const attempt = String(event.data?.attemptId ?? 'live')
            live.set(attempt, (live.get(attempt) ?? '') + chunk.text)
          }
          if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') {
            const attempt = String(event.data?.attemptId ?? 'live')
            liveThinking.set(attempt, (liveThinking.get(attempt) ?? '') + chunk.text)
          }
        }
      }
      const liveText = [...live.values()].join('').trim()
      const liveReasoning = [...liveThinking.values()].join('').trim()
      if (liveText || liveReasoning) rows.push({ kind: 'assistant', text: liveText, thinking: liveReasoning, live: true })
      let turn = 0
      for (const row of rows) {
        if (row.kind === 'user') row.turn = turn++
      }
      // 标记每轮最后一条 assistant 消息（已完成轮次的分支点）。
      let tail = null
      for (const row of rows) {
        if (row.kind === 'user') { if (tail) tail.tail = true; tail = null; continue }
        if (row.kind === 'assistant' && !row.live && typeof row.seq === 'number') tail = row
      }
      if (tail) tail.tail = true
      return rows.slice(-MAX_ROWS)
    }

    function openSession(ctx, sessionId) {
      if (!sessionId) return
      const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
      if (!workspace || typeof workspace.openSession !== 'function') return
      const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
      let target = sessionId
      try {
        const address = sessions && typeof sessions.subagentAddress === 'function'
          ? sessions.subagentAddress(sessionId) : undefined
        if (address) target = address
      } catch { /* 普通会话直接按 id 打开 */ }
      workspace.openSession(target)
    }

    async function callRpc(ctx, method, payload = {}) {
      const connection = (typeof ctx.get === 'function' ? ctx.get('connection') : undefined) ?? ctx.connection
      if (!connection || typeof connection.rpc?.call !== 'function') throw new Error('DSH connection 服务不可用')
      const result = await connection.rpc.call('/api', RPC_ENDPOINT, { method, payload })
      if (!result || result.ok !== true) throw new Error(result?.error?.message ?? 'RPC 调用失败')
      return result.value
    }

    async function callState(ctx) {
      return callRpc(ctx, 'state', {})
    }

    async function bindRouter(ctx, sessionId, options = {}) {
      const connection = (typeof ctx.get === 'function' ? ctx.get('connection') : undefined) ?? ctx.connection
      if (!connection || typeof connection.rpc?.call !== 'function') return
      const title = typeof options?.title === 'string' && options.title.trim() ? options.title.trim() : undefined
      try {
        await connection.rpc.call('/api', RPC_ENDPOINT, { method: 'bind', payload: { sessionId, ...(title ? { title } : {}) } })
      } catch { /* 绑定失败不阻断前台使用 */ }
    }

    const STYLE = `
      .sa-desk { display:flex; flex-direction:column; height:100%; min-height:0; color:var(--dsw-alias-label-primary,#111827); background:var(--dsw-alias-bg-base,#fff); }
      .sa-head { display:flex; align-items:center; gap:12px; padding:14px 20px 10px; border-bottom:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); }
      .sa-title { font-size:15px; font-weight:600; }
      .sa-pill { font-size:11px; padding:2px 8px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-pill.on { color:var(--dsw-alias-state-success,#15803d); }
      .sa-body { flex:1; display:flex; min-height:0; }
      .sa-chat { position:relative; flex:1.35; display:flex; flex-direction:column; min-width:0; border-right:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); }
      .sa-board { flex:1; display:flex; flex-direction:column; min-width:0; background:var(--dsw-alias-bg-layer-1,#fafafa); }
      .sa-board-top { flex:1 1 50%; display:flex; flex-direction:column; min-height:0; overflow:hidden; }
      .sa-board-bottom { flex:1 1 50%; display:flex; flex-direction:column; min-height:220px; min-width:0; border-top:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-base,#fff); }
      .sa-canvas { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0; }
      .sa-canvas-bar { display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding:7px 12px; border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06)); background:var(--dsw-alias-bg-base,#fff); }
      .sa-canvas-title { font-size:12px; font-weight:600; margin-right:4px; }
      .sa-tool-btn { display:inline-flex; align-items:center; gap:4px; font-size:11px; padding:4px 8px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-base,#fff); color:inherit; cursor:pointer; }
      .sa-tool-btn:hover { background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-tool-btn.active { border-color:var(--dsw-alias-brand-primary,#2563eb); color:var(--dsw-alias-brand-primary,#2563eb); background:var(--dsw-alias-brand-primary-weak,rgba(37,99,235,.08)); }
      .sa-tool-icon { font-size:13px; line-height:1; }
      .sa-swatch { width:16px; height:16px; padding:0; border-radius:50%; border:2px solid transparent; cursor:pointer; }
      .sa-swatch.active { outline:2px solid var(--dsw-alias-brand-primary,#2563eb); outline-offset:1px; }
      .sa-canvas-host { position:relative; flex:1; min-height:0; overflow:auto; background-image:radial-gradient(var(--dsw-alias-border-l2,#e5e7eb) 1px, transparent 1px); background-size:16px 16px; }
      .sa-canvas-svg { display:block; width:100%; height:100%; touch-action:none; }
      .sa-canvas-hint { position:absolute; left:12px; bottom:10px; font-size:11px; padding:3px 8px; border-radius:6px; background:rgba(255,255,255,.92); color:var(--dsw-alias-label-secondary,#6b7280); box-shadow:0 1px 3px rgba(0,0,0,.08); }
      .sa-canvas-foot { padding:4px 12px; font-size:10.5px; line-height:1.4; color:var(--dsw-alias-label-secondary,#6b7280); border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06)); }
      .sa-scroll { flex:1; min-height:0; overflow:auto; padding:16px 20px; }
    .sa-rail { position:absolute; top:50%; right:6px; transform:translateY(-50%); width:28px; z-index:6; pointer-events:none; }
    .sa-rail-frame { position:relative; max-height:min(46vh,420px); overflow-y:auto; overscroll-behavior:contain; scrollbar-width:none; padding:6px 0; pointer-events:auto; }
    .sa-rail-frame::-webkit-scrollbar { display:none; }
    .sa-rail-mark { position:relative; display:block; width:100%; height:10px; padding:0; border:0; background:transparent; cursor:pointer; }
    .sa-rail-tick { position:absolute; top:50%; right:0; width:20px; height:2px; border-radius:2px; background:var(--dsw-alias-border-l4,#d4d4d8); transform:translateY(-50%) scaleX(0.6); transform-origin:right center; transition:transform 140ms ease,background-color 140ms ease; }
    .sa-rail-mark:hover .sa-rail-tick,.sa-rail-mark.preview .sa-rail-tick { transform:translateY(-50%) scaleX(0.9); background:var(--dsw-alias-label-tertiary,#a1a1aa); }
    .sa-rail-mark.active .sa-rail-tick { transform:translateY(-50%) scaleX(1); background:var(--dsw-alias-label-primary,#18181b); }
    .sa-rail-mark:focus-visible { outline:none; }
    .sa-rail-mark:focus-visible .sa-rail-tick { transform:translateY(-50%) scaleX(1); background:var(--dsw-alias-state-business-primary,#2563eb); }
    .sa-rail-preview { position:absolute; right:38px; width:min(280px,56vw); padding:8px 10px; border-radius:8px; background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-primary,#18181b); box-shadow:0 6px 24px rgba(0,0,0,.18); z-index:20; pointer-events:none; }
    .sa-rail-preview-prompt { font-size:12px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .sa-rail-preview-response { margin-top:3px; font-size:11.5px; color:var(--dsw-alias-label-caption,#71717a); display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
    .sa-tree-capsule { display:inline-flex; align-items:center; gap:5px; height:26px; padding:0 8px; border:0; background:transparent; color:var(--dsw-alias-label-secondary,#6b7280); font-size:11.5px; cursor:pointer; border-radius:6px; }
    .sa-tree-capsule:hover { color:var(--dsw-alias-label-primary,#18181b); background:var(--dsw-alias-bg-layer-2,#f4f4f5); }
    .sa-tree-capsule svg { width:16px; height:16px; flex:none; }
    .sa-tree-overlay { position:fixed; inset:0; z-index:80; display:flex; align-items:center; justify-content:center; background:rgba(15,23,42,.42); padding:24px; }
    .sa-tree-card { width:min(880px,94vw); height:min(620px,86vh); display:flex; flex-direction:column; border-radius:12px; background:var(--dsw-alias-bg-layer-1,#fff); border:1px solid var(--dsw-alias-border-l2,#e5e7eb); box-shadow:0 24px 64px rgba(0,0,0,.28); overflow:hidden; }
    .sa-tree-head { display:flex; align-items:center; gap:8px; padding:10px 14px; border-bottom:1px solid var(--dsw-alias-border-l2,#e5e7eb); font-size:13px; font-weight:600; }
    .sa-tree-head .sa-tree-hint { font-size:11px; font-weight:400; color:var(--dsw-alias-label-tertiary,#9ca3af); flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .sa-tree-close { border:0; background:transparent; color:var(--dsw-alias-label-tertiary,#9ca3af); cursor:pointer; font-size:16px; line-height:1; }
    .sa-tree-body { position:relative; flex:1; min-height:0; overflow:auto; background:var(--dsw-alias-bg-layer-2,#fafafa); }
    .sa-tree-svg { display:block; }
    .sa-tree-svg .sa-tree-link { stroke:var(--dsw-alias-border-l4,#d4d4d8); stroke-width:1.4; fill:none; }
    .sa-tree-svg .sa-tree-link.branch { stroke-dasharray:4 4; stroke:var(--dsw-alias-state-business-primary,#2563eb); opacity:.65; }
    .sa-tree-svg .sa-tree-node { cursor:pointer; }
    .sa-tree-svg .sa-tree-node circle { fill:var(--dsw-alias-bg-layer-1,#fff); stroke:var(--dsw-alias-label-tertiary,#9ca3af); stroke-width:1.5; transition:fill 120ms ease; }
    .sa-tree-svg .sa-tree-node.on circle { fill:var(--dsw-alias-state-business-primary,#2563eb); stroke:var(--dsw-alias-state-business-primary,#2563eb); }
    .sa-tree-svg .sa-tree-node.branch-root circle { stroke:var(--dsw-alias-state-business-primary,#2563eb); }
    .sa-tree-svg .sa-tree-node:hover circle { fill:var(--dsw-alias-state-business-secondary,#dbeafe); }
    .sa-tree-svg .sa-tree-label { font-size:10.5px; fill:var(--dsw-alias-label-secondary,#6b7280); pointer-events:none; user-select:none; }
    .sa-tree-svg .sa-tree-note { font-size:10px; fill:#b45309; cursor:pointer; }
    .sa-tree-svg .sa-tree-note-hit { fill:transparent; cursor:pointer; }
    .sa-tree-tip { position:absolute; z-index:5; max-width:420px; padding:7px 9px; border-radius:8px; background:var(--dsw-alias-bg-layer-1,#fff); border:1px solid var(--dsw-alias-border-l2,#e5e7eb); box-shadow:0 8px 24px rgba(0,0,0,.14); font-size:11.5px; color:var(--dsw-alias-label-primary,#18181b); pointer-events:none; white-space:pre-wrap; word-break:break-word; overflow-wrap:anywhere; text-align:left; }
    .sa-tree-tip .sa-tree-tip-idx { color:var(--dsw-alias-label-tertiary,#9ca3af); margin-bottom:2px; }
    .sa-tree-editor { position:absolute; z-index:6; display:flex; gap:6px; align-items:center; padding:6px; border-radius:8px; background:var(--dsw-alias-bg-layer-1,#fff); border:1px solid var(--dsw-alias-state-business-primary,#2563eb); box-shadow:0 10px 28px rgba(0,0,0,.16); }
    .sa-tree-editor input { width:200px; height:24px; border:0; outline:none; font-size:12px; background:transparent; color:var(--dsw-alias-label-primary,#18181b); }
    .sa-tree-editor button { border:0; border-radius:5px; font-size:11px; padding:3px 8px; cursor:pointer; background:var(--dsw-alias-bg-layer-3,#e4e4e7); }
    .sa-tree-editor button.primary { background:var(--dsw-alias-state-business-primary,#2563eb); color:#fff; }
    .sa-branch { align-self:flex-start; margin-top:2px; border:0; background:transparent; color:var(--dsw-alias-label-tertiary,#9ca3af); font-size:10.5px; cursor:pointer; padding:1px 2px; }
    .sa-branch:hover { color:var(--dsw-alias-state-business-primary,#2563eb); }
    .sa-branch svg { width:11px; height:11px; vertical-align:-1.5px; }
      .sa-msg { display:flex; flex-direction:column; gap:5px; margin:0 0 18px; }
      .sa-msg.user { align-items:flex-end; }
      .sa-who { font-size:10.5px; letter-spacing:.02em; color:var(--dsw-alias-label-tertiary,#9ca3af); padding:0 2px; }
      .sa-msg.user .sa-who { text-align:right; }
      .sa-bubble { white-space:pre-wrap; word-break:break-word; font-size:13px; line-height:1.6; padding:8px 12px; border-radius:12px 12px 4px 12px; background:var(--dsw-alias-brand-primary-weak,rgba(59,130,246,.10)); max-width:86%; }
      .sa-think { margin:0 0 8px; border-left:2px solid var(--dsw-alias-border-l2,#e5e7eb); padding:3px 10px; }
      .sa-think-head { cursor:pointer; font-size:11px; color:var(--dsw-alias-label-tertiary,#9ca3af); }
      .sa-think-body { white-space:pre-wrap; color:var(--dsw-alias-label-caption,#71717a); font-size:12px; line-height:1.65; margin-top:4px; max-height:240px; overflow:auto; }
      .sa-router-card { display:flex; flex-direction:column; }
      .sa-router-card .sa-router-head { order:0; }
      .sa-router-card .sa-wf-strip { order:1; }
      .sa-router-card .sa-chips { order:2; }
      .sa-router-card .sa-preset-row { order:3; }
      .sa-router-card > .sa-hint { order:4; }
      .sa-md { font-size:13.5px; line-height:1.7; color:var(--dsw-alias-label-primary,#1f2937); word-break:break-word; max-width:100%; }
      .sa-md > :first-child { margin-top:0; }
      .sa-md > :last-child { margin-bottom:0; }
      .sa-md .sa-p { margin:0 0 9px; white-space:pre-wrap; }
      .sa-md .sa-h { margin:14px 0 6px; font-weight:650; line-height:1.4; }
      .sa-md .sa-h1 { font-size:16px; }
      .sa-md .sa-h2 { font-size:15px; }
      .sa-md .sa-h3 { font-size:14px; }
      .sa-md .sa-h4 { font-size:13px; }
      .sa-md .sa-list { margin:4px 0 10px; padding-left:20px; }
      .sa-md .sa-list li { margin:2px 0; }
      .sa-md .sa-quote { margin:8px 0; padding:2px 10px; border-left:3px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); color:var(--dsw-alias-label-secondary,#4b5563); }
      .sa-md .sa-pre { margin:8px 0 10px; position:relative; background:var(--dsw-alias-bg-layer-2,#f6f7f9); border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); border-radius:8px; overflow:auto; }
      .sa-md .sa-pre code { display:block; padding:10px 12px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; line-height:1.55; white-space:pre; }
      .sa-md .sa-pre-lang { position:absolute; top:0; right:8px; font-size:9.5px; padding:1px 4px; color:var(--dsw-alias-label-tertiary,#9ca3af); background:var(--dsw-alias-bg-layer-1,#fff); border-radius:0 0 4px 4px; }
      .sa-md .sa-code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; padding:1px 5px; border-radius:4px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-md a { color:var(--dsw-alias-brand-primary,#2563eb); text-decoration:underline; }
      .sa-md .sa-hr { margin:14px 0; border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); }
      .sa-md .sa-table-wrap { overflow:auto; margin:8px 0 10px; }
      .sa-md .sa-table { border-collapse:collapse; font-size:12.5px; min-width:100%; }
      .sa-md .sa-table th, .sa-md .sa-table td { padding:5px 9px; border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); text-align:left; vertical-align:top; }
      .sa-md .sa-table th { font-weight:600; color:var(--dsw-alias-label-secondary,#4b5563); background:var(--dsw-alias-bg-layer-2,#f7f8fa); }
      .sa-md.live::after { content:''; display:inline-block; width:6px; height:12px; margin-left:2px; vertical-align:-1px; background:var(--dsw-alias-brand-primary,#2563eb); animation:sa-blink 1s steps(2) infinite; }
      @keyframes sa-blink { 50% { opacity:0; } }
      .sa-tools { margin:0 0 12px; font-size:11.5px; color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-tools-head { cursor:pointer; display:inline-flex; align-items:center; gap:5px; padding:3px 8px; border-radius:6px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); list-style:none; user-select:none; }
      .sa-tools-head::-webkit-details-marker { display:none; }
      .sa-tools-head:hover { color:var(--dsw-alias-label-primary,#374151); }
      .sa-tools-icon { font-size:10px; opacity:.7; }
      .sa-tools-body { margin:6px 0 0 4px; padding-left:9px; border-left:2px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); }
      .sa-tool { font-size:12px; color:var(--dsw-alias-label-secondary,#6b7280); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; padding:3px 0; word-break:break-all; }
      .sa-tool b { font-weight:600; color:var(--dsw-alias-label-primary,#374151); }
      .sa-compose { border-top:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); padding:12px 16px 14px; display:flex; flex-direction:column; gap:8px; }
      .sa-chat-drop { outline:2px dashed var(--dsw-alias-brand-primary,#2563eb); outline-offset:-8px; border-radius:12px; }
      .sa-chat-error { display:flex; align-items:center; gap:6px; padding:6px 10px; font-size:11px; color:var(--dsw-alias-state-warning,#b45309); background:var(--dsw-alias-state-warning-bg,#fffbeb); border-bottom:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); }
      .sa-chat-error .sa-hint { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:inherit; }
      .sa-drop { position:absolute; left:10px; right:10px; top:10px; bottom:10px; display:flex; align-items:center; justify-content:center; border:2px dashed var(--dsw-alias-brand-primary,#2563eb); border-radius:12px; background:var(--dsw-alias-brand-primary-weak,rgba(37,99,235,.08)); color:var(--dsw-alias-label-primary,#111827); font-size:13px; pointer-events:none; z-index:5; }
      .sa-staged { display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:2px 0; }
      .sa-staged .sa-chip { display:inline-flex; align-items:center; gap:4px; max-width:300px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
      .sa-chip-x { border:none; background:transparent; color:var(--dsw-alias-label-secondary,#6b7280); cursor:pointer; font-size:13px; line-height:1; padding:0; }
      .sa-filebar { position:relative; display:inline-flex; align-items:center; }
      .sa-filecapsule { display:inline-flex; align-items:center; gap:6px; font-size:11px; line-height:1; padding:5px 10px; border-radius:999px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-label-secondary,#4b5563); cursor:pointer; }
      .sa-filecapsule:hover { border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.24)); }
      .sa-filecapsule.open { border-color:var(--dsw-alias-brand-primary,#2563eb); color:var(--dsw-alias-brand-primary,#2563eb); background:var(--dsw-alias-brand-primary-weak,rgba(37,99,235,.08)); }
      .sa-filepanel { position:absolute; left:0; bottom:calc(100% + 8px); z-index:30; display:flex; flex-direction:column; width:440px; max-width:min(92vw,440px); max-height:44vh; overflow:hidden; border-radius:12px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12)); background:var(--dsw-alias-bg-base,#fff); box-shadow:0 10px 30px rgba(0,0,0,.14); }
      .sa-filepanel-head { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06)); }
      .sa-filelist { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:6px 10px 10px; display:flex; flex-direction:column; gap:2px; }
      .sa-filerow { display:flex; align-items:center; gap:10px; padding:6px; border-radius:8px; }
      .sa-filegroup { cursor:pointer; }
      .sa-filerow-x { flex:none; border:none; background:transparent; color:var(--dsw-alias-label-secondary,#9ca3af); font-size:15px; line-height:1; padding:2px 5px; border-radius:6px; cursor:pointer; }
      .sa-filerow-x:hover { color:var(--dsw-alias-state-danger,#dc2626); background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-filerow:hover { background:var(--dsw-alias-bg-layer-2,#f7f7f8); }
      .sa-filerow-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
      .sa-filename { font-size:12px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-filemeta { font-size:10.5px; color:var(--dsw-alias-label-secondary,#6b7280); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-filethumb { width:34px; height:34px; flex:none; object-fit:cover; border-radius:6px; border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-fileicon { width:34px; height:34px; flex:none; display:flex; align-items:center; justify-content:center; border-radius:6px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); font-size:16px; }
      .sa-filepreview { padding:4px 6px 10px; }
      .sa-filerow { cursor:pointer; }
      .sa-viewer { position:fixed; z-index:1000; display:flex; flex-direction:column; overflow:hidden; border-radius:12px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16)); background:var(--dsw-alias-bg-base,#fff); box-shadow:0 18px 48px rgba(0,0,0,.28); }
      .sa-viewer-head { display:flex; align-items:center; gap:8px; padding:8px 10px; cursor:move; background:var(--dsw-alias-bg-layer-2,#f7f7f8); border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); touch-action:none; user-select:none; }
      .sa-viewer-title { font-size:12px; font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:52%; }
      .sa-viewer-body { flex:1; min-height:0; overflow:auto; padding:8px; display:flex; flex-direction:column; background:var(--dsw-alias-bg-base,#fff); }
      .sa-viewer-media { display:block; width:100%; height:100%; min-height:0; object-fit:contain; background:#0f1115; border-radius:8px; }
      .sa-viewer-audio { width:100%; margin:auto 0; }
      .sa-viewer-frame { display:block; width:100%; height:100%; min-height:320px; border:0; border-radius:8px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-viewer-text { flex:1; min-height:0; margin:0; overflow:auto; padding:10px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06)); background:var(--dsw-alias-bg-layer-2,#f7f7f8); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11.5px; line-height:1.55; white-space:pre-wrap; word-break:break-word; }
      .sa-viewer-handle { position:absolute; z-index:2; }
      .sa-viewer-handle.n { left:10px; right:10px; top:-4px; height:8px; cursor:ns-resize; }
      .sa-viewer-handle.s { left:10px; right:10px; bottom:-4px; height:8px; cursor:ns-resize; }
      .sa-viewer-handle.e { top:10px; bottom:10px; right:-4px; width:8px; cursor:ew-resize; }
      .sa-viewer-handle.w { top:10px; bottom:10px; left:-4px; width:8px; cursor:ew-resize; }
      .sa-viewer-handle.ne { top:-4px; right:-4px; width:14px; height:14px; cursor:nesw-resize; }
      .sa-viewer-handle.nw { top:-4px; left:-4px; width:14px; height:14px; cursor:nwse-resize; }
      .sa-viewer-handle.se { bottom:-4px; right:-4px; width:14px; height:14px; cursor:nwse-resize; }
      .sa-viewer-handle.sw { bottom:-4px; left:-4px; width:14px; height:14px; cursor:nesw-resize; }
      .sa-delivery { display:flex; flex-direction:column; gap:6px; }
      .sa-delivery-title { display:flex; align-items:center; gap:8px; }
      .sa-media { max-width:100%; border-radius:8px; border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); background:var(--dsw-alias-bg-layer-2,#f7f7f8); }
      .sa-media-img { max-height:360px; object-fit:contain; }
      .sa-media-video { max-height:360px; width:100%; }
      .sa-media-audio { width:100%; }
      .sa-input { width:100%; box-sizing:border-box; resize:none; min-height:64px; max-height:180px; padding:10px 12px; font:inherit; font-size:13px; line-height:1.5; border-radius:10px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-base,#fff); color:inherit; outline:none; }
      .sa-input:focus { border-color:var(--dsw-alias-brand-primary,#3b82f6); }
      .sa-actions { display:flex; align-items:center; gap:8px; }
      .sa-btn { font-size:12px; padding:6px 14px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-base,#fff); color:inherit; cursor:pointer; }
      .sa-btn.primary { background:var(--dsw-alias-brand-primary,#2563eb); border-color:var(--dsw-alias-brand-primary,#2563eb); color:#fff; }
      .sa-btn:disabled { opacity:.5; cursor:default; }
      .sa-btn:hover { background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-btn.primary { background:var(--dsw-alias-brand-primary,#2563eb); border-color:transparent; color:var(--dsw-alias-brand-primary-fg,#fff); }
      .sa-btn.primary:disabled, .sa-btn:disabled { opacity:.55; cursor:not-allowed; }
      .sa-spacer { flex:1; }
      .sa-hint { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-card { margin:8px 12px; padding:10px; border-radius:10px; background:var(--dsw-alias-bg-base,#fff); border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); }
      .sa-card-title { font-size:12px; font-weight:600; margin-bottom:6px; }
      .sa-id { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; word-break:break-all; color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-chips { display:flex; gap:4px; flex-wrap:wrap; margin-top:4px; }
      .sa-chip { font-size:11px; padding:2px 8px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); color:var(--dsw-alias-label-secondary,#4b5563); }
      .sa-tickets { flex:1; min-height:0; overflow:auto; padding:4px 16px 16px; }
      .sa-memory { margin:0 16px 12px; padding:10px 12px; flex:none; display:flex; flex-direction:column; max-height:42vh; overflow:hidden; }
      .sa-memcard-head { display:flex; align-items:center; gap:6px; min-width:0; }
      .sa-memlist { flex:1 1 auto; min-height:0; max-height:none; overflow:auto; overscroll-behavior:contain; padding-right:4px; }
      .sa-memgroup { margin-top:6px; }
      .sa-memhead { font-size:11px; font-weight:600; color:var(--dsw-alias-label-secondary,#374151); margin:2px 0; }
      .sa-memrow { display:flex; align-items:center; gap:6px; padding:2px 0; font-size:11px; }
      .sa-memtext { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-memdel { border:0; background:transparent; color:var(--dsw-alias-label-secondary,#6b7280); cursor:pointer; font-size:14px; line-height:1; padding:0 4px; border-radius:4px; }
      .sa-memdel:hover { background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-state-critical,#dc2626); }
      .sa-ticket { margin:8px 0; border-radius:10px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); background:var(--dsw-alias-bg-base,#fff); overflow:hidden; }
      .sa-ticket-head { display:flex; align-items:center; gap:8px; padding:9px 10px; cursor:pointer; }
      .sa-ticket-del { flex:none; margin-left:auto; border:none; background:transparent; color:var(--dsw-alias-label-secondary,#9ca3af); font-size:15px; line-height:1; padding:2px 4px; border-radius:6px; cursor:pointer; }
      .sa-ticket-del:hover { color:var(--dsw-alias-state-danger,#dc2626); background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-ticket-del:disabled { opacity:.35; cursor:not-allowed; }
      .sa-ticket-retry { flex:none; border:none; background:transparent; color:var(--dsw-alias-label-secondary,#9ca3af); font-size:15px; line-height:1; padding:2px 4px; border-radius:6px; cursor:pointer; }
      .sa-ticket-retry:hover { color:var(--dsw-alias-brand-primary,#2563eb); background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-mandate { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:2px 0 8px; font-size:11px; }
      .sa-mandate-badge { padding:1px 7px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-label-secondary,#6b7280); font-weight:600; }
      .sa-btn-mini { padding:1px 7px; font-size:11px; }
      .sa-ticket.archived { opacity:.62; }
      .sa-reuse { display:flex; flex-direction:column; gap:6px; margin:6px 0 8px; padding:8px; border:1px solid var(--dsw-alias-border-l2,#e5e7eb); border-radius:8px; }
      .sa-reuse .sa-select { margin:0; }
      .sa-reuse-brief { font-size:12px; resize:vertical; min-height:52px; }
      .sa-reuse-actions { display:flex; gap:6px; }
      .sa-router-head { display:flex; align-items:center; gap:6px; }
      .sa-wf-strip { display:flex; flex-wrap:wrap; align-items:center; gap:4px; margin:3px 0 6px; }
      .sa-wf { display:flex; flex-direction:column; align-items:stretch; gap:1px; padding:2px 7px; border-radius:7px; cursor:pointer; border:1px solid transparent; font-size:11.5px; color:var(--dsw-alias-label-primary,#111827); }
      .sa-wf-line { display:flex; align-items:center; gap:4px; min-width:0; }
      .sa-wf:hover { background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-wf.on { background:var(--dsw-alias-bg-layer-2,#eef2ff); border-color:var(--dsw-alias-border-l2,#c7d2fe); }
      .sa-wf-name { max-width:170px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-wf-input { width:150px; font-size:11.5px; padding:1px 5px; border-radius:6px; border:1px solid var(--dsw-alias-brand-primary,#2563eb); background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-label-primary,#111827); outline:none; }
      .sa-wf-x { flex:none; border:none; background:transparent; color:var(--dsw-alias-label-secondary,#9ca3af); font-size:12px; line-height:1; padding:0 3px; border-radius:5px; cursor:pointer; }
      .sa-wf-x:hover { color:var(--dsw-alias-state-danger,#dc2626); background:var(--dsw-alias-bg-layer-2,#f3f4f6); }
      .sa-wf-stats { align-self:flex-start; font-size:8.5px; font-weight:600; line-height:1.25; letter-spacing:-0.1px; color:var(--dsw-alias-label-tertiary,#94a3b8); }
      .sa-wf-stat { flex:none; display:inline-flex; align-items:center; gap:5px; font-size:10px; line-height:1; color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-wf-stat-item { display:inline-flex; align-items:center; gap:2px; }
      .sa-wf-dot { width:7px; height:7px; border-radius:50%; display:inline-block; }
      .sa-ticket-tools { display:flex; align-items:center; gap:6px; margin:4px 0 2px; }
      .sa-wf-tag { max-width:110px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-wf-toggle { border:1px dashed var(--dsw-alias-border-l2,#d1d5db); background:transparent; border-radius:7px; font-size:10.5px; padding:1px 6px; color:var(--dsw-alias-label-secondary,#6b7280); cursor:pointer; }
      .sa-wf-toggle:hover { color:var(--dsw-alias-brand-primary,#2563eb); border-color:var(--dsw-alias-brand-primary,#2563eb); }
      .sa-wf-new { border:none; background:transparent; color:var(--dsw-alias-brand-primary,#2563eb); font-size:13px; line-height:1; cursor:pointer; padding:1px 3px; }
      .sa-preset-row { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
      .sa-meta-label { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); }
      .sa-preset-row .sa-select { max-width:150px; }
      .sa-dot { width:8px; height:8px; border-radius:50%; flex:none; }
      .sa-ticket-title { font-size:12px; font-weight:600; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .sa-badge { font-size:10px; padding:1px 7px; border-radius:999px; background:var(--dsw-alias-bg-layer-2,#f3f4f6); color:var(--dsw-alias-label-secondary,#4b5563); flex:none; }
      .sa-ticket-body { padding:0 10px 10px; border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06)); }
      .sa-meta { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); margin:8px 0; display:flex; flex-wrap:wrap; gap:10px; }
      .sa-summary { font-size:12px; line-height:1.55; white-space:pre-wrap; word-break:break-word; margin:6px 0; }
      .sa-report { font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary,#4b5563); white-space:pre-wrap; border-left:2px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); padding-left:8px; margin:6px 0; }
      .sa-empty { padding:20px; font-size:12px; color:var(--dsw-alias-label-secondary,#6b7280); text-align:center; }
      .sa-error { margin:8px 16px; padding:8px 10px; border-radius:8px; font-size:12px; background:var(--dsw-alias-state-danger-weak,rgba(185,28,28,.08)); color:var(--dsw-alias-state-danger,#b91c1c); }
      .sa-select { font-size:11px; padding:2px 4px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-base,#fff); color:inherit; }
      .sa-approval { border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08)); border-radius:8px; padding:6px 8px; margin:6px 0; background:var(--dsw-alias-bg-base,#fff); }
      .sa-approval-head { display:flex; align-items:center; gap:6px; }
      .sa-approval-reason { font-size:11px; color:var(--dsw-alias-label-secondary,#6b7280); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:200px; }
      .sa-approval-title { font-size:12px; font-weight:600; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      @media (max-width: 900px) { .sa-body { flex-direction:column; } .sa-chat { border-right:none; border-bottom:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.08)); } }
    `

    function SidebarIcon(props) {
      const size = props?.size ?? 16
      const teeth = []
      for (let index = 0; index < 8; index += 1) {
        const angle = (index * Math.PI) / 4
        const cx = 8 + Math.cos(angle) * 6.0
        const cy = 8 + Math.sin(angle) * 6.0
        const tx = -Math.sin(angle) * 0.95
        const ty = Math.cos(angle) * 0.95
        teeth.push(h('path', {
          key: `tooth-${index}`,
          d: `M${(cx - tx).toFixed(2)} ${(cy - ty).toFixed(2)}L${(cx + tx).toFixed(2)} ${(cy + ty).toFixed(2)}`,
        }))
      }
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('g', { opacity: 0.32 },
        h('circle', { cx: 8, cy: 8, r: 5.0, strokeWidth: 1.6 }),
        h('g', { strokeWidth: 1.9 }, teeth)),
      h('circle', { cx: 8, cy: 3, r: 1.33 }),
      h('circle', { cx: 3.67, cy: 12.67, r: 1.33 }),
      h('circle', { cx: 12.33, cy: 12.67, r: 1.33 }),
      h('path', { d: 'M8 4.33v2.67M8 7 4.33 11.33M8 7 11.67 11.33' }))
    }

    function Chip(props) {
      return h('span', { className: 'sa-chip' }, `${props.label} ${props.count}`)
    }

    function StatDots({ stats }) {
      const parts = []
      if (stats?.running) parts.push({ key: 'running', color: DOT.active, count: stats.running })
      if (stats?.waiting) parts.push({ key: 'waiting', color: DOT.pending, count: stats.waiting })
      if (stats?.done) parts.push({ key: 'done', color: DOT.done, count: stats.done })
      if (stats?.failed) parts.push({ key: 'failed', color: DOT.failed, count: stats.failed })
      if (!parts.length) return h('span', { className: 'sa-wf-stats' }, `${stats?.total ?? 0}`)
      return h('span', { className: 'sa-wf-stat' }, parts.map((part) => h('span', {
        key: part.key,
        className: 'sa-wf-stat-item',
        title: part.key,
      }, h('span', { className: 'sa-wf-dot', style: { background: part.color } }), String(part.count))))
    }

    function TicketCard(props) {
      const { ticket, t, ctx } = props
      const [open, setOpen] = useState(false)
      const [reuse, setReuse] = useState(false)
      const [reuseTitle, setReuseTitle] = useState('')
      const [reuseBrief, setReuseBrief] = useState('')
      const group = ticket.stageGroup || 'working'
      const tone = ticketDot(ticket)
      const reports = Array.isArray(ticket.reports) ? ticket.reports.slice().reverse() : []
      const active = ticket.status === 'running' || ticket.status === 'progress'
      const canRetry = ['failed', 'blocked', 'dropped'].includes(ticket.status) && (ticket.attempts ?? 0) < 2
      return h('div', { className: 'sa-ticket' + (ticket.archivedAt ? ' archived' : '') },
        h('div', {
          className: 'sa-ticket-head',
          onClick: () => setOpen((value) => !value),
          role: 'button',
          tabIndex: 0,
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') setOpen((value) => !value) },
        },
        h('span', { className: 'sa-dot', style: { background: tone } }),
        h('span', { className: 'sa-ticket-title', title: ticket.title }, ticket.title || ticket.id),
        h('span', { className: 'sa-badge' }, (ticket.mode ?? 'ephemeral') === 'persistent' ? t('ticket.modePersistent') : t('ticket.modeEphemeral')),
        ticket.archivedAt ? h('span', { className: 'sa-badge' }, t('ticket.archived')) : null,
        props.workflow ? h('span', { className: 'sa-badge sa-wf-tag', title: props.workflow }, props.workflow) : null,
        h('span', { className: 'sa-badge', style: { color: tone } }, t(`group.${group}`)),
        h('span', { className: 'sa-badge' }, ticket.stage || '—'),
        h('span', { className: 'sa-spacer' }),
        canRetry
          ? h('button', {
            className: 'sa-ticket-retry',
            title: t('ticket.retry'),
            onClick: (event) => {
              event.stopPropagation()
              if (!window.confirm(t('ticket.retryConfirm'))) return
              void props.act('ticket-retry', { ticketId: ticket.id })
            },
          }, '↻')
          : null,
        h('button', {
          className: 'sa-ticket-del',
          title: active ? t('ticket.deleteBlocked') : t('ticket.delete'),
          disabled: active,
          onClick: (event) => {
            event.stopPropagation()
            if (active) return
            if (!window.confirm(t('ticket.deleteConfirm'))) return
            void props.act('ticket-delete', { ticketId: ticket.id })
          },
        }, '×')),
        open ? h('div', { className: 'sa-ticket-body' },
          h('div', { className: 'sa-meta' },
            h('span', { className: 'sa-id' }, ticket.id),
            ticket.workerName ? h('span', null, `${t('ticket.worker')}: ${ticket.workerName}`) : null,
            h('span', null, `${t('board.updated')} ${fmtTime(ticket.updatedAt)}`)),
          ticket.summary ? h('div', { className: 'sa-summary' }, ticket.summary) : null,
          ticket.workerSessionId
            ? h('div', { className: 'sa-meta', style: { margin: '6px 0 8px', gap: '8px', flexWrap: 'wrap' } },
              h('button', {
                className: 'sa-btn',
                onClick: (event) => { event.stopPropagation(); openSession(ctx, ticket.workerSessionId) },
              }, t('ticket.openWorker')),
              (ticket.mode ?? 'ephemeral') === 'persistent' && !ticket.archivedAt
                ? h('button', {
                  className: 'sa-btn sa-btn-mini',
                  onClick: (event) => {
                    event.stopPropagation()
                    if (!window.confirm(t('ticket.releaseConfirm'))) return
                    void props.act('worker-release', { ticketId: ticket.id })
                  },
                }, t('ticket.release'))
                : null,
              !active && !ticket.archivedAt
                ? h('button', {
                  className: 'sa-btn sa-btn-mini',
                  onClick: (event) => { event.stopPropagation(); setReuse((value) => !value) },
                }, t('ticket.reuse'))
                : null)
            : null,
          reuse
            ? h('div', { className: 'sa-reuse', onClick: (event) => event.stopPropagation() },
              h('input', {
                className: 'sa-select',
                placeholder: t('ticket.reuseTitle'),
                value: reuseTitle,
                onChange: (event) => setReuseTitle(event.target.value),
              }),
              h('textarea', {
                className: 'sa-input sa-reuse-brief',
                placeholder: t('ticket.reuseBrief'),
                value: reuseBrief,
                rows: 3,
                onChange: (event) => setReuseBrief(event.target.value),
              }),
              h('div', { className: 'sa-reuse-actions' },
                h('button', {
                  className: 'sa-btn primary',
                  disabled: !reuseTitle.trim() || !reuseBrief.trim(),
                  onClick: (event) => {
                    event.stopPropagation()
                    void props.act('ticket-reuse', { ticketId: ticket.id, title: reuseTitle.trim(), brief: reuseBrief.trim() })
                    setReuse(false)
                    setReuseTitle('')
                    setReuseBrief('')
                  },
                }, t('ticket.reuseConfirm')),
                h('button', {
                  className: 'sa-btn',
                  onClick: (event) => { event.stopPropagation(); setReuse(false) },
                }, t('ticket.reuseCancel'))))
            : null,
          ticket.workerSessionId && (props.presets || []).length
            ? h('div', { className: 'sa-meta', onClick: (event) => event.stopPropagation() },
              h('span', null, t('preset.worker')),
              h('select', {
                className: 'sa-select',
                value: ticket.preset || '',
                onChange: (event) => {
                  const value = event.target.value
                  if (!value || value === ticket.preset) return
                  void props.act('set-preset', { sessionId: ticket.workerSessionId, preset: value })
                },
              },
              ticket.preset ? null : h('option', { value: '' }, '—'),
              (props.presets || []).map((option) => h('option', { key: option.value, value: option.value }, option.name))))
            : null,
          (() => {
            const mandate = ticket.mandate
            const needsReview = Boolean(ticket.needsReview ?? mandate?.needsReview)
            const badge = mandate && mandate.revokedAt
              ? t('mandate.revoked')
              : needsReview
                ? t('mandate.review')
                : !mandate
                  ? t('mandate.missing')
                  : `${t('mandate.pending')} · ${mandate.strength === 'explicit' ? t('mandate.explicit') : t('mandate.inferred')}`
            return h('div', { className: 'sa-mandate', onClick: (event) => event.stopPropagation() },
              h('span', { className: 'sa-mandate-badge' }, badge),
              mandate && mandate.policyVersion ? h('span', { className: 'sa-muted' }, ` ${mandate.policyVersion}`) : null,
              needsReview
                ? h('button', {
                  className: 'sa-btn sa-btn-mini',
                  onClick: (event) => {
                    event.stopPropagation()
                    void props.act('mandate-refresh', { ticketId: ticket.id })
                  },
                }, t('mandate.confirm'))
                : null,
              !mandate || !mandate.revokedAt
                ? h('button', {
                  className: 'sa-btn sa-btn-mini',
                  onClick: (event) => {
                    event.stopPropagation()
                    if (!window.confirm(t('mandate.revokeConfirm'))) return
                    void props.act('mandate-revoke', { ticketId: ticket.id })
                  },
                }, t('mandate.revoke'))
                : null)
          })(),
          reports.length
            ? h('div', null,
              h('div', { className: 'sa-meta' }, t('ticket.reports')),
              reports.slice(0, 6).map((report, index) => h('div', { className: 'sa-report', key: `${report.at ?? ''}-${index}` },
                `[${t(`status.${report.status}`) || report.status}] ${report.stage ? `${report.stage} · ` : ''}${fmtTime(report.at)}`,
                h('div', { className: 'sa-report', style: { borderLeft: 'none', paddingLeft: 0, marginTop: 0 } }, report.summary))))
            : null)
        : null)
    }

    // ---------------------------------------------------------------------
    // 工作树草稿画布：纯前端、存 localStorage，不影响 Router/Worker 的工作流。
    const CANVAS_KEY = 'dsh.super-agent.canvas.v1'
    const CANVAS_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#64748b']
    const CANVAS_SIZES = [84, 132, 192]
    const CANVAS_TOOLS = [
      { id: 'select', icon: '↖' },
      { id: 'rect', icon: '▭' },
      { id: 'square', icon: '◻' },
      { id: 'circle', icon: '◯' },
      { id: 'ellipse', icon: '⬭' },
      { id: 'diamond', icon: '◇' },
      { id: 'line', icon: '╱' },
      { id: 'curve', icon: '〜' },
    ]

    function loadCanvas() {
      try {
        const raw = window.localStorage.getItem(CANVAS_KEY)
        if (!raw) return { shapes: [], edges: [] }
        const parsed = JSON.parse(raw)
        return {
          shapes: Array.isArray(parsed?.shapes) ? parsed.shapes : [],
          edges: Array.isArray(parsed?.edges) ? parsed.edges : [],
        }
      } catch {
        return { shapes: [], edges: [] }
      }
    }

    function tint(hex, alpha) {
      const value = String(hex || '#2563eb').replace('#', '')
      const full = value.length === 3 ? value.split('').map((char) => char + char).join('') : value
      const number = Number.parseInt(full, 16)
      if (!Number.isFinite(number)) return `rgba(37,99,235,${alpha})`
      return `rgba(${(number >> 16) & 255},${(number >> 8) & 255},${number & 255},${alpha})`
    }

    function uid(prefix) {
      return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
    }

    function WorkCanvas(props) {
      const { t } = props
      const initial = useMemo(() => loadCanvas(), [])
      const [shapes, setShapes] = useState(initial.shapes)
      const [edges, setEdges] = useState(initial.edges)
      const [tool, setTool] = useState('select')
      const [color, setColor] = useState(CANVAS_COLORS[0])
      const [size, setSize] = useState(CANVAS_SIZES[1])
      const [selected, setSelected] = useState(null)
      const [editing, setEditing] = useState(null)
      const [connectFrom, setConnectFrom] = useState(null)
      const [box, setBox] = useState({ w: 900, h: 460 })
      const hostRef = useRef(null)
      const svgRef = useRef(null)
      const dragRef = useRef(null)
      const resizeRef = useRef(null)

      // 逻辑画布随内容扩展：图形拖到边缘外时画布变大，容器内出现滚动条。
      const view = useMemo(() => {
        let maxX = 0
        let maxY = 0
        for (const shape of shapes) {
          maxX = Math.max(maxX, shape.x + shape.w)
          maxY = Math.max(maxY, shape.y + shape.h)
        }
        return {
          w: Math.max(box.w, Math.round(maxX) + 120, 360),
          h: Math.max(box.h, Math.round(maxY) + 120, 260),
        }
      }, [box, shapes])

      // 自动保存草稿（仅前端，不经过 Host）。
      useEffect(() => {
        try { window.localStorage.setItem(CANVAS_KEY, JSON.stringify({ shapes, edges })) } catch { /* ignore */ }
      }, [shapes, edges])

      // 画布跟随容器尺寸，保证坐标与像素一一对应。
      useEffect(() => {
        const host = hostRef.current
        if (!host) return undefined
        const measure = () => {
          const rect = host.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            setBox({ w: Math.round(rect.width), h: Math.round(rect.height) })
          }
        }
        measure()
        if (typeof ResizeObserver !== 'function') {
          window.addEventListener('resize', measure)
          return () => window.removeEventListener('resize', measure)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(host)
        return () => observer.disconnect()
      }, [])

      const pointOf = (event) => {
        const svg = svgRef.current
        const rect = svg ? svg.getBoundingClientRect() : null
        if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
        const scaleX = view.w / rect.width
        const scaleY = view.h / rect.height
        return {
          x: Math.max(0, Math.min(view.w, (event.clientX - rect.left) * scaleX)),
          y: Math.max(0, Math.min(view.h, (event.clientY - rect.top) * scaleY)),
        }
      }

      const centerOf = (shape) => ({ x: shape.x + shape.w / 2, y: shape.y + shape.h / 2 })
      const shapeById = (id) => shapes.find((shape) => shape.id === id)

      const edgeGeometry = (edge) => {
        const from = shapeById(edge.from)
        const to = shapeById(edge.to)
        if (!from || !to) return null
        const a = centerOf(from)
        const b = centerOf(to)
        if (edge.kind === 'curve') {
          const dx = b.x - a.x
          const dy = b.y - a.y
          const length = Math.hypot(dx, dy) || 1
          const offset = Math.min(90, length * 0.25)
          const cx = (a.x + b.x) / 2 - (dy / length) * offset
          const cy = (a.y + b.y) / 2 + (dx / length) * offset
          return {
            d: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`,
            labelX: 0.25 * a.x + 0.5 * cx + 0.25 * b.x,
            labelY: 0.25 * a.y + 0.5 * cy + 0.25 * b.y,
          }
        }
        return { d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, labelX: (a.x + b.x) / 2, labelY: (a.y + b.y) / 2 }
      }

      const labelLines = (shape) => {
        const text = String(shape.label || '')
        if (!text) return []
        const lines = []
        for (const raw of text.split('\n')) {
          const chunk = raw.length ? raw : ' '
          for (let index = 0; index < chunk.length; index += 10) lines.push(chunk.slice(index, index + 10))
        }
        return lines.slice(0, 6)
      }

      const addShape = (type, point) => {
        const base = size
        const width = type === 'square' || type === 'circle' ? base : type === 'ellipse' ? Math.round(base * 1.3) : Math.round(base * 1.16)
        const height = type === 'circle' || type === 'square' ? base : type === 'ellipse' ? Math.round(base * 0.8) : Math.round(base * 0.72)
        const shape = {
          id: uid('s'),
          type,
          x: Math.round(point.x - width / 2),
          y: Math.round(point.y - height / 2),
          w: width,
          h: height,
          color,
          label: '',
        }
        setShapes((prev) => [...prev, shape])
        setSelected({ kind: 'shape', id: shape.id })
        return shape
      }

      const startEdit = (kind, item) => {
        setEditing({ kind, id: item.id, value: String(item.label || '') })
        setSelected({ kind, id: item.id })
      }

      const commitEdit = () => {
        const edit = editing
        if (!edit) return
        const value = edit.value.trim()
        if (edit.kind === 'shape') {
          setShapes((prev) => prev.map((shape) => (shape.id === edit.id ? { ...shape, label: value } : shape)))
        } else {
          setEdges((prev) => prev.map((edge) => (edge.id === edit.id ? { ...edge, label: value } : edge)))
        }
        setEditing(null)
      }

      const removeSelected = () => {
        if (!selected) return
        if (selected.kind === 'shape') {
          setShapes((prev) => prev.filter((shape) => shape.id !== selected.id))
          setEdges((prev) => prev.filter((edge) => edge.from !== selected.id && edge.to !== selected.id))
        } else {
          setEdges((prev) => prev.filter((edge) => edge.id !== selected.id))
        }
        setSelected(null)
      }

      const clearCanvas = () => {
        if (!window.confirm(t('canvas.clearConfirm'))) return
        setShapes([])
        setEdges([])
        setSelected(null)
        setEditing(null)
        setConnectFrom(null)
      }

      const applyColor = (next) => {
        setColor(next)
        if (selected?.kind === 'shape') setShapes((prev) => prev.map((shape) => (shape.id === selected.id ? { ...shape, color: next } : shape)))
        if (selected?.kind === 'edge') setEdges((prev) => prev.map((edge) => (edge.id === selected.id ? { ...edge, color: next } : edge)))
      }

      const applySize = (next) => {
        setSize(next)
        if (selected?.kind !== 'shape') return
        setShapes((prev) => prev.map((shape) => {
          if (shape.id !== selected.id) return shape
          const width = shape.type === 'ellipse' ? Math.round(next * 1.3) : next
          const height = shape.type === 'square' || shape.type === 'circle' ? next : shape.type === 'ellipse' ? Math.round(next * 0.8) : Math.round(next * 0.72)
          return { ...shape, w: width, h: height }
        }))
      }

      const onBackgroundDown = (event) => {
        const point = pointOf(event)
        setSelected(null)
        setConnectFrom(null)
        if (tool === 'rect' || tool === 'square' || tool === 'circle' || tool === 'ellipse' || tool === 'diamond') {
          addShape(tool, point)
        }
      }

      const onShapeDown = (event, shape) => {
        event.stopPropagation()
        if (tool === 'line' || tool === 'curve') {
          if (!connectFrom) {
            setConnectFrom(shape.id)
            setSelected({ kind: 'shape', id: shape.id })
            return
          }
          if (connectFrom !== shape.id) {
            const edge = { id: uid('e'), from: connectFrom, to: shape.id, kind: tool === 'curve' ? 'curve' : 'line', color: '#64748b', label: '' }
            setEdges((prev) => [...prev, edge])
            setSelected({ kind: 'edge', id: edge.id })
          }
          setConnectFrom(null)
          return
        }
        if (tool !== 'select') {
          addShape(tool, centerOf(shape))
          return
        }
        setSelected({ kind: 'shape', id: shape.id })
        const point = pointOf(event)
        dragRef.current = { id: shape.id, startX: point.x, startY: point.y, x: shape.x, y: shape.y, w: shape.w, h: shape.h }
        try { event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
      }

      const onSvgMove = (event) => {
        const drag = dragRef.current
        const resize = resizeRef.current
        if (!drag && !resize) return
        const point = pointOf(event)
        if (drag) {
          const x = Math.max(0, drag.x + point.x - drag.startX)
          const y = Math.max(0, drag.y + point.y - drag.startY)
          setShapes((prev) => prev.map((shape) => (shape.id === drag.id ? { ...shape, x: Math.round(x), y: Math.round(y) } : shape)))
          return
        }
        const width = Math.max(48, resize.w + point.x - resize.startX)
        const height = Math.max(40, resize.h + point.y - resize.startY)
        setShapes((prev) => prev.map((shape) => (shape.id === resize.id ? { ...shape, w: Math.round(width), h: Math.round(height) } : shape)))
      }

      const onSvgUp = () => {
        dragRef.current = null
        resizeRef.current = null
      }

      // Delete / Esc 属于画布级快捷键；输入框激活时不拦截。
      useEffect(() => {
        const onKey = (event) => {
          const tag = event.target?.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
          if (editing) return
          if (event.key === 'Delete' || event.key === 'Backspace') {
            if (!selected) return
            event.preventDefault()
            removeSelected()
          } else if (event.key === 'Escape') {
            setConnectFrom(null)
            setEditing(null)
            setSelected(null)
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [selected, editing])

      const textareaFor = (x, y, width, height, key) => h('foreignObject', { x, y, width, height, key },
        h('textarea', {
          autoFocus: true,
          value: editing ? editing.value : '',
          style: {
            width: '100%', height: '100%', boxSizing: 'border-box', padding: '5px',
            border: '1px dashed var(--dsw-alias-brand-primary,#2563eb)', borderRadius: '6px',
            background: 'rgba(255,255,255,.94)', font: 'inherit', fontSize: '12.5px',
            textAlign: 'center', resize: 'none', outline: 'none', color: '#111827',
          },
          onChange: (event) => setEditing((prev) => (prev ? { ...prev, value: event.target.value } : prev)),
          onBlur: () => commitEdit(),
          onKeyDown: (event) => {
            event.stopPropagation()
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
              event.preventDefault()
              commitEdit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setEditing(null)
            }
          },
        }))

      const shapeNode = (shape, isSelected) => {
        const common = {
          key: shape.id,
          fill: tint(shape.color, 0.14),
          stroke: shape.color,
          strokeWidth: isSelected ? 2.6 : 1.6,
          onPointerDown: (event) => onShapeDown(event, shape),
          onDoubleClick: (event) => { event.stopPropagation(); startEdit('shape', shape) },
          style: { cursor: tool === 'select' ? 'move' : tool === 'line' || tool === 'curve' ? 'crosshair' : 'copy' },
        }
        if (shape.type === 'circle') {
          return h('circle', { ...common, cx: shape.x + shape.w / 2, cy: shape.y + shape.h / 2, r: Math.min(shape.w, shape.h) / 2 })
        }
        if (shape.type === 'ellipse') {
          return h('ellipse', { ...common, cx: shape.x + shape.w / 2, cy: shape.y + shape.h / 2, rx: shape.w / 2, ry: shape.h / 2 })
        }
        if (shape.type === 'diamond') {
          const points = [
            [shape.x + shape.w / 2, shape.y],
            [shape.x + shape.w, shape.y + shape.h / 2],
            [shape.x + shape.w / 2, shape.y + shape.h],
            [shape.x, shape.y + shape.h / 2],
          ].map((pair) => pair.join(',')).join(' ')
          return h('polygon', { ...common, points })
        }
        return h('rect', { ...common, x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: 10 })
      }

      const toolbar = h('div', { className: 'sa-canvas-bar' },
        h('span', { className: 'sa-canvas-title' }, t('canvas.title')),
        CANVAS_TOOLS.map((item) => h('button', {
          key: item.id,
          className: 'sa-tool-btn' + (tool === item.id ? ' active' : ''),
          title: t(`canvas.${item.id}`),
          onClick: () => { setTool(item.id); setConnectFrom(null) },
        }, h('span', { className: 'sa-tool-icon' }, item.icon), h('span', { className: 'sa-tool-label' }, t(`canvas.${item.id}`)))),
        h('span', { className: 'sa-spacer' }),
        CANVAS_COLORS.map((value) => h('button', {
          key: value,
          className: 'sa-swatch' + (color === value ? ' active' : ''),
          style: { background: value },
          title: value,
          onClick: () => applyColor(value),
        })),
        h('select', {
          className: 'sa-select',
          value: String(size),
          onChange: (event) => applySize(Number(event.target.value)),
        },
        CANVAS_SIZES.map((value) => h('option', { key: value, value: String(value) },
          `${t('canvas.size')} ${value === CANVAS_SIZES[0] ? 'S' : value === CANVAS_SIZES[1] ? 'M' : 'L'}`))),
        h('button', { className: 'sa-btn', disabled: !selected, onClick: removeSelected }, t('canvas.remove')),
        h('button', { className: 'sa-btn', onClick: clearCanvas }, t('canvas.clear')))

      const canvas = h('div', { className: 'sa-canvas' },
        toolbar,
        h('div', { className: 'sa-canvas-host', ref: hostRef },
          h('svg', {
            ref: svgRef,
            className: 'sa-canvas-svg',
            viewBox: `0 0 ${view.w} ${view.h}`,
            style: { width: `${view.w}px`, height: `${view.h}px` },
            onPointerMove: onSvgMove,
            onPointerUp: onSvgUp,
            onPointerLeave: onSvgUp,
          },
          h('defs', null,
            h('marker', { id: 'sa-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' },
              h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: 'var(--dsw-alias-label-secondary,#94a3b8)' }))),
          h('rect', { className: 'sa-canvas-bg', x: 0, y: 0, width: view.w, height: view.h, fill: 'transparent', onPointerDown: onBackgroundDown }),
          edges.map((edge) => {
            const geometry = edgeGeometry(edge)
            if (!geometry) return null
            const isSelected = selected?.kind === 'edge' && selected.id === edge.id
            const isEditing = editing?.kind === 'edge' && editing.id === edge.id
            return h('g', { key: edge.id },
              h('path', {
                d: geometry.d,
                fill: 'none',
                stroke: edge.color || '#64748b',
                strokeWidth: isSelected ? 2.8 : 1.7,
                markerEnd: 'url(#sa-arrow)',
                onPointerDown: (event) => { event.stopPropagation(); setSelected({ kind: 'edge', id: edge.id }) },
                onDoubleClick: (event) => { event.stopPropagation(); startEdit('edge', edge) },
                style: { cursor: 'pointer' },
              }),
              edge.label && !isEditing
                ? h('g', {
                  onPointerDown: (event) => { event.stopPropagation(); setSelected({ kind: 'edge', id: edge.id }) },
                  style: { cursor: 'pointer' },
                },
                  h('rect', {
                    x: geometry.labelX - 46, y: geometry.labelY - 10, width: 92, height: 20, rx: 9,
                    fill: 'rgba(255,255,255,.94)', stroke: tint(edge.color || '#64748b', 0.35),
                  }),
                  h('text', {
                    x: geometry.labelX, y: geometry.labelY + 1, textAnchor: 'middle', dominantBaseline: 'middle',
                    fontSize: 11, fill: '#374151',
                  }, String(edge.label).length > 14 ? `${String(edge.label).slice(0, 13)}…` : String(edge.label)))
                : null,
              isEditing ? textareaFor(geometry.labelX - 80, geometry.labelY - 15, 160, 32) : null)
          }),
          shapes.map((shape) => {
            const isSelected = selected?.kind === 'shape' && selected.id === shape.id
            const isEditing = editing?.kind === 'shape' && editing.id === shape.id
            const lines = labelLines(shape)
            const lineHeight = 15
            const centerY = shape.y + shape.h / 2 - ((lines.length - 1) * lineHeight) / 2
            return h('g', { key: shape.id },
              shapeNode(shape, isSelected),
              isEditing
                ? textareaFor(shape.x + 6, shape.y + 6, Math.max(40, shape.w - 12), Math.max(30, shape.h - 12))
                : lines.length
                  ? h('text', {
                    textAnchor: 'middle', dominantBaseline: 'middle', fontSize: 12.5, fill: '#1f2937',
                    style: { pointerEvents: 'none', userSelect: 'none' },
                  }, lines.map((line, index) => h('tspan', {
                    key: index, x: shape.x + shape.w / 2, y: centerY + index * lineHeight,
                  }, line)))
                  : null,
              isSelected
                ? h('rect', {
                  x: shape.x + shape.w - 7, y: shape.y + shape.h - 7, width: 10, height: 10, rx: 2,
                  fill: 'var(--dsw-alias-brand-primary,#2563eb)', stroke: '#fff',
                  style: { cursor: 'nwse-resize' },
                  onPointerDown: (event) => {
                    event.stopPropagation()
                    const point = pointOf(event)
                    resizeRef.current = { id: shape.id, startX: point.x, startY: point.y, w: shape.w, h: shape.h, x: shape.x, y: shape.y }
                    setSelected({ kind: 'shape', id: shape.id })
                    try { event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
                  },
                })
                : null)
          })),
          connectFrom ? h('div', { className: 'sa-canvas-hint' }, t('canvas.pickTarget')) : null),
        h('div', { className: 'sa-canvas-foot' }, t('canvas.hint')))

      return canvas
    }

    /** 出站文件：由 DSH 的 SessionMediaReferences 在已鉴权 connection.fetch 上提供 /api/file。 */
    function fileUrl(filePath) {
      return `/api/file?path=${encodeURIComponent(String(filePath ?? ''))}`
    }

    function formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      return `${(value / (1024 * 1024)).toFixed(1)} MB`
    }

    function mediaKind(name) {
      const ext = String(name ?? '').split('.').pop().toLowerCase()
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) return 'image'
      if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) return 'video'
      if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'].includes(ext)) return 'audio'
      return 'file'
    }

    function shortPath(value) {
      const text = String(value ?? '')
      return text.length <= 64 ? text : `…${text.slice(-63)}`
    }

    function fileIcon(kind) {
      if (kind === 'image') return '🖼'
      if (kind === 'video') return '🎬'
      if (kind === 'audio') return '🎵'
      return '📄'
    }

    const TEXT_PREVIEW_EXT = ['txt', 'md', 'markdown', 'json', 'jsonl', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp', 'css', 'scss', 'html', 'htm', 'xml', 'yaml', 'yml', 'toml', 'ini', 'csv', 'tsv', 'log', 'sh', 'ps1', 'bat', 'sql', 'gitignore', 'env']

    function textKind(name) {
      const ext = String(name ?? '').split('.').pop().toLowerCase()
      return TEXT_PREVIEW_EXT.includes(ext)
    }

    /** 预览内容：图片/视频/音频直接播放，PDF 内嵌，文本抓取后展示，其它提示下载。 */
    function ViewerBody({ delivery, t }) {
      const kind = mediaKind(delivery.name)
      const url = fileUrl(delivery.path)
      const ext = String(delivery.name ?? '').split('.').pop().toLowerCase()
      const isPdf = ext === 'pdf'
      const isText = !isPdf && textKind(delivery.name)
      const [text, setText] = useState(null)
      const [state, setState] = useState(isText ? 'loading' : 'media')
      useEffect(() => {
        if (!isText) return undefined
        let alive = true
        setState('loading')
        fetch(url, { credentials: 'same-origin', cache: 'no-store' })
          .then((response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return response.text()
          })
          .then((value) => {
            if (!alive) return
            setText(value.length > 400000 ? `${value.slice(0, 400000)}\n\n… (truncated)` : value)
            setState('text')
          })
          .catch(() => { if (alive) setState('failed') })
        return () => { alive = false }
      }, [url, isText])

      if (kind === 'image') return h('img', { src: url, alt: delivery.name, className: 'sa-viewer-media' })
      if (kind === 'video') return h('video', { src: url, controls: true, autoPlay: true, className: 'sa-viewer-media' })
      if (kind === 'audio') return h('audio', { src: url, controls: true, autoPlay: true, className: 'sa-viewer-audio' })
      if (isPdf) return h('iframe', { src: url, className: 'sa-viewer-frame', title: delivery.name })
      if (isText) {
        if (state === 'loading') return h('div', { className: 'sa-hint' }, t('files.loading'))
        if (state === 'failed') return h('div', { className: 'sa-hint' }, t('files.previewFailed'))
        return h('pre', { className: 'sa-viewer-text' }, text ?? '')
      }
      return h('div', { className: 'sa-hint' }, t('files.previewUnavailable'))
    }

    const VIEWER_MIN_W = 340
    const VIEWER_MIN_H = 240
    const VIEWER_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

    /** 预览浮窗：默认占右半屏，拖标题栏移动，拖四边/四角调整大小。 */
    function FileViewer({ delivery, t, onClose }) {
      const [pos, setPos] = useState(() => {
        const width = Math.max(VIEWER_MIN_W, Math.round((window.innerWidth || 1280) * 0.5))
        return { left: Math.max(0, (window.innerWidth || 1280) - width), top: 48 }
      })
      const [size, setSize] = useState(() => ({
        width: Math.max(VIEWER_MIN_W, Math.round((window.innerWidth || 1280) * 0.5)),
        height: Math.max(VIEWER_MIN_H, Math.round((window.innerHeight || 800) * 0.72)),
      }))
      const motionRef = useRef(null)

      const begin = (mode) => (event) => {
        if (event.button !== undefined && event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
        motionRef.current = {
          mode, pid: event.pointerId, startX: event.clientX, startY: event.clientY,
          left: pos.left, top: pos.top, width: size.width, height: size.height,
        }
      }

      const onMove = (event) => {
        const m = motionRef.current
        if (!m || event.pointerId !== m.pid) return
        const dx = event.clientX - m.startX
        const dy = event.clientY - m.startY
        const maxW = window.innerWidth || 1280
        const maxH = window.innerHeight || 800
        if (m.mode === 'drag') {
          setPos({
            left: Math.min(Math.max(0, m.left + dx), Math.max(0, maxW - size.width)),
            top: Math.min(Math.max(0, m.top + dy), Math.max(0, maxH - size.height)),
          })
          return
        }
        let left = m.left
        let top = m.top
        let width = m.width
        let height = m.height
        if (m.mode.includes('e')) width = m.width + dx
        if (m.mode.includes('s')) height = m.height + dy
        if (m.mode.includes('w')) { width = m.width - dx; left = m.left + dx }
        if (m.mode.includes('n')) { height = m.height - dy; top = m.top + dy }
        if (width < VIEWER_MIN_W) {
          if (m.mode.includes('w')) left = m.left + (m.width - VIEWER_MIN_W)
          width = VIEWER_MIN_W
        }
        if (height < VIEWER_MIN_H) {
          if (m.mode.includes('n')) top = m.top + (m.height - VIEWER_MIN_H)
          height = VIEWER_MIN_H
        }
        left = Math.max(0, left)
        top = Math.max(0, top)
        if (left + width > maxW) width = Math.max(VIEWER_MIN_W, maxW - left)
        if (top + height > maxH) height = Math.max(VIEWER_MIN_H, maxH - top)
        setPos({ left, top })
        setSize({ width, height })
      }

      const end = (event) => {
        if (!motionRef.current || motionRef.current.pid !== event.pointerId) return
        motionRef.current = null
      }

      const url = fileUrl(delivery.path)
      return h('div', {
        className: 'sa-viewer',
        style: { left: `${pos.left}px`, top: `${pos.top}px`, width: `${size.width}px`, height: `${size.height}px` },
      },
      h('div', {
        className: 'sa-viewer-head',
        onPointerDown: begin('drag'),
        onPointerMove: onMove,
        onPointerUp: end,
        onPointerCancel: end,
      },
      h('span', { className: 'sa-viewer-title', title: delivery.path }, delivery.name),
      h('span', { className: 'sa-badge' }, formatBytes(delivery.bytes)),
      h('span', { className: 'sa-spacer' }),
      h('a', {
        className: 'sa-btn',
        href: url,
        download: delivery.name,
        target: '_blank',
        rel: 'noreferrer',
        onPointerDown: (event) => event.stopPropagation(),
      }, t('files.download')),
      h('button', {
        className: 'sa-btn',
        onClick: onClose,
        onPointerDown: (event) => event.stopPropagation(),
      }, t('files.close'))),
      h('div', { className: 'sa-viewer-body' }, h(ViewerBody, { delivery, t })),
      VIEWER_DIRS.map((dir) => h('div', {
        key: dir,
        className: `sa-viewer-handle ${dir}`,
        onPointerDown: begin(dir),
        onPointerMove: onMove,
        onPointerUp: end,
        onPointerCancel: end,
      })))
    }

    /** 文件胶囊里的一行：缩略图/图标 + 名称 + 时间/大小 + 预览/下载/删除。 */
    function FileRow({ delivery, t, onOpen, onDelete }) {
      const kind = mediaKind(delivery.name)
      const url = fileUrl(delivery.path)
      return h('div', {
        className: 'sa-filerow',
        role: 'button',
        tabIndex: 0,
        title: t('files.preview'),
        onClick: () => onOpen(delivery),
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(delivery) } },
      },
      kind === 'image'
        ? h('img', { className: 'sa-filethumb', src: url, alt: delivery.name, loading: 'lazy' })
        : h('div', { className: 'sa-fileicon' }, fileIcon(kind)),
      h('div', { className: 'sa-filerow-main' },
        h('div', { className: 'sa-filename', title: delivery.path }, delivery.name),
        (() => {
          const meta = `${fmtDateTime(delivery.at)} · ${formatBytes(delivery.bytes)}${delivery.caption ? ` · ${delivery.caption}` : ''}`
          return h('div', { className: 'sa-filemeta', title: meta }, meta)
        })()),
      h('button', { className: 'sa-btn', onClick: (event) => { event.stopPropagation(); onOpen(delivery) } }, t('files.preview')),
      h('a', {
        className: 'sa-btn',
        href: url,
        download: delivery.name,
        target: '_blank',
        rel: 'noreferrer',
        onClick: (event) => event.stopPropagation(),
      }, t('files.download')),
      h('button', {
        className: 'sa-filerow-x',
        title: t('files.deleteFile'),
        onClick: (event) => { event.stopPropagation(); onDelete(delivery) },
      }, '×'))
    }

    /** 对话记录条：右侧固定节距轮次刻度，hover 预览、点击跳转，样式对齐常规会话。 */
    function ChatRail(props) {
      const { turns, scrollRef, t } = props
      const [active, setActive] = useState(-1)
      const [preview, setPreview] = useState(null)
      const frameRef = useRef(null)
      const marksRef = useRef([])

      const nodeTop = (node) => {
        const host = scrollRef.current
        if (!node || !host) return 0
        return node.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop
      }

      useEffect(() => {
        const host = scrollRef.current
        if (!host || turns.length < 2) return
        const sync = () => {
          let current = -1
          for (const mark of marksRef.current) {
            if (!mark) continue
            const node = host.querySelector('[data-turn="' + mark.dataset.turn + '"]')
            if (node && nodeTop(node) - 16 <= host.scrollTop) current = Number(mark.dataset.turn)
          }
          setActive(current)
        }
        sync()
        host.addEventListener('scroll', sync, { passive: true })
        return () => host.removeEventListener('scroll', sync)
      }, [turns.length])

      useEffect(() => {
        const frame = frameRef.current
        const host = scrollRef.current
        if (!frame || !host || active < 0) return
        const mark = marksRef.current.find((item) => item && item.dataset.turn === String(active))
        const node = host.querySelector('[data-turn="' + active + '"]')
        if (mark) {
          const top = mark.offsetTop
          const bottom = top + mark.offsetHeight
          if (top < frame.scrollTop) frame.scrollTop = top
          else if (bottom > frame.scrollTop + frame.clientHeight) frame.scrollTop = bottom - frame.clientHeight
        }
      }, [active])

      if (turns.length < 2) return null
      const previewMark = preview
        ? marksRef.current.find((item) => item && item.dataset.turn === String(preview.turn))
        : null
      const previewTop = previewMark && frameRef.current
        ? Math.max(0, previewMark.offsetTop - frameRef.current.scrollTop)
        : 0
      return h('div', { className: 'sa-rail' },
        h('div', { className: 'sa-rail-frame', ref: frameRef },
          turns.map((item, index) => h('button', {
            key: item.turn,
            type: 'button',
            ref: (node) => { marksRef.current[index] = node },
            'data-turn': String(item.turn),
            title: item.prompt,
            'aria-label': 'turn ' + (item.turn + 1),
            className: 'sa-rail-mark' + (item.turn === active ? ' active' : '') + (preview && preview.turn === item.turn ? ' preview' : ''),
            onPointerEnter: () => setPreview(item),
            onPointerLeave: () => setPreview((value) => (value && value.turn === item.turn ? null : value)),
            onClick: () => {
              const host = scrollRef.current
              const node = host ? host.querySelector('[data-turn="' + item.turn + '"]') : null
              if (node && host) host.scrollTo({ top: Math.max(0, nodeTop(node) - 8), behavior: 'smooth' })
              setActive(item.turn)
            },
          }, h('span', { className: 'sa-rail-tick' }))),
          preview ? h('div', { className: 'sa-rail-preview', style: { top: previewTop + 'px' } },
            h('div', { className: 'sa-rail-preview-prompt' }, preview.prompt || ('#' + (preview.turn + 1))),
            preview.response ? h('div', { className: 'sa-rail-preview-response' }, preview.response) : null) : null,
        ))
    }

    /** Poor Agent 图标（与插件 icon.svg 同形，去掉底色块）。 */
    const PA_ICON = h('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true', focusable: 'false' },
      h('circle', { cx: 32, cy: 18, r: 7, fill: 'currentColor' }),
      h('circle', { cx: 18, cy: 44, r: 6, fill: 'currentColor', opacity: 0.65 }),
      h('circle', { cx: 46, cy: 44, r: 6, fill: 'currentColor', opacity: 0.65 }),
      h('path', { d: 'M32 25v8M32 33l-10 6M32 33l10 6', fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' }))

    /** 会话树胶囊：放在面板头部（不占对话区），点击打开可视化树。 */
    function SessionTreeCapsule(props) {
      const { t, onOpen } = props
      return h('button', {
        type: 'button',
        className: 'sa-tree-capsule',
        title: t('tree.title'),
        onClick: onOpen,
      }, PA_ICON, null)
    }

    /**
     * 会话树弹层：小圆圈节点 + 连线组成树；节点 = 会话轮次 / 分支起点。
     * 点击节点定位（当前会话滚到该轮，其它会话切过去）；双击节点或线条编辑注释（仅草稿，不改变定位）。
     */
    function SessionTree(props) {
      const { open, onClose, rootId, rootTitle, branches, treeTurns, annotations, currentId, turns, onJumpTurn, onOpenBranch, onAnnotate, t } = props
      const [hover, setHover] = React.useState(null)
      const [editing, setEditing] = React.useState(null)
      if (!open) return null

      const nodeNotes = annotations?.nodes ?? {}
      const edgeNotes = annotations?.edges ?? {}
      const chainOf = (sessionId) => {
        const stored = treeTurns?.[sessionId]
        if (Array.isArray(stored) && stored.length) return stored
        if (sessionId === currentId) return turns.map((item) => ({ turn: item.turn, seq: item.seq, text: item.prompt, time: item.time }))
        return []
      }
      const ordered = [...(branches ?? [])].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
      const sessions = [{ id: rootId, depth: 0, forkTurn: 0, title: rootTitle || rootId }]
      for (const branch of ordered) {
        const parent = sessions.find((item) => item.id === branch.parentId)
        sessions.push({
          id: branch.sessionId,
          parentId: branch.parentId,
          depth: (parent?.depth ?? 0) + 1,
          forkTurn: typeof branch.turn === 'number' ? branch.turn : 0,
          title: branch.title || branch.sessionId,
        })
      }
      const stepX = 190
      const stepY = 46
      const topPad = 40
      const xOf = (session) => 80 + session.depth * stepX
      const yOf = (session, turnIndex) => {
        if (!session.parentId) return topPad + turnIndex * stepY
        const parent = sessions.find((item) => item.id === session.parentId)
        const parentChain = chainOf(parent?.id)
        const forkIndex = Math.max(0, Math.min(Math.max(parentChain.length - 1, 0), session.forkTurn))
        return yOf(parent, forkIndex) + (turnIndex + 1) * stepY
      }
      const nodes = []
      const edges = []
      for (const session of sessions) {
        const chain = chainOf(session.id)
        const list = chain.length ? chain : [{ turn: session.forkTurn ?? 0, text: session.title || '', time: null }]
        list.forEach((item, index) => {
          const key = session.id + ':' + index
          const x = xOf(session)
          const y = yOf(session, index)
          nodes.push({
            key,
            sessionId: session.id,
            sessionTitle: session.title,
            index,
            turn: item.turn,
            text: item.text || '',
            time: item.time,
            x,
            y,
            branchRoot: Boolean(session.parentId) && index === 0,
            current: session.id === currentId,
          })
          if (index > 0) {
            edges.push({
              key: 'e:' + session.id + ':' + index,
              kind: 'chain',
              x1: x,
              y1: yOf(session, index - 1),
              x2: x,
              y2: y,
              text: '#' + (item.turn + 1),
            })
          }
          if (session.parentId && index === 0) {
            const parent = sessions.find((item2) => item2.id === session.parentId)
            const parentChain = chainOf(parent?.id)
            const forkIndex = Math.max(0, Math.min(Math.max(parentChain.length - 1, 0), session.forkTurn))
            edges.push({
              key: 'f:' + session.id,
              kind: 'fork',
              x1: xOf(parent),
              y1: yOf(parent, forkIndex),
              x2: x,
              y2: y,
              text: session.title,
            })
          }
        })
      }
      const width = Math.max(...nodes.map((node) => node.x), xOf(sessions[0]) + 240) + 120
      const height = Math.max(...nodes.map((node) => node.y), topPad + stepY) + 60
      const label = (text, max = 22) => {
        const value = String(text ?? '').replace(/\s+/g, ' ').trim()
        return value.length > max ? value.slice(0, max) + '…' : value
      }
      const activate = (node) => {
        if (node.sessionId === currentId) {
          onJumpTurn(node.turn)
          return
        }
        const branch = (branches ?? []).find((item) => item.sessionId === node.sessionId)
        if (branch) onOpenBranch(branch)
      }
      // 编辑框始终从空白开始：注释是新的草稿，不回填节点/线条文字。
      const startEdit = (kind, key, x, y) => {
        setHover(null)
        setEditing({ kind, key, value: '', x, y })
      }
      const commitEdit = () => {
        const draft = editing
        setEditing(null)
        if (!draft) return
        if (typeof onAnnotate === 'function') onAnnotate(draft.kind, draft.key, draft.value)
      }
      // 悬停浮层：节点显示该轮的完整原文（不截断），注释显示完整注释。
      const tooltip = hover && (hover.kind === 'node' || hover.kind === 'note')
        ? h('div', {
          className: 'sa-tree-tip',
          style: {
            left: Math.max(4, Math.min(hover.x + 16, width - 300)) + 'px',
            top: Math.max(4, Math.min(hover.y - 8, height - 90)) + 'px',
          },
        },
          h('div', { className: 'sa-tree-tip-idx' },
            hover.kind === 'note' ? t('tree.annotate') : hover.branchRoot ? t('tree.branches') : '#' + (hover.turn + 1)),
          h('div', null, String(hover.text ?? '')),
          hover.kind === 'node' && hover.time ? h('div', { className: 'sa-tree-tip-idx' }, String(hover.time)) : null)
        : null

      return h('div', {
        className: 'sa-tree-overlay',
        onClick: (event) => { if (event.target === event.currentTarget) onClose() },
      },
        h('div', { className: 'sa-tree-card' },
          h('div', { className: 'sa-tree-head' },
            h('span', null, t('tree.title')),
            h('span', { className: 'sa-tree-hint' }, t('tree.annotateHint')),
            h('button', { type: 'button', className: 'sa-tree-close', title: t('tree.close'), onClick: onClose }, '×')),
          h('div', { className: 'sa-tree-body' },
            h('svg', { className: 'sa-tree-svg', width, height, viewBox: '0 0 ' + width + ' ' + height },
              edges.map((edge) => h('g', { key: edge.key },
                h('line', {
                  className: 'sa-tree-link' + (edge.kind === 'fork' ? ' branch' : ''),
                  x1: edge.x1,
                  y1: edge.y1,
                  x2: edge.x2,
                  y2: edge.y2,
                }),
                h('line', {
                  className: 'sa-tree-note-hit',
                  x1: edge.x1,
                  y1: edge.y1,
                  x2: edge.x2,
                  y2: edge.y2,
                  stroke: 'transparent',
                  strokeWidth: 12,
                  onContextMenu: (event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    startEdit('edge', edge.key, (edge.x1 + edge.x2) / 2 + 6, (edge.y1 + edge.y2) / 2)
                  },
                }),
                edgeNotes[edge.key]
                  ? h('text', {
                    className: 'sa-tree-note',
                    x: (edge.x1 + edge.x2) / 2 + 6,
                    y: (edge.y1 + edge.y2) / 2 - 6,
                    onMouseEnter: (event) => { event.stopPropagation(); setHover({ kind: 'note', x: (edge.x1 + edge.x2) / 2 + 14, y: (edge.y1 + edge.y2) / 2 + 2, text: edgeNotes[edge.key] }) },
                    onMouseLeave: (event) => { event.stopPropagation(); setHover(null) },
                    onContextMenu: (event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      startEdit('edge', edge.key, (edge.x1 + edge.x2) / 2 + 6, (edge.y1 + edge.y2) / 2)
                    },
                  },
                    h('title', null, edgeNotes[edge.key]),
                    label(edgeNotes[edge.key], 26))
                  : null)),
              nodes.map((node) => h('g', {
                key: node.key,
                className: 'sa-tree-node' + (node.current ? ' on' : '') + (node.branchRoot ? ' branch-root' : ''),
                onMouseEnter: () => setHover({ kind: 'node', ...node }),
                onMouseLeave: () => setHover(null),
              },
                h('circle', {
                  cx: node.x,
                  cy: node.y,
                  r: node.branchRoot ? 7 : 5.5,
                  onClick: (event) => { event.stopPropagation(); activate(node) },
                  onContextMenu: (event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    startEdit('node', node.key, node.x + 12, node.y - 10)
                  },
                }),
                h('text', {
                  className: 'sa-tree-label',
                  x: node.x + 10,
                  y: node.y + 3.5,
                  // 单击文字跳转；右键文字进入注释编辑。
                  onClick: (event) => {
                    event.stopPropagation()
                    activate(node)
                  },
                  onContextMenu: (event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    startEdit('node', node.key, node.x + 12, node.y - 10)
                  },
                },
                  h('title', null, node.branchRoot
                    ? node.sessionTitle
                    : '#' + (node.turn + 1) + (node.text ? ' ' + node.text : '')),
                  node.branchRoot ? label(node.sessionTitle, 14) : '#' + (node.turn + 1) + (node.text ? ' ' + label(node.text, 20) : '')),
                nodeNotes[node.key]
                  ? h('text', {
                    className: 'sa-tree-note',
                    x: node.x + 10,
                    y: node.y + 16,
                    onMouseEnter: (event) => { event.stopPropagation(); setHover({ kind: 'note', x: node.x + 18, y: node.y + 6, text: nodeNotes[node.key] }) },
                    onMouseLeave: (event) => { event.stopPropagation(); setHover(null) },
                    onContextMenu: (event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      startEdit('node', node.key, node.x + 12, node.y - 10)
                    },
                  },
                    h('title', null, nodeNotes[node.key]),
                    label(nodeNotes[node.key], 26))
                  : null)),
              ),
            editing
              ? h('div', {
                // 编辑框是普通 HTML 浮层（不再塞进 foreignObject），避免被裁剪。
                className: 'sa-tree-editor',
                style: {
                  left: Math.max(4, Math.min(editing.x, width - 300)) + 'px',
                  top: Math.max(4, Math.min(editing.y - 20, height - 56)) + 'px',
                },
              },
                h('input', {
                  autoFocus: true,
                  value: editing.value,
                  placeholder: t('tree.annotate'),
                  onChange: (event) => setEditing((state) => (state ? { ...state, value: event.target.value } : state)),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') { event.preventDefault(); commitEdit() }
                    if (event.key === 'Escape') { event.preventDefault(); setEditing(null) }
                  },
                }),
                h('button', { type: 'button', className: 'primary', onClick: commitEdit }, 'OK'),
                h('button', { type: 'button', onClick: () => { setEditing(null); if (editing) onAnnotate(editing.kind, editing.key, '') } }, t('tree.reset')))
              : null,
            tooltip)))
    }

    // ---- chat message rendering -------------------------------------------
    const MD_INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*[^*\n]+\*)/g

    function renderInline(text, keyBase) {
      const out = []
      let last = 0
      let match
      let index = 0
      MD_INLINE.lastIndex = 0
      while ((match = MD_INLINE.exec(text))) {
        if (match.index > last) out.push(text.slice(last, match.index))
        const token = match[0]
        const key = keyBase + '-' + (index++)
        if (token.startsWith('**') || token.startsWith('__')) {
          out.push(h('strong', { key }, token.slice(2, -2)))
        } else if (token.startsWith('`')) {
          out.push(h('code', { key, className: 'sa-code' }, token.slice(1, -1)))
        } else if (token.startsWith('[')) {
          const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token)
          if (link) out.push(h('a', { key, href: link[2], target: '_blank', rel: 'noreferrer' }, link[1]))
          else out.push(token)
        } else {
          out.push(h('em', { key }, token.slice(1, -1)))
        }
        last = match.index + token.length
      }
      if (last < text.length) out.push(text.slice(last))
      return out
    }

    const MD_LIST = /^\s*([-*+]|\d+[.)])\s+/
    const MD_HEAD = /^(#{1,4})\s+(.+?)\s*$/
    const MD_TABLE_DIV = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/
    const MD_FENCE = /^\s*(```|~~~)/

    function parseMarkdown(text) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (!line.trim()) { i += 1; continue }
        const fence = MD_FENCE.exec(line)
        if (fence) {
          const marker = fence[1]
          const lang = line.trim().slice(3).trim()
          const body = []
          i += 1
          while (i < lines.length && lines[i].trim() !== marker) { body.push(lines[i]); i += 1 }
          i += 1
          blocks.push(h('pre', { key: 'b' + blocks.length, className: 'sa-pre' },
            lang ? h('div', { className: 'sa-pre-lang' }, lang) : null,
            h('code', null, body.join('\n'))))
          continue
        }
        const head = MD_HEAD.exec(line)
        if (head) {
          const level = head[1].length
          blocks.push(h('div', { key: 'b' + blocks.length, className: 'sa-h sa-h' + level },
            ...renderInline(head[2], 'h' + blocks.length)))
          i += 1
          continue
        }
        if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
          blocks.push(h('div', { key: 'b' + blocks.length, className: 'sa-hr' }))
          i += 1
          continue
        }
        if (line.trim().startsWith('>')) {
          const quote = []
          while (i < lines.length && lines[i].trim().startsWith('>')) {
            quote.push(lines[i].trim().replace(/^>\s?/, ''))
            i += 1
          }
          blocks.push(h('blockquote', { key: 'b' + blocks.length, className: 'sa-quote' },
            quote.map((entry, index) => h('div', { key: index }, ...renderInline(entry, 'q' + blocks.length + '-' + index)))))
          continue
        }
        if (MD_LIST.test(line)) {
          const ordered = /^\s*\d+[.)]/.test(line)
          const items = []
          while (i < lines.length && MD_LIST.test(lines[i])) {
            items.push(h('li', { key: items.length },
              ...renderInline(lines[i].replace(MD_LIST, ''), 'l' + blocks.length + '-' + items.length)))
            i += 1
          }
          blocks.push(h(ordered ? 'ol' : 'ul', { key: 'b' + blocks.length, className: 'sa-list' }, items))
          continue
        }
        if (line.includes('|') && MD_TABLE_DIV.test(lines[i + 1] || '')) {
          const splitRow = (value) => value.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
          const headCells = splitRow(line)
          const rows = []
          i += 2
          while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
            rows.push(splitRow(lines[i]))
            i += 1
          }
          blocks.push(h('div', { key: 'b' + blocks.length, className: 'sa-table-wrap' },
            h('table', { className: 'sa-table' },
              h('thead', null, h('tr', null, headCells.map((cell, index) =>
                h('th', { key: index }, ...renderInline(cell, 't' + blocks.length + 'h' + index))))),
              h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex }, row.map((cell, cellIndex) =>
                h('td', { key: cellIndex }, ...renderInline(cell, 't' + blocks.length + 'r' + rowIndex + 'c' + cellIndex)))))))))
          continue
        }
        const para = []
        while (i < lines.length) {
          const current = lines[i]
          if (!current.trim()) break
          if (MD_FENCE.test(current) || MD_HEAD.test(current) || /^\s*(---+|\*\*\*+|___+)\s*$/.test(current)) break
          if (current.trim().startsWith('>') || MD_LIST.test(current)) break
          if (current.includes('|') && MD_TABLE_DIV.test(lines[i + 1] || '')) break
          para.push(current.trim())
          i += 1
        }
        if (para.length) blocks.push(h('p', { key: 'b' + blocks.length, className: 'sa-p' },
          ...renderInline(para.join('\n'), 'p' + blocks.length)))
      }
      return blocks
    }

    function MarkdownMessage(props) {
      const { text, live } = props
      const blocks = useMemo(() => parseMarkdown(text), [text])
      return h('div', { className: 'sa-md' + (live ? ' live' : '') }, ...blocks)
    }

    function groupChat(rows) {
      const out = []
      for (const row of rows) {
        if (row.kind === 'tool') {
          const last = out[out.length - 1]
          if (last && last.kind === 'tools') last.items.push(row)
          else out.push({ kind: 'tools', items: [row] })
        } else {
          out.push(row)
        }
      }
      return out
    }

    function ChatMessage(props) {
      const { row, t, thinkingOn } = props
      if (row.kind === 'tools') {
        return h('details', { className: 'sa-tools' },
          h('summary', { className: 'sa-tools-head' },
            h('span', { className: 'sa-tools-icon' }, '⚙'),
            h('span', null, t('chat.tools') + ' ' + row.items.length)),
          h('div', { className: 'sa-tools-body' },
            row.items.map((item, index) => h('div', { className: 'sa-tool', key: index },
              h('b', null, item.name), item.args ? ' ' + item.args : ''))))
      }
      const user = row.kind === 'user'
      const branchable = Boolean(row.tail)
        && typeof row.seq === 'number'
        && !(props.running && row.turn === props.activeTurn)
      return h('div', {
        className: 'sa-msg ' + (user ? 'user' : 'assistant'),
        'data-turn': user && row.turn !== undefined ? String(row.turn) : undefined,
      },
        h('div', { className: 'sa-who' },
          (user ? t('chat.you') : 'Poor Agent') + ' · ' + fmtTime(row.time) + (row.live ? ' · ' + t('chat.thinking') : '')),
        user
          ? h('div', { className: 'sa-bubble' }, row.text)
          : h('div', null,
            !user && thinkingOn && row.thinking
              ? h('details', { className: 'sa-think' },
                h('summary', { className: 'sa-think-head' }, t('chat.reasoning')),
                h('div', { className: 'sa-think-body' }, row.thinking))
              : null,
            row.text ? h(MarkdownMessage, { text: row.text, live: row.live }) : null,
            !user && typeof props.onBranch === 'function'
              ? h('button', {
                type: 'button',
                className: 'sa-branch',
                title: branchable ? t('chat.branch') : t('chat.branchUnavailable'),
                disabled: !branchable || Boolean(props.branching),
                onClick: () => { if (branchable && !props.branching) props.onBranch(row) },
              }, PA_ICON, ' ' + t('chat.branch'))
              : null))
    }

    function Dashboard(props) {
      const { t, ctx } = props
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState('')
      const [routerId, setRouterId] = useState(null)
      const [ready, setReady] = useState(false)
      const [chatError, setChatError] = useState('')
      const [chatRetry, setChatRetry] = useState(0)
      const [draft, setDraft] = useState('')
      const [sending, setSending] = useState(false)
      const [tick, setTick] = useState(0)
      const [sessionState, setSessionState] = useState(null)
      const [staged, setStaged] = useState([])
      const [uploading, setUploading] = useState(false)
      const [dragOver, setDragOver] = useState(false)
      const [filesOpen, setFilesOpen] = useState(false)
      const [memoryOpen, setMemoryOpen] = useState(false)
      const [filesGroup, setFilesGroup] = useState(null)
      const [boardAll, setBoardAll] = useState(false)
      const [ticketFilter, setTicketFilter] = useState('active')
      const [thinkingOn, setThinkingOn] = useState(() => {
        try { return window.localStorage.getItem('dsh.super-agent.thinking') === '1' } catch { return false }
      })
      const [treeOpen, setTreeOpen] = useState(false)
      const [branching, setBranching] = useState(false)
      const [reuseOpen, setReuseOpen] = useState(null)
      const [reuseDraft, setReuseDraft] = useState({ title: '', brief: '' })
      const [viewer, setViewer] = useState(null)
      const fileListRef = useRef(null)
      const fileInputRef = useRef(null)
      const referenceRef = useRef(null)
      const aliveRef = useRef(true)
      const currentIdRef = useRef(null)
      const chatAttemptsRef = useRef(0)
      const pushedTurnsRef = useRef('')

      useEffect(() => () => { aliveRef.current = false }, [])

      const boardSeqRef = useRef(0)
      const refreshBoard = async () => {
        const seq = ++boardSeqRef.current
        try {
          const value = await callState(ctx)
          if (!aliveRef.current) return value
          // 后发先至的旧响应不能覆盖新快照（切换工作流/快速刷新时常见）。
          if (seq === boardSeqRef.current) setSnapshot(value)
          return value
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.load')}: ${String(cause?.message ?? cause)}`)
          return null
        }
      }

      // 读取工单看板，并决定前台绑定哪个会话。
      useEffect(() => {
        let cancelled = false
        ;(async () => {
          const value = await refreshBoard()
          if (cancelled || !aliveRef.current) return
          let id = value?.routerSessionId ?? null
          if (!id) {
            try { id = window.localStorage.getItem(STORAGE_KEY) } catch { id = null }
          }
          if (!id) {
            const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
            if (sessions && typeof sessions.create === 'function') {
              try {
                id = await sessions.create({ agentPreset: 'super-agent-router' })
                try { window.localStorage.setItem(STORAGE_KEY, id) } catch { /* ignore */ }
                void bindRouter(ctx, id)
                await refreshBoard()
              } catch (cause) {
                if (aliveRef.current) setError(`创建前台会话失败: ${String(cause?.message ?? cause)}`)
              }
            }
          } else {
            try { window.localStorage.setItem(STORAGE_KEY, id) } catch { /* ignore */ }
            if (value?.routerSessionId !== id) void bindRouter(ctx, id)
          }
          if (!cancelled && aliveRef.current && id) setRouterId(id)
        })()
        const timer = setInterval(() => { void refreshBoard() }, BOARD_POLL_MS)
        return () => { cancelled = true; clearInterval(timer) }
      }, [])

      // 持有前台会话引用，并跟随其事件窗口刷新聊天。
      useEffect(() => {
        if (!routerId) return undefined
        currentIdRef.current = routerId
        const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
        if (!sessions || typeof sessions.retain !== 'function') {
          setError('sessions 服务不可用')
          return undefined
        }
        const noteFailure = (message) => {
          if (!aliveRef.current) return
          setReady(false)
          setChatError(message)
          if (chatAttemptsRef.current < 2) {
            chatAttemptsRef.current += 1
            const delay = 1200 * chatAttemptsRef.current
            window.setTimeout(() => {
              if (aliveRef.current) setChatRetry((value) => value + 1)
            }, delay)
          }
        }
        let reference = null
        let disposed = false
        try {
          reference = sessions.retain(routerId, { source: 'gateway' })
          referenceRef.current = reference
        } catch (cause) {
          noteFailure(`打开前台会话失败: ${String(cause?.message ?? cause)}`)
          return undefined
        }
        reference.ready.then(() => {
          if (!disposed && aliveRef.current) {
            chatAttemptsRef.current = 0
            setChatError('')
            setReady(true)
            setTick((value) => value + 1)
          }
        }).catch((cause) => {
          if (!disposed) noteFailure(`前台会话加载失败: ${String(cause?.message ?? cause)}`)
        })
        let lastRevision = -1
        let lastRunning = null
        const timer = setInterval(() => {
          if (disposed || !aliveRef.current) return
          try {
            const window = reference.binding.eventSource.getSnapshot()
            const state = reference.binding.session.getSnapshot()
            if (window.revision !== lastRevision || state.running !== lastRunning) {
              lastRevision = window.revision
              lastRunning = state.running
              setSessionState(state)
              setTick((value) => value + 1)
            }
          } catch { /* 忽略瞬时读取失败 */ }
        }, CHAT_POLL_MS)
        return () => {
          disposed = true
          clearInterval(timer)
          if (referenceRef.current === reference) referenceRef.current = null
          try { reference.release() } catch { /* ignore */ }
        }
      }, [routerId, chatRetry])

      useEffect(() => { chatAttemptsRef.current = 0 }, [routerId])

      const rows = useMemo(() => {
        const reference = referenceRef.current
        if (!reference) return []
        try { return readChat(reference.binding.eventSource.getSnapshot().entries) } catch { return [] }
      }, [tick])

      const displayRows = useMemo(() => groupChat(rows), [rows])

      const railTurns = useMemo(() => {
        const list = []
        for (let index = 0; index < rows.length; index++) {
          const row = rows[index]
          if (row.kind !== 'user') continue
          let response = ''
          for (let next = index + 1; next < rows.length; next++) {
            const item = rows[next]
            if (item.kind === 'user') break
            if (item.kind === 'assistant') response += (response ? '\n' : '') + item.text
          }
          list.push({ turn: row.turn, prompt: row.text, response: response.trim().slice(0, 240), time: row.time, seq: typeof row.seq === 'number' ? row.seq : null })
        }
        return list
      }, [rows])

      // 聊天区跟随最新消息：留在底部时自动滚动；往上翻历史时不打扰。
      const chatScrollRef = useRef(null)
      const stickRef = useRef(true)
      const lastRow = rows[rows.length - 1]
      const deliveries = Array.isArray(snapshot?.deliveries) ? snapshot.deliveries : []
      useEffect(() => {
        const el = chatScrollRef.current
        if (!el) return
        if (stickRef.current) el.scrollTop = el.scrollHeight
      }, [rows.length, lastRow?.text?.length ?? 0, Boolean(sessionState?.running)])

      // 文件胶囊展开时，列表自动滚到最新一条。
      useEffect(() => {
        const el = fileListRef.current
        if (el && filesOpen) el.scrollTop = el.scrollHeight
      }, [filesOpen, deliveries.length])

      const running = Boolean(sessionState?.running)
      const sessions = Array.isArray(snapshot?.sessions) ? snapshot.sessions : []

      // ---- 会话树 / 会话分支 ------------------------------------------------
      const allBranches = Array.isArray(snapshot?.branches) ? snapshot.branches : []
      const branchRoot = (() => {
        let id = routerId
        const seen = new Set()
        while (id && !seen.has(id)) {
          seen.add(id)
          const node = allBranches.find((branch) => branch.sessionId === id)
          if (!node) return id
          if (!node.parentId || node.parentId === node.sessionId) return node.workflowId || node.sessionId
          id = node.parentId
        }
        return id || routerId
      })()
      const treeBranches = allBranches.filter((branch) => branch.workflowId === branchRoot || branch.parentId === branchRoot)
      const treeTurnMap = (snapshot && typeof snapshot.treeTurns === 'object' && snapshot.treeTurns) || {}
      const treeNotes = (snapshot && typeof snapshot.annotations === 'object' && snapshot.annotations) || { nodes: {}, edges: {} }
      // 把每轮登记进 Host（会话树数据），这样切到分支后仍能看到整棵树。
      React.useEffect(() => {
        if (!routerId || !railTurns.length) return
        const digest = routerId + ':' + railTurns.map((item) => item.turn + ':' + (item.seq ?? '')).join(',')
        if (digest === pushedTurnsRef.current) return
        pushedTurnsRef.current = digest
        void callRpc(ctx, 'tree-turns', {
          sessionId: routerId,
          turns: railTurns.slice(-200).map((item) => ({ turn: item.turn, seq: item.seq, text: item.prompt, time: item.time })),
        }).catch(() => { /* 诊断用途，失败不影响聊天 */ })
      }, [routerId, railTurns])
      // 打开会话树时刷新一次，拿到最新的 treeTurns/annotations。
      React.useEffect(() => {
        if (treeOpen) void refreshBoard()
      }, [treeOpen])
      const annotate = async (kind, key, text) => {
        try {
          await callRpc(ctx, 'tree-annotate', { kind, key, text: text ?? '' })
          await refreshBoard()
        } catch (cause) {
          setChatError(String(cause?.message ?? cause))
        }
      }
      const activeTurn = (() => {
        let turn = -1
        for (const row of rows) if (row.kind === 'user') turn = row.turn
        return turn
      })()
      const jumpTurn = (turn) => {
        const host = chatScrollRef.current
        const node = host ? host.querySelector('[data-turn="' + turn + '"]') : null
        if (node && host) {
          host.scrollTo({
            top: Math.max(0, node.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop - 8),
            behavior: 'smooth',
          })
        }
      }
      const openBranch = async (branch) => {
        if (!branch || branch.sessionId === routerId) return
        try { window.localStorage.setItem(STORAGE_KEY, branch.sessionId) } catch { /* ignore */ }
        try {
          void bindRouter(ctx, branch.sessionId, { title: branch.title || undefined })
          setRouterId(branch.sessionId)
          setTreeOpen(false)
          await refreshBoard()
        } catch (cause) {
          setChatError(`${t('chat.branchFailed')}: ${String(cause?.message ?? cause)}`)
        }
      }
      const doBranch = async (row) => {
        if (!routerId || !row || typeof row.seq !== 'number') return
        const service = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
        if (!service || typeof service.fork !== 'function') {
          setChatError(t('chat.branchFailed'))
          return
        }
        setBranching(true)
        try {
          const childId = await service.fork({ sessionId: routerId, atSeq: row.seq, increaseTitle: true })
          const title = String(row.text || '').replace(/\s+/g, ' ').trim().slice(0, 40)
          try {
            await callRpc(ctx, 'branch-add', {
              sessionId: childId,
              parentId: routerId,
              workflowId: branchRoot || routerId,
              atSeq: row.seq,
              turn: typeof row.turn === 'number' ? row.turn : null,
              title,
            })
          } catch { /* 树记录失败不阻塞切换 */ }
          try { window.localStorage.setItem(STORAGE_KEY, childId) } catch { /* ignore */ }
          void bindRouter(ctx, childId, { title })
          setRouterId(childId)
          setTreeOpen(true)
          await refreshBoard()
        } catch (cause) {
          setChatError(`${t('chat.branchFailed')}: ${String(cause?.message ?? cause)}`)
        } finally {
          setBranching(false)
        }
      }

      const memorySections = Array.isArray(snapshot?.memory?.sections) ? snapshot.memory.sections : []
      const memoryEntries = Number(snapshot?.memory?.entries) || 0
      const memoryMax = Number(snapshot?.memory?.max) || 0
      const allTickets = Array.isArray(snapshot?.tickets) ? snapshot.tickets : []
      const workflowStats = (sessionId) => {
        const rows = sessionId
          ? allTickets.filter((ticket) => (ticket.routerSessionId || routerId) === sessionId)
          : allTickets
        const count = (statusList) => rows.filter((ticket) => statusList.includes(ticket.status)).length
        return {
          total: rows.length,
          running: count(['running', 'progress']),
          waiting: count(['waiting', 'blocked']),
          done: count(['done']),
          failed: count(['failed']),
        }
      }
      const allStats = workflowStats(null)
      const workflowLabels = {}
      for (const item of sessions) workflowLabels[item.sessionId] = item.title || t('workflow.untitled')
      // 工作流隔离：只显示当前 Router 的工单；「全部」模式下汇总所有工作流的工单。
      const scopedTickets = (boardAll
        ? allTickets
        : allTickets.filter((ticket) => !ticket.routerSessionId || ticket.routerSessionId === routerId)
      ).slice()
      // 归档过滤：默认只看活跃工单；「已归档」看一次性 Worker 的历史记录。
      const tickets = scopedTickets.filter((ticket) => {
        if (ticketFilter === 'archived') return Boolean(ticket.archivedAt)
        if (ticketFilter === 'all') return true
        return !ticket.archivedAt
      })
      // 新任务排在列表下方、旧任务在上方，列表内可滚动。
      const ticketsRef = useRef(null)
      useEffect(() => {
        const el = ticketsRef.current
        if (el) el.scrollTop = el.scrollHeight
      }, [tickets.length])
      const counts = tickets.reduce((acc, ticket) => {
        const key = ticket.status === 'progress' ? 'running' : ticket.status
        acc[key] = (acc[key] ?? 0) + 1
        return acc
      }, {})
      const approvals = Array.isArray(snapshot?.pendingApprovals) ? snapshot.pendingApprovals : []
      const presets = Array.isArray(snapshot?.presets) ? snapshot.presets : []
      const capabilities = Array.isArray(snapshot?.tickets)
        ? snapshot.tickets.filter((ticket) => ticket && ticket.pendingCapability)
        : []
      const pendingOps = Array.isArray(snapshot?.pendingOps) ? snapshot.pendingOps : []

      const act = async (method, payload = {}) => {
        try {
          await callRpc(ctx, method, payload)
          await refreshBoard()
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.action')}: ${String(cause?.message ?? cause)}`)
        }
      }

      const currentWorkflow = sessions.find((item) => item.sessionId === routerId)
      // 交付区：先按工作流分组，点进某个工作流再看它名下的文件。
      const deliveryGroups = (() => {
        const map = new Map()
        for (const item of deliveries) {
          const key = item.routerSessionId || '__legacy__'
          let group = map.get(key)
          if (!group) {
            const sessionId = item.routerSessionId || null
            const title = sessionId
              ? (workflowLabels[sessionId] || `${t('workflow.untitled')} ${String(sessionId).slice(-6)}`)
              : t('files.legacyGroup')
            group = { key, sessionId, title, items: [] }
            map.set(key, group)
          }
          group.items.push(item)
        }
        const groups = Array.from(map.values())
        for (const group of groups) {
          group.items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
          group.count = group.items.length
          group.latestAt = group.items[0]?.at || null
        }
        groups.sort((a, b) => String(b.latestAt || '').localeCompare(String(a.latestAt || '')))
        return groups
      })()
      const activeDeliveryGroup = filesGroup ? deliveryGroups.find((group) => group.key === filesGroup) || null : null

      const deleteDelivery = async (item) => {
        if (!window.confirm(t('files.deleteConfirm'))) return
        await act('delivery-delete', { deliveryId: item.id })
        if (viewer && viewer.id === item.id) setViewer(null)
      }
      const deleteDeliveryGroup = async (group) => {
        if (!window.confirm(t('files.deleteGroupConfirm'))) return
        await act('delivery-workflow-delete', { sessionId: group.sessionId })
        setFilesGroup(null)
      }

      const workflowRows = (() => {
        const rows = sessions.slice()
        const known = new Set(rows.map((row) => row.sessionId))
        for (const ticket of allTickets) {
          const sessionId = ticket.routerSessionId
          if (!sessionId || known.has(sessionId)) continue
          known.add(sessionId)
          rows.push({ sessionId, title: ticket.routerTitle || t('workflow.untitled'), ticketCount: 0 })
        }
        if (routerId && !known.has(routerId)) {
          rows.unshift({
            sessionId: routerId,
            title: t('workflow.untitled'),
            ticketCount: (snapshot?.tickets || []).length,
          })
        }
        return rows
      })()

      const resetChat = () => {
        setReady(false)
        setStaged([])
        setDraft('')
        setSessionState(null)
        // 立刻丢掉旧会话引用并重算聊天行，避免切换工作流时短暂显示上一个工作流的消息。
        referenceRef.current = null
        setTick((value) => value + 1)
      }

      // 切换工作流：换绑 Router 会话，聊天与工单看板一起切到该工作流
      const switchWorkflow = async (sessionId) => {
        if (!sessionId || sessionId === routerId) { setBoardAll(false); return }
        setBoardAll(false)
        try {
          await callRpc(ctx, 'bind', { sessionId })
          try { window.localStorage.setItem(STORAGE_KEY, sessionId) } catch { /* ignore */ }
          resetChat()
          setRouterId(sessionId)
          await refreshBoard()
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.action')}: ${String(cause?.message ?? cause)}`)
        }
      }

      // 重命名指定工作流：双击工作流
      const [renaming, setRenaming] = useState(null)
      const [wfExpanded, setWfExpanded] = useState(false)
      const renameCommitRef = useRef(false)
      const startRename = (item) => {
        if (!item || !item.sessionId) return
        renameCommitRef.current = false
        setRenaming({ sessionId: item.sessionId, value: item.title || '' })
      }
      const finishRename = async () => {
        if (renameCommitRef.current) return
        renameCommitRef.current = true
        const current = renaming
        setRenaming(null)
        if (!current) return
        const title = String(current.value || '').replace(/\s+/g, ' ').trim().slice(0, 60)
        if (!title) return
        const item = workflowRows.find((row) => row.sessionId === current.sessionId)
        if ((item?.title || '') === title) return
        try {
          await callRpc(ctx, 'rename-workflow', { sessionId: current.sessionId, title })
          await refreshBoard()
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.action')}: ${String(cause?.message ?? cause)}`)
        }
      }

      // 删除工作流：连同它的工单记录一起移除；运行中的工单会被 Host 半拒绝
      const deleteWorkflow = async (item) => {
        if (!item || !item.sessionId) return
        const count = item.ticketCount ?? 0
        const hint = count > 0 ? `${t('workflow.deleteConfirm')}\n${t('workflow.deleteTickets')}` : t('workflow.deleteConfirm')
        if (!window.confirm(hint)) return
        try {
          const result = await callRpc(ctx, 'workflow-delete', { sessionId: item.sessionId })
          if (item.sessionId === routerId) {
            const remaining = (result?.sessions || []).filter((row) => row.sessionId !== item.sessionId)
            if (remaining.length) {
              await callRpc(ctx, 'bind', { sessionId: remaining[0].sessionId })
              try { window.localStorage.setItem(STORAGE_KEY, remaining[0].sessionId) } catch { /* ignore */ }
              resetChat()
              setRouterId(remaining[0].sessionId)
            } else {
              try { window.localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
              setRouterId(null)
            }
          }
          await refreshBoard()
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.action')}: ${String(cause?.message ?? cause)}`)
        }
      }

      const newWorkflow = async () => {
        const svc = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
        if (!svc || typeof svc.create !== 'function') { setError(t('error.noSession')); return }
        try {
          const id = await svc.create({ agentPreset: 'super-agent-router' })
          if (!id) throw new Error('创建会话失败')
          void bindRouter(ctx, id, { title: `工作流 ${sessions.length + 1}` })
          try { window.localStorage.setItem(STORAGE_KEY, id) } catch { /* ignore */ }
          resetChat()
          setRouterId(id)
          await refreshBoard()
        } catch (cause) {
          if (aliveRef.current) setError(`${t('error.action')}: ${String(cause?.message ?? cause)}`)
        }
      }

      // 入站附件：走 DSH 的 fileUpload 服务拿到 receiptId，prompt 时以 file 内容块引用。
      const attachFiles = async (fileList) => {
        const files = Array.from(fileList ?? []).filter(Boolean)
        if (!files.length) return
        if (!routerId) { setError(t('error.noSession')); return }
        const upload = typeof ctx.get === 'function' ? ctx.get('fileUpload') : undefined
        if (!upload || typeof upload.upload !== 'function') { setError(t('files.uploadFailed')); return }
        setUploading(true)
        try {
          for (const file of files) {
            if (file.size > 512 * 1024 * 1024) {
              setError(`${t('files.tooLarge')}: ${file.name}`)
              continue
            }
            try {
              const result = await upload.upload(routerId, file, file.name)
              if (!result || result.ok !== true) throw new Error(result?.error?.message ?? 'upload failed')
              const receiptId = result.value?.receiptId
              if (!receiptId) throw new Error('upload failed')
              setStaged((list) => [...list, { id: receiptId, name: file.name, size: file.size, receiptId }])
            } catch (cause) {
              setError(`${t('files.uploadFailed')} ${file.name}: ${String(cause?.message ?? cause)}`)
            }
          }
        } finally {
          if (aliveRef.current) setUploading(false)
        }
      }

      const send = async () => {
        const text = draft.trim()
        if (sending) return
        if (!text && staged.length === 0) return
        const reference = referenceRef.current
        if (!reference) { setError(t('error.noSession')); return }
        const parts = []
        if (text) parts.push({ type: 'text', text })
        for (const item of staged) parts.push({ type: 'file', receiptId: item.receiptId })
        setDraft('')
        setSending(true)
        stickRef.current = true
        try {
          const result = await reference.binding.session.prompt(parts, 'queue')
          if (result && result.ok === false) throw new Error(result.error?.message ?? 'prompt failed')
          setStaged([])
          setTick((value) => value + 1)
        } catch (cause) {
          // 发送失败时把草稿还回去，避免用户辛苦写的内容被清空。
          if (text) setDraft((current) => (current ? current : text))
          setError(`发送失败: ${String(cause?.message ?? cause)}`)
        } finally {
          setSending(false)
        }
      }

      const stop = async () => {
        const reference = referenceRef.current
        if (!reference) return
        try { await reference.binding.session.cancel() } catch (cause) {
          setError(`停止失败: ${String(cause?.message ?? cause)}`)
        }
      }

      const chat = h('div', {
        className: 'sa-chat' + (dragOver ? ' sa-chat-drop' : ''),
        onDragOver: (event) => { event.preventDefault(); setDragOver(true) },
        onDragEnter: (event) => { event.preventDefault(); setDragOver(true) },
        onDragLeave: (event) => { if (event.currentTarget === event.target) setDragOver(false) },
        onDrop: (event) => {
          event.preventDefault()
          setDragOver(false)
          void attachFiles(event.dataTransfer?.files)
        },
      },
        dragOver ? h('div', { className: 'sa-drop' }, t('chat.drop')) : null,
        chatError
          ? h('div', { className: 'sa-chat-error' },
            h('span', { className: 'sa-hint' }, chatError),
            h('button', {
              className: 'sa-btn-mini',
              onClick: () => {
                chatAttemptsRef.current = 0
                setChatError('')
                setChatRetry((value) => value + 1)
              },
            }, t('chat.retry')),
            h('button', {
              className: 'sa-btn-mini',
              onClick: () => { setChatError(''); void newWorkflow() },
            }, t('chat.recreate')))
          : null,
        h('div', {
          className: 'sa-scroll',
          ref: chatScrollRef,
          onScroll: (event) => {
            const el = event.currentTarget
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          },
        },
          rows.length === 0
            ? h('div', { className: 'sa-empty' },
              ready ? t('chat.empty') : t('chat.starting'))
            : displayRows.map((row, index) => h(ChatMessage, {
              key: index,
              row,
              t,
              thinkingOn,
              running,
              activeTurn,
              branching,
              onBranch: doBranch,
            }))),
        h(ChatRail, { turns: railTurns, scrollRef: chatScrollRef, t }),
        h('div', { className: 'sa-compose' },
          staged.length || uploading
            ? h('div', { className: 'sa-staged' },
              uploading ? h('span', { className: 'sa-hint' }, t('chat.uploading')) : null,
              staged.map((item) => h('span', { className: 'sa-chip', key: item.id },
                `📎 ${item.name}`,
                h('button', {
                  className: 'sa-chip-x',
                  title: t('files.remove'),
                  onClick: () => setStaged((list) => list.filter((entry) => entry.id !== item.id)),
                }, '×'))))
            : null,
          h('textarea', {
            className: 'sa-input',
            value: draft,
            placeholder: t('chat.placeholder'),
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
                event.preventDefault()
                void send()
              }
            },
          }),
          h('div', { className: 'sa-actions' },
            h('button', {
              className: 'sa-btn',
              onClick: () => fileInputRef.current && fileInputRef.current.click(),
              disabled: uploading || !routerId,
            }, t('chat.attach')),
            h('input', {
              ref: fileInputRef,
              type: 'file',
              multiple: true,
              style: { display: 'none' },
              onChange: (event) => {
                const list = event.target.files
                void attachFiles(list)
                event.target.value = ''
              },
            }),
            h('button', {
              className: 'sa-btn primary',
              onClick: () => void send(),
              disabled: sending || (!draft.trim() && staged.length === 0),
            }, t('chat.send')),
            running ? h('button', { className: 'sa-btn', onClick: () => void stop() }, t('chat.stop')) : null,
            h('span', { className: 'sa-pill' + (running ? ' on' : '') }, running ? t('chat.running') : t('chat.idle')),
            h('span', { className: 'sa-filebar' },
              h(SessionTreeCapsule, { t, onOpen: () => setTreeOpen(true) }),
              h('button', {
                className: 'sa-filecapsule' + (filesOpen ? ' open' : ''),
                title: t('files.title'),
                onClick: () => {
                  if (filesOpen) setFilesGroup(null)
                  setFilesOpen((value) => !value)
                },
              },
              h('span', null, '📎'),
              h('span', null, t('files.capsule'))),
              filesOpen
                ? h('div', { className: 'sa-filepanel' },
                  h('div', { className: 'sa-filepanel-head' },
                    activeDeliveryGroup
                      ? h('button', { className: 'sa-btn', onClick: () => setFilesGroup(null) }, `← ${t('files.back')}`)
                      : null,
                    h('span', {
                      className: 'sa-card-title',
                      title: activeDeliveryGroup ? activeDeliveryGroup.title : t('files.title'),
                      style: { marginBottom: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                    }, activeDeliveryGroup ? activeDeliveryGroup.title : t('files.title')),
                    h('span', { className: 'sa-spacer' }),
                    h('button', { className: 'sa-btn', onClick: () => { setFilesGroup(null); setFilesOpen(false) } }, t('files.close'))),
                  !activeDeliveryGroup
                    ? (deliveryGroups.length
                      ? h('div', { className: 'sa-filelist', ref: fileListRef },
                        deliveryGroups.map((group) => h('div', {
                          key: group.key,
                          className: 'sa-filerow sa-filegroup',
                          role: 'button',
                          tabIndex: 0,
                          onClick: () => setFilesGroup(group.key),
                          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFilesGroup(group.key) } },
                        },
                        h('div', { className: 'sa-fileicon' }, '📁'),
                        h('div', { className: 'sa-filerow-main' },
                          h('div', { className: 'sa-filename', title: group.title }, group.title),
                          h('div', { className: 'sa-filemeta' }, `${group.count} · ${fmtDateTime(group.latestAt)}`)),
                        h('button', {
                          className: 'sa-filerow-x',
                          title: t('files.deleteGroup'),
                          onClick: (event) => { event.stopPropagation(); void deleteDeliveryGroup(group) },
                        }, '×'))))
                      : h('div', { className: 'sa-empty' }, t('files.empty')))
                    : h('div', { className: 'sa-filelist', ref: fileListRef },
                      activeDeliveryGroup.items.map((delivery) => h(FileRow, {
                        key: delivery.id,
                        delivery,
                        t,
                        onOpen: (item) => setViewer(item),
                        onDelete: (item) => void deleteDelivery(item),
                      }))))
                : null),
            h('span', { className: 'sa-spacer' }),
            routerId ? h('button', { className: 'sa-btn', onClick: () => openSession(ctx, routerId) }, t('chat.openFull')) : null)))

      const wfCollapsed = workflowRows.length > 3 && !wfExpanded
      const currentWfRow = workflowRows.find((row) => row.sessionId === routerId)
      const visibleWorkflows = (() => {
        if (!wfCollapsed) return workflowRows
        const head = workflowRows.slice(0, 3)
        if (currentWfRow && !head.some((row) => row.sessionId === currentWfRow.sessionId)) {
          return [currentWfRow, ...workflowRows.filter((row) => row.sessionId !== currentWfRow.sessionId).slice(0, 2)]
        }
        return head
      })()

      const statsSig = `${tickets.length}|${workflowRows.map((row) => {
        const value = workflowStats(row.sessionId)
        return `${row.sessionId}:${value.running}.${value.waiting}.${value.done}.${value.failed}`
      }).join('|')}`
      useEffect(() => {
        try {
          report(ctx, 'board-stats', {
            workflows: workflowRows.length,
            collapsed: Boolean(wfCollapsed),
            rows: workflowRows.map((row) => ({ id: String(row.sessionId).slice(-6), ...workflowStats(row.sessionId) })),
          })
        } catch (error) { /* diagnostics only */ }
      }, [statsSig])

      const board = h('div', { className: 'sa-board' },
        h('div', { className: 'sa-board-top' },
        h('div', { className: 'sa-card sa-router-card' },
          h('div', { className: 'sa-router-head' },
            h('span', { className: 'sa-card-title', style: { marginBottom: 0 } }, t('board.router')),
            h('span', { className: 'sa-badge' }, routerId ? String(routerId).slice(-8) : t('board.routerUnbound')),
            h('span', { className: 'sa-spacer' }),
            routerId ? h('button', { className: 'sa-btn', onClick: () => openSession(ctx, routerId) }, t('board.open')) : null,
            h('button', { className: 'sa-btn', onClick: () => void refreshBoard() }, t('board.refresh'))),
          h('div', { className: 'sa-chips', style: { marginTop: '2px' } },
            h(Chip, { label: t('stat.running'), count: counts.running ?? 0 }),
            h(Chip, { label: t('stat.waiting'), count: (counts.waiting ?? 0) + (counts.blocked ?? 0) }),
            h(Chip, { label: t('stat.ready'), count: counts.ready ?? 0 }),
            h(Chip, { label: t('stat.done'), count: counts.done ?? 0 }),
            h(Chip, { label: t('stat.failed'), count: counts.failed ?? 0 })),
          h('div', { className: 'sa-wf-strip' },
            visibleWorkflows.map((item) => h('div', {
              key: item.sessionId,
              className: `sa-wf${item.sessionId === routerId ? ' on' : ''}`,
              title: `${item.sessionId}\n${t('workflow.dblHint')}`,
              onClick: () => void switchWorkflow(item.sessionId),
              onDoubleClick: (event) => { event.stopPropagation(); startRename(item) },
            },
            h('div', { className: 'sa-wf-line' },
              renaming && renaming.sessionId === item.sessionId
                ? h('input', {
                  className: 'sa-wf-input',
                  autoFocus: true,
                  value: renaming.value,
                  maxLength: 60,
                  onChange: (event) => {
                    const value = event.target.value
                    setRenaming((state) => (state ? { ...state, value } : state))
                  },
                  onClick: (event) => event.stopPropagation(),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') { event.preventDefault(); void finishRename() }
                    if (event.key === 'Escape') { renameCommitRef.current = true; setRenaming(null) }
                  },
                  onBlur: () => {
                    if (renameCommitRef.current) { renameCommitRef.current = false; return }
                    void finishRename()
                  },
                })
                : h('span', { className: 'sa-wf-name' }, item.title || t('workflow.untitled')),
              h('button', {
                className: 'sa-wf-x',
                title: t('workflow.delete'),
                onClick: (event) => { event.stopPropagation(); void deleteWorkflow(item) },
              }, '×')),
            h(StatDots, { stats: workflowStats(item.sessionId) }))),
            workflowRows.length > 3
              ? h('button', {
                className: 'sa-wf-toggle',
                onClick: (event) => { event.stopPropagation(); setWfExpanded((value) => !value) },
              }, wfCollapsed ? `${t('workflow.expand')} (${workflowRows.length})` : t('workflow.collapse'))
              : null,
            h('button', {
              className: 'sa-wf-new',
              onClick: () => void newWorkflow(),
              title: t('workflow.new'),
            }, '+')),
          presets.length
            ? h('div', { className: 'sa-preset-row' },
              h('span', { className: 'sa-meta-label' }, t('preset.router')),
              h('select', {
                className: 'sa-select',
                value: snapshot?.routerPreset || '',
                onChange: (event) => {
                  const value = event.target.value
                  if (!routerId || !value || value === snapshot?.routerPreset) return
                  void act('set-preset', { sessionId: routerId, preset: value })
                },
              },
              snapshot?.routerPreset ? null : h('option', { value: '' }, '—'),
              presets.map((option) => h('option', { key: option.value, value: option.value }, option.name))),
              h('span', { className: 'sa-meta-label' }, t('preset.workerEffort')),
              h('select', {
                className: 'sa-select',
                value: snapshot?.workerOptions?.reasoningEffort || '',
                onChange: (event) => void act('set-worker-options', { reasoningEffort: event.target.value }),
              },
              h('option', { value: '' }, t('preset.effortDefault')),
              h('option', { value: 'low' }, t('preset.effortLow')),
              h('option', { value: 'medium' }, t('preset.effortMedium')),
              h('option', { value: 'high' }, t('preset.effortHigh')),
              h('option', { value: 'max' }, t('preset.effortMax'))))
            : null,
          snapshot?.updatedAt ? h('div', { className: 'sa-hint', style: { marginTop: '4px' } }, `${t('board.updated')} ${fmtTime(snapshot.updatedAt)}`) : null),
        approvals.length
          ? h('div', { className: 'sa-card' },
            h('div', { className: 'sa-approval-head', style: { marginBottom: '2px' } },
              h('span', { className: 'sa-card-title', style: { marginBottom: 0 } }, `${t('approvals.title')} (${approvals.length})`)),
            approvals.map((approval) => h('div', { className: 'sa-approval', key: approval.id },
              h('div', { className: 'sa-approval-head' },
                h('span', { className: 'sa-dot', style: { background: DOT.pending } }),
                h('span', { className: 'sa-approval-title' }, approval.toolName || 'tool'),
                h('span', { className: 'sa-badge' }, approval.ticketId || t('approvals.scope.router')),
                approval.reason
                  ? h('span', { className: 'sa-approval-reason', title: `${t('approvals.reason')}: ${approval.reason}` }, approval.reason)
                  : null,
                h('span', { className: 'sa-spacer' }),
                h('button', { className: 'sa-btn primary', onClick: () => void act('approval-answer', { requestId: approval.id, decision: 'allow' }) }, t('approvals.allow')),
                h('button', { className: 'sa-btn', onClick: () => void act('approval-answer', { requestId: approval.id, decision: 'reject' }) }, t('approvals.reject'))))))
          : null,
        error ? h('div', { className: 'sa-error' }, error) : null,
        capabilities.length
          ? h('div', { className: 'sa-card' },
            h('div', { className: 'sa-approval-head', style: { marginBottom: '2px' } },
              h('span', { className: 'sa-card-title', style: { marginBottom: 0 } }, `${t('capability.title')} (${capabilities.length})`)),
            capabilities.map((ticket) => {
              const request = ticket.pendingCapability
              const kindLabel = request.kind === 'writable_dir' ? t('capability.writableDir') : t('capability.fullAccess')
              return h('div', { className: 'sa-approval', key: ticket.id },
                h('div', { className: 'sa-approval-head' },
                  h('span', { className: 'sa-dot', style: { background: DOT.pending } }),
                  h('span', { className: 'sa-approval-title' }, kindLabel),
                  h('span', { className: 'sa-badge' }, ticket.id)),
                h('div', { className: 'sa-hint', style: { margin: '2px 0 4px' } },
                  `${ticket.title}${request.target ? ' · ' + request.target : ''}${request.reason ? ' · ' + request.reason : ''}`),
                h('div', { className: 'sa-approval-head' },
                  h('span', { className: 'sa-spacer' }),
                  h('button', { className: 'sa-btn primary', onClick: () => void act('capability-answer', { ticketId: ticket.id, decision: 'grant' }) }, t('capability.grant')),
                  h('button', { className: 'sa-btn', onClick: () => void act('capability-answer', { ticketId: ticket.id, decision: 'deny' }) }, t('capability.deny'))))
            }))
          : null,
        pendingOps.length
          ? h('div', { className: 'sa-card' },
            h('div', { className: 'sa-approval-head', style: { marginBottom: '2px' } },
              h('span', { className: 'sa-card-title', style: { marginBottom: 0 } }, `${t('ops.title')} (${pendingOps.length})`)),
            pendingOps.map((op) => h('div', { className: 'sa-approval', key: op.id },
              h('div', { className: 'sa-approval-head' },
                h('span', { className: 'sa-dot', style: { background: DOT.pending } }),
                h('span', { className: 'sa-approval-title' }, op.kind === 'shell' ? t('ops.kindShell') : t('ops.kindOverwrite')),
                h('span', { className: 'sa-badge' }, op.ticketId || t('approvals.scope.router'))),
              h('div', { className: 'sa-hint', style: { margin: '2px 0 4px', wordBreak: 'break-all' } }, String(op.detail || '').replace(/\s+/g, ' ').slice(0, 260)),
              op.path ? h('div', { className: 'sa-hint', style: { margin: '0 0 4px', wordBreak: 'break-all' } }, op.path) : null,
              h('div', { className: 'sa-approval-head' },
                h('span', { className: 'sa-spacer' }),
                h('button', { className: 'sa-btn primary', onClick: () => void act('ops-answer', { opId: op.id, decision: 'allow' }) }, t('ops.allow')),
                h('button', { className: 'sa-btn', onClick: () => void act('ops-answer', { opId: op.id, decision: 'deny' }) }, t('ops.deny'))))))
          : null,
        h('div', { className: 'sa-ticket-tools' },
          h('span', { className: 'sa-hint' }, boardAll ? t('workflow.allHint') : `${t('board.tickets')} ${tickets.length}`),
          h('span', { className: 'sa-spacer' }),
          h('button', {
            className: 'sa-btn' + (ticketFilter === 'active' ? ' primary' : ''),
            onClick: () => setTicketFilter('active'),
          }, t('board.filterActive')),
          h('button', {
            className: 'sa-btn' + (ticketFilter === 'archived' ? ' primary' : ''),
            onClick: () => setTicketFilter('archived'),
          }, t('board.filterArchived')),
          h('button', {
            className: 'sa-btn' + (boardAll ? ' primary' : ''),
            title: t('workflow.allHint'),
            onClick: () => setBoardAll((value) => !value),
          }, `${t('workflow.all')}（${allStats.total}）`),
          h(StatDots, { stats: allStats })),
        h('div', { className: 'sa-tickets', ref: ticketsRef },
          tickets.length === 0
            ? h('div', { className: 'sa-empty' }, t('board.empty'))
            : tickets.map((ticket) => h(TicketCard, {
              key: ticket.id,
              ticket,
              t,
              ctx,
              presets,
              act,
              workflow: boardAll ? (workflowLabels[ticket.routerSessionId] || '—') : '',
            })))),
        h('div', { className: 'sa-card sa-memory' },
          h('div', { className: 'sa-memcard-head' },
            h('span', { className: 'sa-card-title', style: { marginBottom: 0 } }, `${t('memory.title')} (${memoryEntries}${memoryMax ? `/${memoryMax}` : ''})`),
            h('span', { className: 'sa-spacer' }),
            h('button', {
              className: 'sa-btn',
              onClick: () => setMemoryOpen((value) => !value),
            }, memoryOpen ? t('memory.collapse') : t('memory.expand'))),
          memoryOpen
            ? h(React.Fragment, null,
              h('div', { className: 'sa-id', style: { margin: '4px 0 6px' } }, t('memory.hint')),
              memoryEntries === 0
                ? h('div', { className: 'sa-empty' }, t('memory.empty'))
                : h('div', { className: 'sa-memlist' },
                  memorySections.map((section) => (section.entries && section.entries.length
                    ? h('div', { className: 'sa-memgroup', key: section.name },
                      h('div', { className: 'sa-memhead' }, section.name),
                      section.entries.map((entry) => h('div', { className: 'sa-memrow', key: entry },
                        h('span', { className: 'sa-memtext', title: entry }, entry),
                        h('button', {
                          className: 'sa-memdel',
                          title: t('memory.delete'),
                          onClick: () => void act('memory-delete', { section: section.name, entry }),
                        }, '×'))))
                    : null))))
            : null),
        h('div', { className: 'sa-board-bottom' }, h(WorkCanvas, { t })))

      return h('div', { className: 'sa-desk' },
        h('style', null, STYLE),
        h('div', { className: 'sa-head' },
          h('div', { className: 'sa-title' }, t('title')),
          h('span', { className: 'sa-pill' }, `${t('board.router')}: ${routerId ? routerId.slice(-8) : '—'}`),
          h('span', { className: 'sa-spacer' }),
          h('button', {
            className: 'sa-btn' + (thinkingOn ? ' primary' : ''),
            title: t('chat.thinkingHint'),
            onClick: () => {
              setThinkingOn((value) => {
                const next = !value
                try { window.localStorage.setItem('dsh.super-agent.thinking', next ? '1' : '0') } catch { /* ignore */ }
                return next
              })
            },
          }, t('chat.thinkingToggle')),
          h('span', { className: 'sa-pill' + (running ? ' on' : '') }, running ? t('chat.running') : t('chat.idle'))),
        h('div', { className: 'sa-body' }, chat, board),
        h(SessionTree, {
          open: treeOpen,
          onClose: () => setTreeOpen(false),
          rootId: branchRoot,
          rootTitle: workflowLabels[branchRoot] || '',
          branches: treeBranches,
          treeTurns: treeTurnMap,
          annotations: treeNotes,
          currentId: routerId,
          turns: railTurns,
          onJumpTurn: jumpTurn,
          onOpenBranch: (branch) => { void openBranch(branch) },
          onAnnotate: (kind, key, text) => { void annotate(kind, key, text) },
          t,
        }),
        viewer ? h(FileViewer, { key: viewer.id, delivery: viewer, t, onClose: () => setViewer(null) }) : null)
    }

    // 浏览器侧没有控制台可查，诊断经 Connection RPC 落到 Host 的 client-log.jsonl。
    function report(ctx, event, extra) {
      try {
        const connection = (typeof ctx.get === 'function' ? ctx.get('connection') : undefined) ?? ctx.connection
        if (!connection || !connection.rpc || typeof connection.rpc.call !== 'function') return
        void Promise.resolve(connection.rpc.call('/api', 'dsh-poor-agent/state', {
          method: 'client-log',
          payload: { event, ...extra },
        })).catch(() => {})
      } catch {
        // 诊断失败不影响面板本身
      }
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        try {
          report(ctx, 'apply')
          const t = makeT(ctx)
          // sidebar.panellist / main 由宿主页面声明，必须等插槽出现后再 inject 登记，
          ctx.effect(() => {
            const stopSidebar = ctx.slots.inject('sidebar.panellist', () => {
              const stop = ctx.slots.register({
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 12,
                label: () => t('title'),
                locale: NS,
              }, SidebarIcon)
              report(ctx, 'sidebar-registered', { order: 12 })
              return stop
            })
            const stopMain = ctx.slots.inject('main', () => {
              const stop = ctx.slots.register({
                name: 'main',
                key: PANEL_ID,
                locale: NS,
              }, () => h(Dashboard, { t, ctx }))
              report(ctx, 'main-registered', { key: PANEL_ID })
              return stop
            })
            return () => {
              stopMain?.()
              stopSidebar?.()
            }
          }, 'super-agent: panels')
        } catch (error) {
          report(ctx, 'apply-error', { message: String(error?.message ?? error) })
          throw error
        }
      },
    }
  },
})
