// core/liveness.mjs — 存活判据：**全系统唯一一份**。
//
// 家规原话：状态写成"进行中"，就必须真的有人在推进。所以"是否活着"不能靠感觉，
// 必须靠一个可执行判据。任何模块要问"这事是不是真的在动"，都调这里，不许另写一套。
//
// proof.type 有五种，覆盖现实里全部"真的在推进"的形态：
//   process  —— 直跑的进程（pid 还在）
//   dispatch —— 一次性派单（派单记录存在 + 状态 running + pid 在）
//   service  —— 常驻服务（同上，语义上区分"不是一次性任务"）
//   session  —— 有一个对话会话在被写（决策中枢本人在岗）
//   file     —— 某个活跃产物/日志在 idleMin 内被写过（"有人还在往里写东西"）
//   user     —— 等用户动作（**不算停摆**，这是关键的一条：待用户决定不是死）
//
// 开源版刻意把"按计划任务名查 Windows 计划任务"那一支删掉了：它绑定平台，
// 正确做法是把 service 的证据交给部署方自己生成（例如写一个 dispatch 记录）。

import fs from 'node:fs';
import path from 'node:path';
import { P } from './paths.mjs';
import { readJson } from './store.mjs';

export function pidAlive(pid) {
  const n = Number(pid);
  if (!n || !Number.isFinite(n) || n <= 0) return false;
  try { process.kill(n, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

export const readDispatch = (id) => (id ? readJson(path.join(P.dispatches, `${id}.json`), null) : null);

const dispatchAlive = (id) => {
  const d = readDispatch(id);
  return !!(d && d.status === 'running' && pidAlive(d.pid));
};

/** 会话文件是否在 sessionIdleMin 分钟内被写过 = "这个人在岗" */
export function sessionAlive(sessionPath, idleMin = 45) {
  if (!sessionPath) return false;
  try { return (Date.now() - fs.statSync(sessionPath).mtimeMs) < idleMin * 60_000; } catch { return false; }
}

export function isTaskAlive(task) {
  const proof = (task && task.proof) || {};
  switch (proof.type) {
    case 'process': return pidAlive(proof.pid);
    case 'dispatch':
    case 'service': return dispatchAlive(proof.dispatchId);
    case 'session': return sessionAlive(proof.sessionPath || proof.path, proof.idleMin || 45);
    case 'file': return sessionAlive(proof.path, proof.idleMin || 45);
    case 'user': return true;
    default: return false;
  }
}

/**
 * 一张卡"看起来在做、其实没人做"= 假进度。
 * 例外：doing + delivered = 交付待验收，属于"确实做完了在等人看"，不算假。
 */
export function isFakeDoing(task) {
  if (!task || task.status !== 'doing') return false;
  if ((task.flags || []).includes('delivered')) return false;
  if ((task.flags || []).includes('waiting')) return false;      // 等外部回信
  if ((task.flags || []).includes('blocked')) return false;      // 已明说卡住
  if (task.statusManual === 'decide') return false;
  return !isTaskAlive(task);
}
