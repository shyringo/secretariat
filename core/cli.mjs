#!/usr/bin/env node
// core/cli.mjs — 唯一改板入口。
//
// 权限分界写在命令名里，不写在文档里：
//   `deliver` 任何人都能调（执行体交卷：只加 delivered，加不了 done）
//   `accept`  只有决策中枢能调（验收：写 done，且必须有 result）
// 这样"交付 ≠ 验收"不是一句口号，而是两个不同的命令、两套不同的校验。

import fs from 'node:fs';
import path from 'node:path';
import { P } from './paths.mjs';
import { ensureDirs } from './paths.mjs';
import {
  readBoard, upsertTask, setTaskStatus, setTaskFlags, acceptTask, auditBoard, checkDeliveredBody, STATUSES, STATUS_LABEL,
} from './board.mjs';
import { appendEvent, openEvents, ackEvent, queueStats } from './events.mjs';
import { saveBoard, renderAll } from './render.mjs';
import { initHome, homeIsInitialized, readSwitchState } from './scaffold.mjs';
import { runTick, formatVerdict } from './clock.mjs';
import { isTaskAlive } from './liveness.mjs';
import { readJson, writeJson, nowIso } from './store.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0] || 'status';

function opts(from = 1) {
  const o = { _: [], plus: [], minus: [] };
  for (let i = from; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('+') && a.length > 1) { o.plus.push(a.slice(1)); continue; }
    if (a.startsWith('-') && !a.startsWith('--') && a.length > 1) { o.minus.push(a.slice(1)); continue; }
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const nxt = argv[i + 1];
      if (nxt === undefined || nxt.startsWith('--')) o[k] = true;
      else { o[k] = nxt; i++; }
    } else o._.push(a);
  }
  return o;
}

const die = (msg, code = 1) => { console.error(msg); process.exit(code); };

function needInit() {
  if (!homeIsInitialized()) die(`还没有初始化。先跑：node scripts/init.mjs\n（目录：${P.home}）`, 2);
}

function parseProof(v) {
  if (!v || v === true) return null;
  const s = String(v);
  if (s === 'none' || s === 'user') return { type: 'user' };
  const [type, val] = s.split(':');
  if (type === 'process') return { type: 'process', pid: Number(val) };
  if (type === 'dispatch' || type === 'service') return { type, dispatchId: val };
  if (type === 'session') return { type: 'session', sessionPath: val };
  return null;
}

const fmtTask = (t, depth = 0) => {
  const pad = '  '.repeat(depth);
  const flags = (t.flags || []).length ? ' [' + t.flags.join(',') + ']' : '';
  const live = t.status === 'doing' ? (isTaskAlive(t) ? ' ⊙活' : ' ⊘无证据') : '';
  return `${pad}${t.path || t.id}  ${STATUS_LABEL[t.status]}${flags}${live}  ${t.title || ''}`;
};

const handlers = {
  init(o) {
    const r = initHome({ force: !!o.force });
    console.log(`home: ${r.home}`);
    console.log(`创建 ${r.created.length} 个文件${r.skipped.length ? `，跳过已有 ${r.skipped.length} 个` : ''}`);
    console.log(`渲染：${r.files.md}\n      ${r.files.html}`);
    if (r.issues.length) console.log(`自检提示：${r.issues.map((i) => `${i.id}:${i.kind}`).join(', ')}`);
  },

  add(o) {
    needInit();
    if (!o.id || !o.title) die('用法：add --id A1 --title "..." [--parent A0] [--status todo|doing|decide|done] [--note ...] [--askYou ...]');
    const board = readBoard();
    if (board.tasks.some((t) => t.id === o.id)) die(`卡 ${o.id} 已存在`, 3);
    const status = STATUSES.includes(o.status) ? o.status : 'todo';
    if (status === 'decide' && !o.askYou) die('decide 卡必须写 --askYou（一句话说清要用户定什么）');
    if (status === 'done') die('done 只能通过 accept 写（交付 ≠ 验收）');
    board.tasks.push({
      id: o.id, title: o.title, parent: o.parent || null, status,
      note: o.note || '', askYou: o.askYou || '', pri: o.pri || 'P2', owner: o.owner || '',
      proof: parseProof(o.proof), createdAt: nowIso(), updatedAt: nowIso(),
    });
    const { issues } = saveBoard(board);
    console.log(`已加 ${o.id}（${status}）`);
    if (issues.length) console.log(`自检：${issues.map((i) => i.kind).join(', ')}`);
  },

  set(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：set <ID> [--status ...] [--note ...] [--ask ...] [--proof process:1234]');
    const patch = {};
    if (o.note !== undefined) patch.note = o.note;
    if (o.ask !== undefined) patch.askYou = o.ask;
    if (o.result !== undefined) patch.result = o.result;
    if (o.pri !== undefined) patch.pri = o.pri;
    if (o.owner !== undefined) patch.owner = o.owner;
    if (o.proof !== undefined) patch.proof = parseProof(o.proof);
    if (o.title !== undefined) patch.title = o.title;
    const status = o.status !== undefined ? String(o.status) : null;
    if (status && status === 'done') die('done 只能通过 accept 写（交付 ≠ 验收）');
    const board = status ? setTaskStatus(id, status, patch) : readBoard();
    if (!status) {
      const t = board.tasks.find((x) => x.id === id) || die(`没有这张卡：${id}`, 3);
      Object.assign(t, patch, { updatedAt: nowIso() });
    }
    const { issues } = saveBoard(board);
    console.log(`已更新 ${id}`);
    if (issues.length) console.log(`自检：${issues.map((i) => i.kind).join(', ')}`);
  },

  /** 执行体唯一能写的"完成"：只加 delivered */
  deliver(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：deliver <ID> --summary "一句话交卷" [--evidence path]');
    const board = readBoard();
    const t = board.tasks.find((x) => x.id === id) || die(`没有这张卡：${id}`, 3);
    t.deliveredAt = nowIso();
    setTaskFlags(id, { add: ['delivered'], remove: ['running', 'blocked'] }, { deliveredAt: t.deliveredAt }, { file: P.board });
    appendEvent({
      type: 'task.delivered', level: 'info', from: o.from || 'worker', taskId: id,
      summary: o.summary || `${id} 交付，等待验收`, evidence: o.evidence ? [String(o.evidence)] : [],
    });
    saveBoard(readBoard());
    console.log(`${id} 已标记 delivered（等决策中枢验收；exit=0 不构成证据）`);
  },

  accept(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：accept <ID> --result "用户需要知道的那句话"');
    try {
      const board = acceptTask(id, o.why || '', { result: o.result, by: o.by || 'secretary' });
      saveBoard(board);
      appendEvent({ type: 'task.accepted', level: 'info', from: o.by || 'secretary', taskId: id, summary: `${id} 验收通过：${String(o.result || '').slice(0, 80)}` });
      console.log(`${id} 已验收 → done`);
    } catch (e) {
      if (e.code === 'NEED_RESULT') die(e.message);
      throw e;
    }
  },

  flag(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：flag <ID> +blocked -running +delivered');
    const board = setTaskFlags(id, { add: o.plus, remove: o.minus });
    saveBoard(board);
    const t = board.tasks.find((x) => x.id === id);
    console.log(`${id} flags = [${(t.flags || []).join(', ') || '空'}]`);
  },

  render() {
    needInit();
    const r = renderAll();
    console.log(`md   ${r.fileMd}`);
    console.log(`html ${r.fileHtml}`);
    if (r.issues.length) console.log(`自检 ${r.issues.length} 条：${r.issues.map((i) => `${i.id}:${i.kind}`).join(', ')}`);
  },

  tick(o) {
    needInit();
    const v = runTick({ mode: o.mode || 'tick', dry: !!o.dry, wake: !!o.wake });
    console.log(formatVerdict(v));
    if (!o.dry) console.log(`\nverdict → ${P.verdict}`);
  },

  list(o) {
    needInit();
    const board = readBoard();
    const want = o.status ? String(o.status) : null;
    const roots = board.tasks.filter((t) => !t.parent);
    const walk = (t) => {
      if (!want || t.status === want) console.log(fmtTask(t));
      for (const k of board.tasks.filter((x) => x.parent === t.id)) walk(k);
    };
    for (const t of roots) walk(t);
    if (!board.tasks.length) console.log('（空板）');
  },

  audit() {
    needInit();
    const board = readBoard();
    const issues = auditBoard(board);
    const bodyIssues = checkDeliveredBody(board);
    const all = [...issues, ...bodyIssues];
    if (!all.length) return console.log('自检通过：没有发现问题');
    for (const i of all) console.log(`${i.id}  ${i.kind}`);
    console.log(`\n共 ${all.length} 条`);
    if (bodyIssues.length) process.exit(4);
  },

  status() {
    const inited = homeIsInitialized();
    const board = inited ? readBoard() : { tasks: [] };
    const v = readJson(P.verdict, null);
    const sw = readSwitchState();
    const q = inited ? queueStats() : null;
    console.log(`home      ${P.home}${inited ? '' : '（未初始化）'}`);
    console.log(`autonomy  ${sw.autonomy === false ? 'off（只巡检不叫醒）' : 'on'}`);
    console.log(`board     ${board.tasks.length} 张卡 ${JSON.stringify(board.tasks.reduce((m, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }), {}))}`);
    if (q) console.log(`events    ${q.total} 条 / 未 ack ${q.open}`);
    console.log(`verdict   ${v ? `${v.at} ${v.quiet ? 'quiet' : `${v.hot.length} hot`}` : '（未运行 tick）'}`);
    console.log(`wake      ${P.wakeCmd ? '已配置 SECRETARIAT_WAKE_CMD' : '未配置（tick 只判决、不叫醒）'}`);
  },

  switch(o) {
    needInit();
    const v = String(o._[0] || 'status');
    const cur = readSwitchState();
    if (v === 'status') return console.log(`autonomy = ${cur.autonomy === false ? 'off' : 'on'}`);
    if (v !== 'on' && v !== 'off') die('用法：switch on|off|status [--reason "..."]');
    const next = { ...cur, autonomy: v === 'on', reason: o.reason || '', updatedBy: 'user', updatedAt: nowIso() };
    fs.writeFileSync(P.switch, JSON.stringify(next, null, 2));
    console.log(`autonomy = ${next.autonomy ? 'on' : 'off'}`);
  },

  event(o) {
    needInit();
    const r = appendEvent({
      type: o.type || 'note', level: o.level || 'info', from: o.from || 'worker',
      taskId: o.task || null, summary: o.summary || '', evidence: o.evidence ? [String(o.evidence)] : [],
      meta: o.meta ? JSON.parse(String(o.meta)) : {},
    });
    console.log(r.deduped ? '重复事件已丢弃（dedupeKey 命中）' : `事件已写入 ${r.id}`);
  },

  inbox() {
    needInit();
    const open = openEvents();
    if (!open.length) return console.log('没有未 ack 的事件');
    for (const e of open.slice(-30)) console.log(`${e.ts}  ${e.level.padEnd(6)} ${String(e.type).padEnd(18)} ${e.taskId || '-'}  ${e.summary}`);
    console.log(`\n共 ${open.length} 条未 ack。处理完用 ack <id> 关掉。`);
  },

  ack(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：ack <事件id> [--note "..."]');
    ackEvent(id, o.note || '');
    console.log(`已 ack ${id}`);
  },

  /**
   * retire："这条不用再看了" —— 一条命令收口。
   * 与 accept 的区别：accept 是"验收通过"（写 done，留在板上）；
   * retire 是"作废/并入/不再追踪"，从板上摘掉并归档到 board-archive.json。
   * 可回滚：归档里有完整 task JSON 和原状态，
   *   `node -e` 读回去或手工 add 即可恢复（归档文件永不自动删）。
   */
  retire(o) {
    needInit();
    const id = o._[0];
    if (!id) die('用法：retire <ID> [--why "并入 M1 / 不做了"]');
    const board = readBoard();
    const t = (board.tasks || []).find((x) => x.id === id);
    if (!t) die(`没有这张卡：${id}`, 3);
    const kids = (board.tasks || []).filter((x) => x.parent === id);
    if (kids.length) die(`${id} 还有 ${kids.length} 张子卡（${kids.map((k) => k.id).join(', ')}）；先逐张 retire`);
    const archiveFile = path.join(P.state, 'board-archive.json');
    const archive = readJson(archiveFile, { items: [] });
    archive.items.push({ at: nowIso(), why: o.why || '', task: t, boardUpdatedAt: board.updatedAt });
    writeJson(archiveFile, archive);
    board.tasks = board.tasks.filter((x) => x.id !== id);
    const { issues } = saveBoard(board);
    appendEvent({
      type: 'task.retired', level: 'info', from: o.by || 'secretary', taskId: id,
      summary: `${id} 已作废归档${o.why ? `：${String(o.why).slice(0, 60)}` : ''}`,
      meta: { title: t.title || '', status: t.status },
    });
    console.log(`${id} 已 retire（归档 → ${archiveFile}，可用归档里的 task JSON 恢复）`);
    if (issues.length) console.log(`自检：${issues.map((i) => i.kind).join(', ')}`);
  },

  help() {
    console.log(`secretariat <command>

  init                    初始化一个秘书处（~/.secretariat 或 $SECRETARIAT_HOME）
  status                  环境/板子/事件/上轮判决 一览
  list [--status doing]   看卡（树形，带存活证据）
  add  --id A1 --title "..." [--parent A0] [--status ...] [--askYou "..."]
  set  <ID> [--status ...] [--note ...] [--proof process:PID]
  flag <ID> +blocked -running          打/清标记
  deliver <ID> --summary "..."         执行体交卷（只加 delivered）
  accept  <ID> --result "..."          决策中枢验收（写 done，必须有 result）
  retire <ID> [--why "..."]           作废归档（从板上摘掉，可回滚）
  render                  重新渲染 BOARD.md 与 board.html
  tick [--dry] [--wake]   跑一轮钟（--wake 才会真的调唤醒命令）
  audit                   板子自检
  event --type ... --summary "..."     追加事件（执行体通道）
  inbox / ack <id>        看未 ack 事件 / 关掉
  switch on|off|status    总开关
`);
  },
};

if (!handlers[cmd]) { handlers.help(); process.exit(cmd === 'help' ? 0 : 1); }
if (cmd !== 'status') ensureDirs();
handlers[cmd](opts());
