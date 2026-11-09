#!/usr/bin/env node
// scripts/tick.mjs — 时钟入口。
//
//   node scripts/tick.mjs            # 巡检 + 写判决（不叫醒）
//   node scripts/tick.mjs --dry      # 只判定，不落盘、不叫醒（调试用）
//   node scripts/tick.mjs --wake     # 判决为 hot 时调用 $SECRETARIAT_WAKE_CMD
//   node scripts/tick.mjs --mode duty # 值班轮（规则相同，语义不同：没人叫也要动）
//
// 钟自己不调用模型。它只回答一个问题：**现在值不值得打断唯一的决策中枢？**
// "安静"是正确结果。把安静当失败，系统就会开始整夜自言自语。

import { runTick, formatVerdict } from '../core/clock.mjs';
import { homeIsInitialized } from '../core/scaffold.mjs';

if (!homeIsInitialized()) {
  console.error('还没有初始化。先跑：node scripts/init.mjs');
  process.exit(2);
}

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const val = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};

const v = runTick({ mode: val('mode', 'tick'), dry: flag('dry'), wake: flag('wake'), reason: val('reason', '') });
console.log(formatVerdict(v));
process.exit(0);
