// core/scaffold.mjs — 初始化一个可运行的秘书处（干净克隆后的第一步）。
//
// 目标：`init` 之后，不需要改一行代码就能 render + tick。
// 所以初始板子必须是**结构完整的最小样例**：四个状态各一张，父子聚合各一例，
// 让新读者第一眼就看到"decide 只冻结自己那一格"长什么样。

import fs from 'node:fs';
import path from 'node:path';
import { P, ensureDirs } from './paths.mjs';
import { readJson, writeJson, nowIso } from './store.mjs';
import { renderAll } from './render.mjs';
import { writeBoard } from './board.mjs';
import { writeHeartbeat } from './events.mjs';

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

/** 示例板：**完全虚构**。刻意不含任何真实项目、人名、领域。 */
export function exampleBoard({ memoryPath = P.memory } = {}) {
  return {
    version: 2,
    updatedAt: nowIso(),
    tasks: [
      {
        id: 'E1', title: '把散落的调研笔记收成一份可交付的结论', status: 'doing',
        note: '示例：父卡由子卡聚合，不需要手填状态。',
        // 示例的"活证据"指向 init 时刚写过的 state/memory.md：
        // 判据的原话是"状态=进行中 ⇒ 必须有可验证的推进证据"，而不是"必须有 pid"。
        proof: { type: 'file', path: memoryPath, idleMin: 60 * 24 * 365 },
        createdAt: ago(1200),
      },
      {
        id: 'E1.1', parent: 'E1', title: '整理笔记里的重复结论', status: 'doing',
        proof: { type: 'file', path: memoryPath, idleMin: 60 * 24 * 365 }, createdAt: ago(900),
      },
      {
        id: 'E1.2', title: '这份结论要不要对外发布？', parent: 'E1', status: 'decide',
        askYou: '发布 / 只留内部 / 暂存。建议先内部评审。',
        note: '示例：这一格冻结，但 E1.1 照样在推进 —— 父卡仍然是 doing。',
        createdAt: ago(800),
      },
      { id: 'E1.3', parent: 'E1', title: '补一页方法说明', status: 'todo', createdAt: ago(700) },
      {
        id: 'E4', title: '示例：一个需要你拍板的决策点', status: 'decide',
        askYou: '先做 A 还是先做 B？建议先做 A（成本低、可回滚）。',
        note: '示例：决策卡必须写清"要定什么 / 有哪些选项 / 建议是什么"。',
        createdAt: ago(500),
      },
      {
        id: 'E2', title: '给一个长期任务写清楚下次要做什么', status: 'todo',
        note: '示例：todo 超过 3 天没动会进冷区（只记录，不叫醒）。', createdAt: ago(6000),
      },
      {
        id: 'E3', title: '跑通一次最小闭环', status: 'done',
        result: 'init → render → tick 三步都能在一个空目录里跑完。',
        createdAt: ago(3000), acceptedAt: ago(2400),
      },
    ],
  };
}

export function initHome({ force = false } = {}) {
  ensureDirs();
  const created = [];
  const skipped = [];

  const put = (file, make) => {
    if (fs.existsSync(file) && !force) { skipped.push(file); return; }
    make();
    created.push(file);
  };

  // 用 writeBoard 而不是裸 writeJson：它会把 path 算好并落盘，干净克隆后 board.json 就是完整形态
  put(P.board, () => writeBoard(exampleBoard({ memoryPath: P.memory })));
  put(P.events, () => fs.writeFileSync(P.events, '', 'utf8'));
  put(P.acks, () => fs.writeFileSync(P.acks, '', 'utf8'));
  put(P.switch, () => writeJson(P.switch, { autonomy: true, reason: '初始状态', updatedBy: 'user', updatedAt: nowIso() }));
  put(P.memory, () => fs.writeFileSync(P.memory, [
    '# memory',
    '',
    '> 决策中枢的"我上一轮在想什么"。只写**指针**，不写完成总结。',
    '> 这一份的意义：会话没了，下一个我也能接上。',
    '',
    `- 上次更新：${nowIso()}`,
    '- 当前最重要的一件事：（init 后自己填）',
    '- 有未闭环的决策点吗：（有就写卡号）',
    '',
  ].join('\n'), 'utf8'));
  put(P.dispatches, () => fs.mkdirSync(P.dispatches, { recursive: true }));

  writeHeartbeat('init');
  const r = renderAll();
  return { home: P.home, created, skipped, files: { md: r.fileMd, html: r.fileHtml }, issues: r.issues };
}

export const homeIsInitialized = () => fs.existsSync(P.board);
export const readSwitchState = () => ({ autonomy: true, ...(readJson(P.switch, {}) || {}) });
