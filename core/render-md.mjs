// core/render-md.mjs — 任务板的 Markdown 视图（人类可读 + 可 git diff）。
//
// 原则：**不许用"删信息"换"整洁"**。分层靠缩进与分节，不靠砍字段。
// 四个分组是固定的，任何新分组都必须由部署方自己拍板——板子是汇报主渠道，不是收纳箱。

import { STATUSES, STATUS_LABEL } from './board.mjs';
import { localStamp } from './store.mjs';

const FLAG_ICON = { blocked: '⛔', watch: '👀', waiting: '⏳', running: '▶', delivered: '📦' };

function line(t, depth) {
  const pad = '  '.repeat(depth);
  const flags = (t.flags || []).map((f) => FLAG_ICON[f] || `[${f}]`).join('');
  const title = t.title || '(无标题)';
  const result = t.status === 'done' && t.result ? ` — ${t.result}` : '';
  const ask = t.status === 'decide' && t.askYou ? `\n${pad}  ↳ 要定的事：${t.askYou}` : '';
  const note = t.note ? `\n${pad}  · ${String(t.note).split('\n')[0]}` : '';
  return `${pad}- **${t.id}** ${title}${flags ? ' ' + flags : ''}${result}${ask}${note}`;
}

function tree(tasks, childrenOf, depth = 0, out = []) {
  for (const t of tasks) {
    out.push(line(t, depth));
    const kids = childrenOf.get(t.id) || [];
    if (kids.length) tree(kids, childrenOf, depth + 1, out);
  }
  return out;
}

export function renderMarkdown(board, meta = {}) {
  const tasks = board.tasks || [];
  const childrenOf = new Map();
  for (const t of tasks) {
    const k = t.parent || null;
    if (!childrenOf.has(k)) childrenOf.set(k, []);
    childrenOf.get(k).push(t);
  }
  const rootsOf = (status) => (childrenOf.get(null) || []).filter((t) => t.status === status);

  const out = [];
  out.push('# BOARD');
  out.push('');
  out.push(`> 唯一真相源。渲染时间 ${localStamp(new Date(meta.at || Date.now()))}。手改本文件无效——改 \`state/board.json\` 后重新渲染。`);
  out.push('');

  const counts = STATUSES.map((s) => `${STATUS_LABEL[s]} ${tasks.filter((t) => t.status === s).length}`).join(' · ');
  out.push(`**${counts}**`);
  out.push('');

  if (meta.verdict) {
    const v = meta.verdict;
    out.push(`钟：${v.quiet ? '安静（无异常）' : `${v.hot.length} hot / ${v.warm.length} warm`} · 上一轮 ${v.at || '-'}`);
    out.push('');
  }

  const SECTION = {
    decide: '## ◆ 待你决定（唯一需要你动手的地方）',
    doing: '## ▶ 在做',
    todo: '## ○ 待办',
    done: '## ✓ 已完成',
  };
  for (const s of ['decide', 'doing', 'todo', 'done']) {
    const roots = rootsOf(s);
    if (!roots.length) continue;
    out.push(SECTION[s]);
    out.push('');
    out.push(...tree(roots, childrenOf));
    out.push('');
  }

  // 子卡状态与父卡不一致时，单独列一次，避免"父 done 但里面有 decide"被吞掉
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const hidden = tasks.filter((t) => t.status === 'decide' && t.parent
    && (byId.get(t.parent) || {}).status === 'done');
  if (hidden.length) {
    out.push('## ⚠ 被父卡状态遮住的决策点');
    out.push('');
    for (const t of hidden) out.push(`- **${t.path || t.id}** ${t.title || ''} — ${t.askYou || '（缺 askYou）'}`);
    out.push('');
  }

  if (meta.issues && meta.issues.length) {
    out.push('## 自检');
    out.push('');
    for (const i of meta.issues) out.push(`- ${i.id}：${i.kind}`);
    out.push('');
  }

  out.push('---');
  out.push('状态只有四个：`decide`（只有用户能推进的那一格）/ `todo`（进度 0）/ `doing`（做了一半）/ `done`（已交付**且已验收**）。');
  out.push('标记是属性不是状态：`blocked` `watch` `waiting` `running` `delivered`。');
  return out.join('\n');
}
