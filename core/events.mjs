// core/events.mjs — 事件队列：执行体与决策中枢之间**唯一**的通道。
//
// 设计要点（每条都对应一个真实故障）：
//   · append-only JSONL：追加写免锁；JSON 数组 + 文件锁在多写入者下会产出半截文件。
//   · 幂等 dedupeKey：同一件事重复报，只留第一条。否则一次重试就是一次重复轰炸。
//   · 单条 ≤1.5KB：事件是"回执"，不是"正文"。正文落 artifacts/，事件里只放摘要 + 路径。
//     不设上限的后果是队列变成日志垃圾场，读队列的成本压过读板子。
//   · ack 与事件分开存：没 ack 的下一轮继续可见。事件不删（删了就没法复盘）。

import fs from 'node:fs';
import path from 'node:path';
import { P } from './paths.mjs';
import { appendLine, readLines, readJson, writeJson, nowIso, clipBytes, sha1 } from './store.mjs';

export const MAX_EVENT_BYTES = 1536;
export const LEVELS = ['info', 'warn', 'urgent'];
export const TYPES = [
  'task.progress', 'task.delivered', 'task.blocked', 'task.accepted',
  'need.decision', 'dispatch.created', 'dispatch.failed', 'dispatch.timeout',
  'dispatch.silent', 'clock.wake', 'clock.quiet', 'note', 'task.retired',
];

const seenCache = { at: 0, keys: new Set() };

function recentDedupeKeys() {
  // 30 秒内复用缓存：一次 tick 里可能连续追加多条
  if (Date.now() - seenCache.at < 30_000 && seenCache.keys.size) return seenCache.keys;
  const keys = new Set();
  for (const e of readLines(P.events).slice(-3000)) if (e && e.dedupeKey) keys.add(e.dedupeKey);
  seenCache.at = Date.now();
  seenCache.keys = keys;
  return keys;
}

/**
 * 追加一条事件。返回 {ok, id, deduped}。
 * ev 必须含：type, summary；建议含 taskId / level / from / meta / evidence / dedupeKey。
 */
export function appendEvent(ev = {}) {
  const type = String(ev.type || 'note');
  if (!TYPES.includes(type)) throw new Error(`未知事件类型：${type}`);
  const level = LEVELS.includes(ev.level) ? ev.level : 'info';
  const userKey = ev.dedupeKey ? String(ev.dedupeKey) : null;
  const dedupeKey = userKey || null;
  if (dedupeKey && recentDedupeKeys().has(dedupeKey)) return { ok: true, deduped: true, id: null };

  const id = ev.id || `evt-${sha1(`${type}|${ev.taskId || ''}|${ev.summary || ''}|${nowIso()}`).slice(0, 14)}`;
  let out = {
    id,
    ts: ev.ts || nowIso(),
    from: ev.from || 'unknown',
    type,
    level,
    taskId: ev.taskId ? String(ev.taskId) : null,
    summary: clipBytes(ev.summary || '', 500),
    meta: ev.meta && typeof ev.meta === 'object' ? ev.meta : {},
    evidence: Array.isArray(ev.evidence) ? ev.evidence.slice(0, 8).map(String) : [],
  };
  if (dedupeKey) out.dedupeKey = dedupeKey;

  // 体积兜底：先把 meta/evidence 压掉，再压 summary，最后才允许超
  let line = JSON.stringify(out);
  if (Buffer.byteLength(line) > MAX_EVENT_BYTES) {
    out = { ...out, meta: {}, evidence: out.evidence.slice(0, 2) };
    line = JSON.stringify(out);
  }
  if (Buffer.byteLength(line) > MAX_EVENT_BYTES) {
    out.summary = clipBytes(out.summary, Math.max(120, MAX_EVENT_BYTES - 400));
    line = JSON.stringify(out);
  }
  appendLine(P.events, out);
  if (dedupeKey) recentDedupeKeys().add(dedupeKey);
  return { ok: true, id, deduped: false };
}

export const readEvents = () => readLines(P.events);

export function ackedIds() {
  return new Set(readLines(P.acks).map((a) => a && a.id).filter(Boolean));
}

/** 未 ack 的事件（旧的在前）。这是"决策中枢醒来要看的东西"。 */
export function openEvents() {
  const acked = ackedIds();
  return readEvents().filter((e) => e && e.id && !acked.has(e.id));
}

export function ackEvent(id, note = '', by = 'secretary') {
  if (!id) return false;
  appendLine(P.acks, { id, ts: nowIso(), by, note: clipBytes(note, 200) });
  return true;
}

/** 心跳：证明"钟还活着"。看门狗靠它判断钟本身有没有死。 */
export function writeHeartbeat(by = 'clock', extra = {}) {
  writeJson(P.heartbeat, { at: nowIso(), by, pid: process.pid, ...extra });
  return P.heartbeat;
}

export const SELF_TYPES = new Set(['clock.wake', 'clock.quiet', 'dispatch.silent']);
export const isClockSelfEvent = (e) => !!(e && SELF_TYPES.has(e.type));

/** 事件队列体检：给 status 命令用，不修数据 */
export function queueStats() {
  const all = readEvents();
  const open = openEvents();
  let bytes = 0;
  try { bytes = fs.statSync(P.events).size; } catch { /* 队列还不存在 */ }
  return {
    file: P.events,
    exists: fs.existsSync(P.events),
    bytes,
    total: all.length,
    open: open.length,
    oldestOpen: open.length ? open[0].ts : null,
    byType: open.reduce((m, e) => ({ ...m, [e.type]: (m[e.type] || 0) + 1 }), {}),
  };
}

export const eventsPath = () => P.events;
export const dispatchDir = () => P.dispatches;
export const readDispatchRecord = (id) => readJson(path.join(P.dispatches, `${id}.json`), null);
