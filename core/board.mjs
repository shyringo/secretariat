// core/board.mjs — 任务板：整个系统唯一的真相源。
//
// 语义只有四个状态 + 五个标记。**状态是机器要决策的旋钮，标记是人要看的属性。**
//
//   状态：decide（只有用户能推进的那一格）/ todo（进度 0）/ doing（做了一半）/ done（已交付且已验收）
//   标记：blocked / watch / waiting / running / delivered
//
// 两条不许动的规则：
//   1. 父状态由子卡**聚合**，不许手填。手填 = 父卡一定会撒谎。
//   2. `decide` 只冻结它自己那一格：兄弟支线照常 doing。否则一个请示会把整条线冻住。

import { P } from './paths.mjs';
import { readJson, writeJson, nowIso } from './store.mjs';

export const STATUSES = ['decide', 'todo', 'doing', 'done'];
export const STATUS_LABEL = { decide: 'DECIDE', todo: 'TODO', doing: 'DOING', done: 'DONE' };
export const FLAGS = ['blocked', 'watch', 'waiting', 'running', 'delivered'];
export const FLAG_LABEL = {
  blocked: 'blocked（卡住）', watch: 'watch（外部在跑）', waiting: 'waiting（等回信）',
  running: 'running（有执行体在跑）', delivered: 'delivered（交付待验收）',
};
/** 兼容层：老板子的中文状态照样能读 */
export const LEGACY_STATUS_MAP = {
  '待用户决定': 'decide', '待派': 'todo', '待办': 'todo', '进行中': 'doing', '阻塞': 'doing', '监控': 'doing', '关闭': 'done',
};
export const LEGACY_FLAG_MAP = { '阻塞': 'blocked', '监控': 'watch' };

export const normalizeStatus = (s) => (STATUSES.includes(s) ? s : (LEGACY_STATUS_MAP[s] || 'todo'));

export function normalizeTask(t) {
  const out = { ...t };
  const flags = new Set(Array.isArray(out.flags) ? out.flags.filter((f) => typeof f === 'string') : []);
  if (LEGACY_FLAG_MAP[out.status]) flags.add(LEGACY_FLAG_MAP[out.status]);
  out.flags = [...flags].filter((f) => FLAGS.includes(f));
  out.status = normalizeStatus(out.status);
  out.parent = out.parent ? String(out.parent) : null;
  out.progress = out.progress === undefined ? null : out.progress;
  out.updatedAt = out.updatedAt || out.createdAt || nowIso();
  return out;
}

/**
 * 父状态聚合。四条判断，顺序有意义：
 *   全 done → done；有 doing → doing（不被 decide 冻住）；有 todo → todo；只剩 decide → decide
 */
export function aggregateStatus(states) {
  const st = (states || []).filter(Boolean);
  if (!st.length) return 'todo';
  if (st.every((s) => s === 'done')) return 'done';
  if (st.some((s) => s === 'doing')) return 'doing';
  if (st.some((s) => s === 'todo')) return 'todo';
  if (st.some((s) => s === 'decide')) return 'decide';
  return 'doing';
}

export function childrenMap(board) {
  const m = new Map();
  for (const t of board.tasks) {
    const k = t.parent || null;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(t);
  }
  for (const list of m.values()) list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return m;
}

/** path 自动生成：根 = id，子 = 父 path + 兄弟序号。禁止手填，否则改层级就一定会错。 */
export function computePaths(board) {
  const byId = new Map(board.tasks.map((t) => [t.id, t]));
  for (const t of board.tasks) if (t.parent && !byId.has(t.parent)) t.parent = null;
  const kids = childrenMap(board);
  const visit = (t, prefix) => {
    t.path = prefix;
    (kids.get(t.id) || []).forEach((k, i) => visit(k, prefix + '.' + (i + 1)));
  };
  for (const r of kids.get(null) || []) visit(r, r.id);
  return board;
}

/** 幂等：规范化 + 算 path + 自底向上聚合 + done 时清流程类标记 */
export function recomputeBoard(board) {
  if (!board || !Array.isArray(board.tasks)) return { version: 2, updatedAt: nowIso(), tasks: [] };
  board.tasks = board.tasks.map(normalizeTask);
  board.version = 2;
  computePaths(board);
  const kids = childrenMap(board);
  const walk = (t) => {
    const list = kids.get(t.id) || [];
    t.children = list.map((k) => k.id);
    if (t.statusManual === undefined) t.statusManual = t.status;
    if (!list.length) return t.status;
    t.status = aggregateStatus(list.map(walk));
    return t.status;
  };
  for (const r of kids.get(null) || []) walk(r);
  // 到了 done，就没有"卡住/在看/在跑/待验收"了；waiting 保留（它可能与 done 并存）
  const DONE_CLEAR = new Set(['delivered', 'running', 'blocked', 'watch']);
  for (const t of board.tasks) {
    if (t.status !== 'done' || !Array.isArray(t.flags) || !t.flags.length) continue;
    t.flags = t.flags.filter((f) => !DONE_CLEAR.has(f));
  }
  return board;
}

export function readBoard(file = P.board) {
  const b = readJson(file, null);
  if (!b || !Array.isArray(b.tasks)) return { version: 2, updatedAt: nowIso(), tasks: [] };
  return recomputeBoard(b);
}

export function writeBoard(board, file = P.board) {
  recomputeBoard(board);
  board.updatedAt = nowIso();
  writeJson(file, board);
  return board;
}

export function upsertTask(task, { file = P.board } = {}) {
  const board = readBoard(file);
  const t = normalizeTask({ createdAt: nowIso(), ...task });
  const i = board.tasks.findIndex((x) => x.id === t.id);
  if (i >= 0) board.tasks[i] = { ...board.tasks[i], ...t, updatedAt: nowIso() };
  else board.tasks.push(t);
  return writeBoard(board, file);
}

export function setTaskStatus(id, status, patch = {}, { file = P.board } = {}) {
  const board = readBoard(file);
  const t = board.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`没有这张卡：${id}`);
  t.status = normalizeStatus(status);
  t.statusManual = t.status;   // 记录"人设的值"，便于审计；父卡最终仍由 recompute 聚合覆盖
  Object.assign(t, patch);
  t.status = normalizeStatus(status);
  t.updatedAt = nowIso();
  return writeBoard(board, file);
}

/** 标记的唯一增删入口 */
export function setTaskFlags(id, { add = [], remove = [] } = {}, patch = {}, { file = P.board } = {}) {
  const board = readBoard(file);
  const t = board.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`没有这张卡：${id}`);
  const set = new Set(t.flags || []);
  for (const f of add) if (FLAGS.includes(f)) set.add(f);
  for (const f of remove) set.delete(f);
  t.flags = [...set];
  Object.assign(t, patch);
  t.updatedAt = nowIso();
  return writeBoard(board, file);
}

/**
 * 验收。**只有决策中枢能调这个函数** —— 这是整个系统权限的唯一分界线。
 * 交付方写 delivered；验收方写 accepted。两者之间不许省略。
 */
export function acceptTask(id, note = '', extra = {}, { file = P.board } = {}) {
  const board = readBoard(file);
  const t = board.tasks.find((x) => x.id === id);
  if (!t) throw new Error(`没有这张卡：${id}`);
  const result = String(extra.result || t.result || '').trim();
  if (!result) {
    const e = new Error(`${id}：缺 result（一句话结论），补上再验收`);
    e.code = 'NEED_RESULT';
    throw e;
  }
  t.status = 'done';
  t.flags = (t.flags || []).filter((f) => f !== 'running' && f !== 'delivered' && f !== 'blocked');
  t.result = result.slice(0, 200);
  t.acceptedAt = nowIso();
  t.acceptedBy = extra.by || 'secretary';
  if (note) t.acceptNote = String(note).slice(0, 300);
  t.updatedAt = nowIso();
  writeBoard(board, file);
  return recomputeBoard(board);
}

/**
 * 事件 → 标记的唯一映射实现。
 * 语义：交付只加 delivered（**不加 done**）；失败/超时只加 blocked，且必须清掉 delivered（不许冒充已交付）。
 */
export const FLAG_RULES = {
  'dispatch.created': { add: ['running'], remove: ['delivered', 'blocked'] },
  'task.progress': { add: ['running'], remove: ['blocked'] },
  'task.delivered': { add: ['delivered'], remove: ['running', 'blocked'] },
  'dispatch.silent': { add: ['blocked'], remove: [] },
  'dispatch.failed': { add: ['blocked'], remove: ['running', 'delivered'] },
  'dispatch.timeout': { add: ['blocked'], remove: ['running', 'delivered'] },
  'task.accepted': { add: [], remove: ['running', 'delivered', 'blocked'] },
};

/** 只改传入的 task 对象，不读写板子（便于单测） */
export function applyFlagsFromEvent(task, event) {
  const rule = FLAG_RULES[event && event.type];
  if (!rule || !task) return { applied: false, task };
  const set = new Set(task.flags || []);
  for (const f of rule.add) if (FLAGS.includes(f)) set.add(f);
  for (const f of rule.remove) set.delete(f);
  task.flags = [...set];
  task.updatedAt = nowIso();
  return { applied: true, task };
}

/** 板子体检：只报，不改 */
export function auditBoard(board = readBoard()) {
  const issues = [];
  const ids = new Set();
  for (const t of board.tasks) {
    if (ids.has(t.id)) issues.push({ id: t.id, kind: 'duplicate-id' });
    ids.add(t.id);
    if (t.status === 'decide' && !String(t.askYou || '').trim()) issues.push({ id: t.id, kind: 'decide-without-askYou' });
    if (t.status === 'done' && !String(t.result || '').trim()) issues.push({ id: t.id, kind: 'done-without-result' });
    if (t.status === 'doing' && !t.proof) issues.push({ id: t.id, kind: 'doing-without-proof' });
    if (t.parent && !board.tasks.some((x) => x.id === t.parent)) issues.push({ id: t.id, kind: 'orphan' });
    if (t.status === 'done' && /等(你|用户)(拍板|决定)|需用户(拍板|决定)/.test(`${t.note || ''} ${t.result || ''}`)
      && !board.tasks.some((x) => x.status === 'decide' && x.parent === t.id)) {
      issues.push({ id: t.id, kind: 'delivered-without-decide' });
    }
  }
  return issues;
}

/**
 * 交卷必须有正文（M10142 移植）：`delivered` 是一种"我交了"的声明，
 * 没有正文（brief.detail / result / note 全空）就等于"只说做完了"——
 * 这正是 agent 系统最常见的撒谎形态，必须在自检里拦下。
 *
 * 返回与 auditBoard 同形的 issues：{ id, kind }。
 */
export function checkDeliveredBody(board) {
  const out = [];
  for (const t of board.tasks || []) {
    const flags = Array.isArray(t.flags) ? t.flags : [];
    const delivered = flags.includes('delivered') || (t.status === 'done' && !!t.deliveredAt);
    if (!delivered) continue;
    const body = [
      t.result,
      t.note,
      (t.brief && (t.brief.detail || t.brief.niban)) || '',
      t.deliveredSummary,
    ].map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
    if (!body.length) out.push({ id: t.id, kind: 'delivered 但没有正文（不许只说"做完了"）' });
  }
  return out;
}
