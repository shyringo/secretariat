// core/clock.mjs — 钟：确定性巡检 + "该不该叫醒"的判决。
//
// 第一性原理：自动推进的本质只有一个——**把唯一的决策中枢叫醒**。
// 所以钟不是"任务执行器"，它只做两件事：发现事实、判断是否值得打断。
//
// 四条不许破的规则：
//   1. 钟里**不调用模型**。只做确定性判断，否则会整夜空烧额度、自言自语。
//   2. 钟越少越好。多一只钟就多一份误报与重复叫醒。
//   3. 同类告警有**冷却**（默认 30 分钟）。没有冷却 = 叫醒轰炸 = 决策中枢开始忽略告警。
//   4. 判决要能自证：写出 verdict 对象（谁触发的、判据是什么、判了多久）。
//
// 三档：hot（立刻叫醒）/ warm（叫醒但只告警声明）/ cold（不单独叫醒，攒到值班轮）。

import fs from 'node:fs';
import path from 'node:path';
import { P } from './paths.mjs';
import { readBoard } from './board.mjs';
import { readEvents, openEvents, appendEvent, writeHeartbeat } from './events.mjs';
import { isFakeDoing, isTaskAlive } from './liveness.mjs';
import { readJson, writeJson, nowIso, ageMinutes, sha1, withLock } from './store.mjs';
import { spawnSync } from 'node:child_process';

export const DEFAULTS = {
  cooldownMin: 30,          // 同类告警冷却
  acceptSlaMin: 15,         // 交付后多久没验收算该催
  idleDoingMin: 45,         // doing 多久无动静算空转
  staleTodoDays: 3,         // todo 多久没动进冷区
  backlogWarn: 200,         // 未 ack 事件积压上限
};

const ACTIONABLE_EVENTS = new Set(['task.delivered', 'task.blocked', 'need.decision', 'dispatch.failed', 'dispatch.timeout']);

/**
 * 纯函数：给定板子/事件/冷却表，算出这一轮的判决。不写盘、不 spawn。
 * 这样它可以被单测直接喂数据，不依赖真实文件。
 */
export function evaluate({ board, events = [], cooldown = {}, now = Date.now(), opts = {} } = {}) {
  const o = { ...DEFAULTS, ...opts };
  const tasks = (board && board.tasks) || [];
  const hot = [];
  const warm = [];
  const cold = [];

  const cooled = (key) => {
    const at = cooldown[key];
    return !at ? true : (now - Date.parse(at)) / 60000 > o.cooldownMin;
  };
  const push = (bucket, kind, taskId, text, detail = {}) => {
    const key = `${kind}:${taskId || '-'}`;
    if (!cooled(key)) return;
    bucket.push({ kind, key, taskId: taskId || null, text, ...detail });
  };

  const eventByTask = new Map();
  for (const e of events) {
    if (!e || !e.taskId) continue;
    const prev = eventByTask.get(e.taskId);
    if (!prev || String(e.ts) > String(prev.ts)) eventByTask.set(e.taskId, e);
  }

  for (const t of tasks) {
    const flags = t.flags || [];
    const lastEv = eventByTask.get(t.id);

    // hot 1：交付了但没验收 —— 这是"谎报进度"的唯一防线
    if (t.status === 'doing' && flags.includes('delivered')) {
      const at = t.deliveredAt || (lastEv && lastEv.type === 'task.delivered' ? lastEv.ts : t.updatedAt);
      if (ageMinutes(at) > o.acceptSlaMin || Number.isNaN(ageMinutes(at))) {
        push(hot, 'accept-overdue', t.id, `交付待验收：${t.id} ${t.title || ''}`.trim(), { ageMin: Math.round(ageMinutes(at)) });
      }
      continue; // 已交付的不再判"空转"
    }

    // hot 2：新的决策点，用户还没见过
    if (t.status === 'decide' && !t.surfacedAt) {
      push(hot, 'decide-unsurfaced', t.id, `有决策点用户还不知道：${t.id} ${t.askYou || t.title || ''}`.trim());
    }

    // hot 3：假进度（写着 doing，没有活证据）
    if (isFakeDoing(t)) {
      push(hot, 'fake-doing', t.id, `假进度：${t.id} 标 doing 但没有存活证据`, { proof: t.proof || null });
    }

    // warm 1：doing 但长时间无事件、产物也没动
    if (t.status === 'doing' && !isFakeDoing(t) && !flags.includes('blocked')) {
      const idle = Math.min(ageMinutes(t.updatedAt), ageMinutes(lastEv && lastEv.ts));
      if (idle > o.idleDoingMin) push(warm, 'idle-doing', t.id, `空转 ${Math.round(idle)} 分钟：${t.id}`);
    }

    // cold：todo 长期不动
    if (t.status === 'todo' && ageMinutes(t.updatedAt) > o.staleTodoDays * 1440) {
      cold.push({ kind: 'stale-todo', key: `stale-todo:${t.id}`, taskId: t.id, text: `todo 超过 ${o.staleTodoDays} 天没动：${t.id}` });
    }

    // 卡住却没说"试过什么" —— 这种 blocked 是伪造的
    if (flags.includes('blocked') && !String(t.note || '').trim()) {
      push(warm, 'blocked-without-note', t.id, `标了 blocked 但没写卡点：${t.id}`);
    }
  }

  // 事件侧：urgent / 需要决策 且未 ack 的，必须叫醒
  const open = openEvents().filter((e) => e && e.level !== 'info' && !o.eventsSeen?.has?.(e.id));
  for (const e of open.slice(0, 5)) {
    if (ACTIONABLE_EVENTS.has(e.type) || e.level === 'urgent') {
      push(hot, 'event-actionable', e.taskId, `事件待处理：${e.type} ${e.summary || ''}`.trim(), { eventId: e.id });
    }
  }
  if (open.length > o.backlogWarn) {
    push(warm, 'queue-backlog', null, `未 ack 事件积压 ${open.length} 条`);
  }

  // 空板 + 空事件：正确的反应是安静，不是找事做
  const quiet = hot.length === 0 && warm.length === 0;
  return {
    at: new Date(now).toISOString(),
    quiet,
    wake: hot.length > 0,
    hot, warm, cold,
    notes: cold.map((c) => c.text),
    stats: {
      tasks: tasks.length,
      byStatus: tasks.reduce((m, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }), {}),
      openEvents: open.length,
      alive: tasks.filter(isTaskAlive).length,
    },
    fingerprint: sha1({ hot: hot.map((x) => x.key), warm: warm.map((x) => x.key) }).slice(0, 12),
  };
}

/**
 * 叫醒 = 调一个外部命令（部署方自己接 agent runtime）。返回是否确认送达。
 *
 * 防撞车（M10142 移植自生产版）：
 *   1. **单飞锁**：同一时刻只允许一个叫醒在跑；后来者直接跳过（不排队、不打断）。
 *   2. **同指纹去重**：同一判决指纹在 minGapMs 内只叫一次（默认 10 分钟）。
 *   3. 「忙则排队」由部署方在 SECRETARIAT_WAKE_CMD 里决定（例如接 --behavior queue 的命令）；
 *      本仓库不猜 runtime 的忙闲接口。
 */
export function callWake(reason, { cmd = P.wakeCmd, timeoutMs = 120_000, fingerprint = null, minGapMs = 10 * 60_000 } = {}) {
  if (!cmd) return { ok: false, skipped: true, why: '未配置 SECRETARIAT_WAKE_CMD' };

  const st = readJson(P.wakeState, {}) || {};
  if (fingerprint && st.fingerprint === fingerprint && st.lastAt) {
    const gapMin = ageMinutes(st.lastAt);
    if (gapMin != null && gapMin * 60_000 < minGapMs) {
      return { ok: true, skipped: true, why: 'same-fingerprint（' + Math.round(gapMin) + ' 分钟前已叫醒）' };
    }
  }

  const run = withLock(P.wakeState + '.lock', () => {
    const r = spawnSync(cmd, [reason], { shell: true, timeout: timeoutMs, encoding: 'utf8' });
    const res = { ok: r.status === 0, status: r.status, signal: r.signal || null, stderr: (r.stderr || '').slice(0, 400) };
    if (res.ok) writeJson(P.wakeState, { lastAt: nowIso(), fingerprint: fingerprint || null, reason: String(reason).slice(0, 200) });
    return res;
  }, { dir: P.locks, staleMs: timeoutMs + 60_000 });

  return run || { ok: false, skipped: true, why: '另一个叫醒正在进行（单飞锁），本轮跳过' };
}

/**
 * 跑一轮钟。副作用（全部落盘）：
 *   state/q/tick-verdict.json   判决（谁触发的、判据是什么）
 *   state/q/last-tick.json      上一轮时间（用于"补课轮"：停机后第一轮要知道自己错过了什么）
 *   state/q/heartbeat.json      我活着
 *   events.jsonl                clock.wake / clock.quiet
 */
export function runTick({ mode = 'tick', dry = false, wake = false, reason = '' } = {}) {
  const sw = readJson(P.switch, { autonomy: true });
  const cooldown = readJson(P.cooldown, {}) || {};
  const board = readBoard();
  const events = readEvents();
  const last = readJson(P.lastTick, null);

  const verdict = evaluate({ board, events, cooldown });
  verdict.mode = mode;
  verdict.autonomy = sw.autonomy !== false;
  verdict.sinceLastMin = last ? Math.round(ageMinutes(last.at || last.ts)) : null;   // 停机补课用
  if (reason) verdict.reason = reason;

  if (!dry) {
    writeJson(P.verdict, verdict);
    writeJson(P.lastTick, { at: verdict.at, mode, fingerprint: verdict.fingerprint });
    writeHeartbeat(`tick:${mode}`, { verdict: verdict.fingerprint });
    for (const item of [...verdict.hot, ...verdict.warm]) cooldown[item.key] = verdict.at;
    writeJson(P.cooldown, cooldown);
  }

  // 叫醒：只有 hot 且总开关开着才动手
  let wakeResult = { ok: false, skipped: true, why: 'not-needed' };
  if (!dry && verdict.wake && verdict.autonomy) {
    const text = [...verdict.hot, ...verdict.warm].map((x) => `- ${x.text}`).join('\n').slice(0, 900);
    if (wake) {
      wakeResult = callWake(`【${mode}】\n${text}`);
      // 双向验证：说"叫了"不算，必须有回执。没有回执 = 叫醒可能失败（这是最危险的状态）
      if (!wakeResult.ok) {
        appendEvent({
          type: 'clock.wake', level: 'warn', from: 'clock',
          summary: `叫醒未确认：${wakeResult.why || `exit=${wakeResult.status}`}`,
          meta: { hot: verdict.hot.length, mode },
        });
      }
    }
  }
  verdict.wakeResult = wakeResult;

  if (!dry) {
    if (verdict.quiet) {
      // 安静也记一条，但只留极小的足迹；否则"没事"与"钟死了"看起来一样
      appendEvent({ type: 'clock.quiet', level: 'info', from: 'clock', summary: `无异常（${verdict.stats.tasks} 张卡 / ${verdict.stats.openEvents} 条未 ack）`, dedupeKey: `quiet:${mode}:${verdict.at.slice(0, 13)}` });
    } else if (verdict.hot.length) {
      appendEvent({
        type: 'clock.wake', level: 'warn', from: 'clock',
        summary: `${verdict.hot.length} 条需要立刻处理：${verdict.hot.map((x) => x.kind).join(',')}`,
        meta: { keys: verdict.hot.map((x) => x.key) },
        dedupeKey: `wake:${verdict.fingerprint}`,
      });
    }
  }
  return verdict;
}

export const parseTickArgs = (argv = process.argv.slice(2)) => {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const nxt = argv[i + 1];
    if (nxt === undefined || nxt.startsWith('--')) o[k] = true;
    else { o[k] = nxt; i++; }
  }
  return o;
};

export function formatVerdict(v) {
  const lines = [];
  lines.push(`# tick · ${v.at}   mode=${v.mode || 'tick'}`);
  lines.push(`板子 ${v.stats.tasks} 张卡 ${JSON.stringify(v.stats.byStatus)} · 未 ack 事件 ${v.stats.openEvents} · 有活证据 ${v.stats.alive}`);
  if (v.sinceLastMin !== null && v.sinceLastMin > 30) lines.push(`（距上一轮 ${v.sinceLastMin} 分钟 —— 期间可能停过机，本轮按补课处理）`);
  if (v.quiet) lines.push('判决：QUIET —— 不叫醒（这是正确结果，不是失败）');
  if (v.hot.length) {
    lines.push('判决：WAKE（hot）');
    for (const x of v.hot) lines.push(`  ● [${x.kind}] ${x.text}`);
  }
  if (v.warm.length) {
    lines.push(`warm（${v.hot.length ? '一并带上' : '叫醒但只告警'}）：`);
    for (const x of v.warm) lines.push(`  ○ [${x.kind}] ${x.text}`);
  }
  if (v.cold.length) {
    lines.push(`cold（不单独叫醒，攒到值班轮）：${v.cold.length} 条`);
    for (const x of v.cold.slice(0, 5)) lines.push(`  · ${x.text}`);
  }
  if (v.autonomy === false) lines.push('总开关=off：只巡检、不叫醒（秘书处停在原地等）');
  if (v.wakeResult && !v.wakeResult.skipped) lines.push(`叫醒命令：${v.wakeResult.ok ? 'ok' : `失败 ${v.wakeResult.why || v.wakeResult.status}`}`);
  else if (v.wakeResult && v.wakeResult.skipped) {
    lines.push(v.wakeResult.why === 'not-needed'
      ? '叫醒命令：未请求（本轮不带 --wake；带 --wake 才会真的调 $SECRETARIAT_WAKE_CMD）'
      : `叫醒命令：未执行（${v.wakeResult.why}）`);
  }
  return lines.join('\n');
}

export const verdictPath = () => P.verdict;
export const lastTickMtimeMs = () => {
  try { return fs.statSync(P.lastTick).mtimeMs; } catch { return 0; }
};
export const cooldownPath = () => path.join(P.q, 'alert-cooldown.json');
