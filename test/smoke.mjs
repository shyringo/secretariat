#!/usr/bin/env node
// test/smoke.mjs — 端到端冒烟。
//
// 检验的不是"函数返回了什么"，而是几条**语义**：
//   1. 干净目录里 init 就能起板、渲染、跑 tick
//   2. decide 不冻结兄弟支线（父卡仍是 doing）
//   3. 交付 ≠ 验收：deliver 加不了 done；accept 必须有 result；set --status done 被拒
//   4. 假 doing 会被钟抓到
//   5. 同一批问题第二轮不再叫醒（冷却），但事件去重独立生效

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'secretariat-smoke-'));
const env = { ...process.env, SECRETARIAT_HOME: HOME };
process.env.SECRETARIAT_HOME = HOME;   // 让本进程 import 的 core 模块也指向同一个 home

let pass = 0;
const fails = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); return true; }
  fails.push(`${name}${detail ? ' — ' + detail : ''}`);
  console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  return false;
}
const run = (script, args = []) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], { env, encoding: 'utf8' });
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(HOME, f), 'utf8'));

console.log(`home: ${HOME}\n`);

// ---- 1. init / render ----
console.log('1) init → render');
const init = run('scripts/init.mjs');
ok('init 退出码 0', init.status === 0, init.stderr?.slice(0, 200));
ok('BOARD.md 生成', fs.existsSync(path.join(HOME, 'BOARD.md')));
ok('board.html 生成', fs.existsSync(path.join(HOME, 'board.html')));
const md = fs.readFileSync(path.join(HOME, 'BOARD.md'), 'utf8');
ok('MD 含四个分组标题', /待你决定/.test(md) && /在做/.test(md) && /待办/.test(md) && /已完成/.test(md));

// ---- 2. 聚合语义 ----
console.log('\n2) 父子聚合：decide 只冻结自己那一格');
const board = readJson('state/board.json');
const byId = Object.fromEntries(board.tasks.map((t) => [t.id, t]));
ok('父卡 E1 是 doing（不因 E1.2 decide 冻结）', byId.E1.status === 'doing', `实际=${byId.E1.status}`);
ok('兄弟 E1.1 仍是 doing', byId['E1.1'].status === 'doing');
ok('决策卡保留 decide', byId['E1.2'].status === 'decide');
ok('path 自动生成', byId['E1.2'].path === 'E1.2', `实际=${byId['E1.2'].path}`);

// ---- 3. tick ----
console.log('\n3) tick：hot 叫醒 → 第二轮冷却');
const t1 = run('scripts/tick.mjs');
ok('tick 退出码 0', t1.status === 0, t1.stderr?.slice(0, 200));
ok('第一轮抓出新决策点', /decide-unsurfaced/.test(t1.stdout), t1.stdout.slice(0, 300));
ok('verdict 落盘', fs.existsSync(path.join(HOME, 'state/q/tick-verdict.json')));
ok('last-tick 落盘', fs.existsSync(path.join(HOME, 'state/q/last-tick.json')));
const t2 = run('scripts/tick.mjs');
ok('第二轮在冷却期内 → QUIET', /QUIET/.test(t2.stdout), t2.stdout.slice(0, 300));

// ---- 4. 交付 ≠ 验收 ----
console.log('\n4) 交付 ≠ 验收');
const C = 'scripts/secretariat.mjs';
const add = run(C, ['add', '--id', 'T1', '--title', '测试交付', '--status', 'doing', '--proof', 'user']);
ok('add 建卡', add.status === 0, add.stderr?.slice(0, 200));
const del = run(C, ['deliver', 'T1', '--summary', '做完了']);
ok('deliver 成功', del.status === 0, del.stderr?.slice(0, 200));
let b = readJson('state/board.json');
let t1t = b.tasks.find((t) => t.id === 'T1');
ok('deliver 只加 delivered，不改 status', t1t.flags.includes('delivered') && t1t.status === 'doing', `status=${t1t.status}`);
const setDone = run(C, ['set', 'T1', '--status', 'done']);
ok('set --status done 被拒绝', setDone.status !== 0 && /accept/.test(setDone.stderr || ''));
const accNoResult = run(C, ['accept', 'T1']);
ok('accept 无 result 被拒绝', accNoResult.status !== 0 && /result/.test(accNoResult.stderr || ''));
const acc = run(C, ['accept', 'T1', '--result', '一句话结论：流程跑通']);
ok('accept 带 result 成功', acc.status === 0, acc.stderr?.slice(0, 200));
b = readJson('state/board.json');
t1t = b.tasks.find((t) => t.id === 'T1');
ok('验收后 done 且流程标记清空', t1t.status === 'done' && !t1t.flags.includes('delivered'), `status=${t1t.status} flags=${t1t.flags}`);

// ---- 5. 假 doing ----
console.log('\n5) 假进度检测');
run(C, ['add', '--id', 'T2', '--title', '声称在做但没人做', '--status', 'doing']);
const t3 = run('scripts/tick.mjs');
ok('钟抓到 fake-doing', /fake-doing/.test(t3.stdout), t3.stdout.slice(0, 400));

// ---- 6. 事件去重 ----
console.log('\n6) 事件去重与体积');
const ev = (extra) => ({ type: 'task.progress', summary: 'x'.repeat(100), taskId: 'T3', dedupeKey: 'k1', ...extra });
const { appendEvent, readEvents } = await import(pathToFileURL(path.join(ROOT, 'core/events.mjs')).href);
const a = appendEvent(ev());
const c = appendEvent(ev());
ok('同 dedupeKey 第二条被丢弃', a.ok && !a.deduped && c.deduped, JSON.stringify([a, c]));
const big = appendEvent({ type: 'note', summary: 'S'.repeat(4000), taskId: 'T4', meta: { blob: 'B'.repeat(4000) }, evidence: ['a', 'b', 'c'] });
const lines = fs.readFileSync(path.join(HOME, 'state/events/events.jsonl'), 'utf8').trim().split('\n');
const last = JSON.parse(lines[lines.length - 1]);
ok('超长事件被裁剪到 ≤1.5KB', Buffer.byteLength(JSON.stringify(last)) <= 1536 && big.ok, `${Buffer.byteLength(JSON.stringify(last))}B`);
ok('事件总数合理', lines.length >= 3 && readEvents().length === lines.length, `lines=${lines.length} read=${readEvents().length}`);

// ---- 7. 命令面 ----
console.log('\n7) status / audit');
const st = run(C, ['status']);
ok('status 输出 home 与 autonomy', /home/.test(st.stdout) && /autonomy/.test(st.stdout));
const au = run(C, ['audit']);
ok('audit 可运行并报出假 doing 卡', au.status === 0 && /T2/.test(au.stdout), au.stdout.slice(0, 200));

console.log(`\n${fails.length ? 'FAIL' : 'PASS'} — ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log(`  · ${f}`);
process.exit(fails.length ? 1 : 0);
