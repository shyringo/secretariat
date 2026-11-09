// core/render-html.mjs — 单文件看板（零依赖、离线可开、可直接发给别人看）。
//
// 为什么是单文件：任务板要能被双击打开、能被邮件附件带走、能在一个没有 node 的机器上看。
// 为什么不用框架：看板的价值在信息层级，不在构建工具链。

import { STATUSES } from './board.mjs';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const FLAG_CHIP = {
  blocked: ['⛔', '卡住'], watch: ['👀', '在看'], waiting: ['⏳', '等回信'],
  running: ['▶', '在跑'], delivered: ['📦', '待验收'],
};

const CSS = `
:root{--bg:#0f1115;--panel:#171a21;--line:#252a34;--fg:#e6e9ef;--dim:#8b93a3;
--decide:#ffb86b;--doing:#6ea8ff;--todo:#8b93a3;--done:#5fd08a;}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"Segoe UI",system-ui,sans-serif}
header{padding:28px 32px 8px}
h1{margin:0;font-size:22px;letter-spacing:.4px}
.sub{color:var(--dim);font-size:13px;margin-top:6px}
.stats{display:flex;gap:18px;margin:16px 32px 8px;flex-wrap:wrap}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-width:110px}
.stat b{display:block;font-size:20px}
.stat span{color:var(--dim);font-size:12px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px;padding:12px 32px 40px}
section{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
section h2{font-size:13px;text-transform:uppercase;letter-spacing:1.2px;color:var(--dim);margin:2px 0 12px}
.card{border-left:3px solid var(--line);padding:8px 10px;margin:8px 0 0;border-radius:0 8px 8px 0;background:#12151b}
.card.decide{border-left-color:var(--decide)}
.card.doing{border-left-color:var(--doing)}
.card.todo{border-left-color:var(--todo)}
.card.done{border-left-color:var(--done)}
.card .id{font:12px ui-monospace,Consolas,monospace;color:var(--dim)}
.card .title{font-weight:600;margin:2px 0 4px}
.card .kv{color:var(--dim);font-size:13px}
.chip{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;border:1px solid var(--line);margin-right:6px;color:var(--dim)}
.chip.blocked{color:#ff8f8f;border-color:#5a2b2b}
.chip.delivered{color:#ffd28b;border-color:#5a462b}
.chip.running{color:#8fc2ff;border-color:#2b3f5a}
.children{margin-left:14px;border-left:1px dashed var(--line);padding-left:10px}
.empty{color:var(--dim);font-size:13px;padding:6px 2px}
footer{color:var(--dim);font-size:12px;padding:0 32px 32px}
`;

function card(t, childrenOf, depth = 0) {
  const flags = (t.flags || []).map((f) => {
    const [icon, label] = FLAG_CHIP[f] || ['•', f];
    return `<span class="chip ${esc(f)}">${icon} ${esc(label)}</span>`;
  }).join('');
  const ask = t.status === 'decide' && t.askYou ? `<div class="kv">要定的事：${esc(t.askYou)}</div>` : '';
  const result = t.status === 'done' && t.result ? `<div class="kv">结论：${esc(t.result)}</div>` : '';
  const note = t.note ? `<div class="kv">${esc(String(t.note).split('\n')[0])}</div>` : '';
  const kids = childrenOf.get(t.id) || [];
  const inner = kids.length
    ? `<div class="children">${kids.map((k) => card(k, childrenOf, depth + 1)).join('')}</div>`
    : '';
  return `<div class="card ${esc(t.status)}">
    <div class="id">${esc(t.path || t.id)}</div>
    <div class="title">${esc(t.title || '(无标题)')}</div>
    <div>${flags}</div>${ask}${result}${note}${inner}
  </div>`;
}

export function renderHtml(board, meta = {}) {
  const tasks = board.tasks || [];
  const childrenOf = new Map();
  for (const t of tasks) {
    const k = t.parent || null;
    if (!childrenOf.has(k)) childrenOf.set(k, []);
    childrenOf.get(k).push(t);
  }
  const rootsOf = (s) => (childrenOf.get(null) || []).filter((t) => t.status === s);
  const TITLE = { decide: '待你决定', doing: '在做', todo: '待办', done: '已完成' };

  const cols = STATUSES.map((s) => {
    const roots = rootsOf(s);
    const body = roots.length ? roots.map((t) => card(t, childrenOf)).join('') : '<div class="empty">—</div>';
    return `<section><h2>${TITLE[s]} · ${roots.length}</h2>${body}</section>`;
  }).join('');

  const stats = STATUSES.map((s) => `<div class="stat"><b>${tasks.filter((t) => t.status === s).length}</b><span>${TITLE[s]}</span></div>`).join('')
    + `<div class="stat"><b>${tasks.length}</b><span>总卡数</span></div>`;

  const v = meta.verdict;
  const clockLine = v
    ? `钟：${v.quiet ? '安静（无异常）' : `${v.hot.length} hot / ${v.warm.length} warm`} · ${esc(v.at || '')}`
    : '钟：尚未运行（node scripts/tick.mjs）';

  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BOARD</title><style>${CSS}</style></head><body>
<header><h1>BOARD</h1>
<div class="sub">唯一真相源 · 生成于 ${esc(new Date(meta.at || Date.now()).toLocaleString())} · 手改本页无效</div></header>
<div class="stats">${stats}</div>
<main>${cols}</main>
<footer>${clockLine}<br>
状态四个：decide / todo / doing / done。标记是属性：blocked watch waiting running delivered。<br>
done 只由决策中枢写（验收）。交付方只能写 delivered ——「交付 ≠ 验收」。</footer>
</body></html>`;
}
