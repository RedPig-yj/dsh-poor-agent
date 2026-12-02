// M2 状态机与工位测试：stageGroup 映射、waiting 释放工位、retry 上限、close 归档。
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`ok: ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL: ${name} -> ${error?.message ?? error}`);
  }
}

function makeCtx(storeDir) {
  const tools = new Map();
  const started = [];
  const subs = [];
  const ctx = {
    logger: { warn: () => {} },
    tools: { register: (def) => { tools.set(def.name, def); return () => tools.delete(def.name); } },
    subagents: {
      startActivation: async (spec) => {
        started.push(spec);
        const name = spec.name ?? `worker-${started.length}`;
        const childId = `child-${started.length}`;
        const disposer = () => {};
        subs.push(disposer);
        return { childId, name, messageId: `m-${started.length}`, result: Promise.resolve({ stopReason: 'completed' }), dispose: disposer };
      },
      sendMessage: async () => 'msg-1',
      resolveName: () => 'x',
      namesOf: () => ({ self: 'router' }),
      interrupt: () => {},
    },
    effect: (fn) => fn(),
    on: () => () => {},
    get: () => undefined,
  };
  return { ctx, tools, started };
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sa-state-'));
const storeDir = path.join(tmp, 'state');
const { ctx, tools, started } = makeCtx(storeDir);
apply(ctx, { role: 'router', maxWorkers: 1, storeDir });
const worker = makeCtx(storeDir);
apply(worker.ctx, { role: 'worker', storeDir });
const routerExec = { agent: { id: 'sess-router' }, signal: undefined };

const created = await tools.get('ticket_create').execute({ title: 'first', brief: 'do first' }, routerExec);
const firstId = /T-[a-z0-9]+/.exec(created.message)?.[0];

await check('ticket_create creates queued/working ticket with attempts=1', async () => {
  const state = JSON.parse(await fs.readFile(path.join(storeDir, 'tickets.json'), 'utf8'));
  const ticket = state.tickets.find((t) => t.id === firstId);
  if (!ticket) throw new Error('ticket missing');
  if (ticket.attempts !== 1) throw new Error(`attempts=${ticket.attempts}`);
});

await check('slot is full at maxWorkers=1', async () => {
  let failed = false;
  try {
    await tools.get('ticket_create').execute({ title: 'second', brief: 'b' }, routerExec);
  } catch (error) {
    failed = /Worker 已满/.test(String(error.message));
  }
  if (!failed) throw new Error('expected Worker 已满');
});

// Worker 汇报 waiting：应释放工位。
const workerExec = { agent: { id: 'child-1' }, signal: undefined };
await check('waiting report frees slot', async () => {
  await worker.tools.get('ticket_report').execute({ ticket_id: firstId, status: 'waiting', summary: 'need user input', stage: 'waiting-for-user' }, workerExec);
  const state = JSON.parse(await fs.readFile(path.join(storeDir, 'tickets.json'), 'utf8'));
  const ticket = state.tickets.find((t) => t.id === firstId);
  if (ticket.stageGroup !== 'waiting') throw new Error(`stageGroup=${ticket.stageGroup}`);
  const second = await tools.get('ticket_create').execute({ title: 'second', brief: 'b' }, routerExec);
  if (!/T-/.test(second.message)) throw new Error('second create failed after slot freed');
  const secondId = /T-[a-z0-9]+/.exec(second.message)?.[0];
  await tools.get('ticket_close').execute({ ticket_id: secondId, status: 'dropped' }, routerExec);
});

await check('failed ticket can be retried once and then refuses', async () => {
  const state = JSON.parse(await fs.readFile(path.join(storeDir, 'tickets.json'), 'utf8'));
  const first = state.tickets.find((t) => t.id === firstId);
  // 把 first 用 ticket_send 恢复成 working（ticket_send 会冷恢复），再标 failed。
  await tools.get('ticket_close').execute({ ticket_id: firstId, status: 'dropped' }, routerExec);
  const retried = await tools.get('ticket_retry').execute({ ticket_id: firstId }, routerExec);
  if (!/第 2 次/.test(retried.message)) throw new Error(`unexpected retry message: ${retried.message}`);
  let refused = false;
  try {
    await tools.get('ticket_retry').execute({ ticket_id: firstId }, routerExec);
  } catch (error) {
    refused = true;
  }
  if (!refused) throw new Error('retry beyond attempts should be refused');
});

await check('ticket_close sets stageGroup ended', async () => {
  await tools.get('ticket_close').execute({ ticket_id: firstId, status: 'done' }, routerExec);
  const state = JSON.parse(await fs.readFile(path.join(storeDir, 'tickets.json'), 'utf8'));
  const ticket = state.tickets.find((t) => t.id === firstId);
  if (ticket.stageGroup !== 'ended') throw new Error(`stageGroup=${ticket.stageGroup}`);
});

await fs.rm(tmp, { recursive: true, force: true });
console.log(failures === 0 ? 'all state checks passed' : `${failures} state check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
