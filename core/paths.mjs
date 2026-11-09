// core/paths.mjs — 一切路径的唯一来源。
//
// 开源版与原实现的唯一差别：**没有任何绝对路径**。
// 部署方通过 SECRETARIAT_HOME 指定"秘书处的工作目录"，默认 ~/.secretariat。
// 所有上层模块只 import 这里，不许自己拼 home 路径（口径唯一）。

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const HOME = process.env.SECRETARIAT_HOME
  ? path.resolve(process.env.SECRETARIAT_HOME)
  : path.join(os.homedir(), '.secretariat');

const p = (...a) => path.join(HOME, ...a);

export const P = {
  home: HOME,
  // 真相源
  board: p('state', 'board.json'),
  boardMd: p('BOARD.md'),
  boardHtml: p('board.html'),
  // 事件队列
  events: p('state', 'events', 'events.jsonl'),
  acks: p('state', 'events', 'acks.jsonl'),
  decisions: p('state', 'decisions'),
  // 运行态
  state: p('state'),
  q: p('state', 'q'),
  locks: p('state', 'locks'),
  logs: p('state', 'logs'),
  switch: p('state', 'switch.json'),
  memory: p('state', 'memory.md'),
  heartbeat: p('state', 'q', 'heartbeat.json'),
  lastTick: p('state', 'q', 'last-tick.json'),
  verdict: p('state', 'q', 'tick-verdict.json'),
  cooldown: p('state', 'q', 'alert-cooldown.json'),
  wakeState: p('state', 'q', 'wake-state.json'),
  // 派单
  dispatches: p('dispatches'),
  dispatchOut: p('dispatches', 'out'),
  // 环境钩子
  wakeCmd: process.env.SECRETARIAT_WAKE_CMD || null,
};

export function ensureDirs() {
  for (const dir of [P.state, P.events ? path.dirname(P.events) : null, P.decisions,
    P.q, P.locks, P.logs, P.dispatches, P.dispatchOut]) {
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }
}

export const relHome = (f) => {
  try { return path.relative(HOME, path.resolve(f)) || '.'; } catch { return String(f); }
};
