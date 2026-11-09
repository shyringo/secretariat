// core/store.mjs — 文件存储原语。
//
// 三条硬约束（生产事故换来的，别改）：
//   1. 写文件必须**原子**：临时文件 → rename。绝不原地 truncate + 写。
//      否则别的进程会读到半截文件，表现为"随机语法错误"或"看板假故障"。
//   2. 事件队列用 append-only JSONL：追加写天然免锁，多个写入者不会互相覆盖。
//   3. 锁只在**跨进程互斥**时用，且必须带 stale 超时（否则一次崩溃永久死锁）。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const nowIso = () => new Date().toISOString();

/** 距现在多少分钟；无效时间返回 Infinity（"从来没发生过"） */
export const ageMinutes = (iso) => {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? (Date.now() - t) / 60000 : Infinity;
};

export const localStamp = (dt = new Date()) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${z(dt.getMonth() + 1)}-${z(dt.getDate())} ${z(dt.getHours())}:${z(dt.getMinutes())}`;
};

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/** 原子写：写同目录临时文件 → fsync → rename 覆盖 */
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  const body = JSON.stringify(obj, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, body);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return file;
}

export function appendLine(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8');
  return file;
}

export function readLines(file) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of raw.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch { /* 坏行跳过：宁可少一条，也不要整个队列读不出来 */ }
  }
  return out;
}

/** 按 UTF-8 字节数截断，保证不切坏多字节字符 */
export const clipBytes = (s, max) => {
  const buf = Buffer.from(String(s), 'utf8');
  if (buf.length <= max) return String(s);
  return buf.subarray(0, max).toString('utf8').replace(/\uFFFD+$/, '');
};

export const sha1 = (v) => crypto.createHash('sha1')
  .update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');

/**
 * 跨进程互斥。拿不到锁直接返回 null（调用方安静退出，下一轮再来），不阻塞。
 * staleMs：锁文件比这还老，视为上次崩溃留下的，直接接管。
 */
export function withLock(name, fn, { dir, staleMs = 20 * 60_000 } = {}) {
  const lockDir = dir || path.join(path.dirname(name), '');
  const file = path.isAbsolute(name) ? name : path.join(lockDir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs > staleMs) { try { fs.unlinkSync(file); } catch { /* ignore */ } }
  } catch { /* 不存在，正常 */ }
  let fd;
  try {
    fd = fs.openSync(file, 'wx');
  } catch {
    return null; // 别人在跑
  }
  const release = () => {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(file); } catch { /* ignore */ }
  };
  try {
    return fn(release);
  } catch (e) {
    release();
    throw e;
  }
}

/** 月度日志轮转：超过 keepMonths 的日志归档成 .gz 之外的东西太多，这里只做"移动不删除" */
export function rotateMonthlyLogs({ dir, keepMonths = 6 } = {}) {
  if (!dir) return [];
  const moved = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const archive = path.join(dir, 'archive');
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - keepMonths);
  for (const n of names) {
    if (!/^\d{4}-\d{2}\.jsonl$/.test(n)) continue;
    const [y, m] = n.replace('.jsonl', '').split('-').map(Number);
    if (new Date(y, m - 1, 1) >= cutoff) continue;
    fs.mkdirSync(archive, { recursive: true });
    const to = path.join(archive, n);
    try { fs.renameSync(path.join(dir, n), to); moved.push(to); } catch { /* ignore */ }
  }
  return moved;
}

export function log(file, tag, msg, obj = {}) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ ts: nowIso(), tag, msg, ...obj }) + '\n', 'utf8');
  } catch { /* 日志写不动不该让主流程挂掉 */ }
}
