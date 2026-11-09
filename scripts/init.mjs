#!/usr/bin/env node
// scripts/init.mjs — 干净克隆后的第一条命令。
//
//   node scripts/init.mjs [--force]
//
// 做三件事：
//   1. 在 $SECRETARIAT_HOME（默认 ~/.secretariat）建目录骨架
//   2. 放一块**结构完整的最小示例板**（含 decide / doing / todo / done 与父子聚合）
//   3. 渲染 BOARD.md 与 board.html，让你立刻能用浏览器打开
//
// 不联网、不装依赖、不写任何凭据。

import { initHome } from '../core/scaffold.mjs';

const force = process.argv.includes('--force');
const r = initHome({ force });

console.log(`home   ${r.home}`);
console.log(`创建   ${r.created.length ? r.created.join('\n       ') : '（无需创建，已存在）'}`);
if (r.skipped.length) console.log(`跳过   ${r.skipped.length} 个已存在的文件（--force 可覆盖）`);
console.log(`渲染   ${r.files.md}`);
console.log(`       ${r.files.html}`);
if (r.issues.length) console.log(`自检   ${r.issues.map((i) => `${i.id}:${i.kind}`).join(', ')}`);
console.log(`\n下一步：node scripts/tick.mjs`);
