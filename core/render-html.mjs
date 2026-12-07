// core/render-html.mjs — 单文件看板（零依赖、离线可开、可直接发给别人看）。
//
// 为什么是单文件：任务板要能被双击打开、能被邮件附件带走、能在一个没有 node 的机器上看。
// 为什么不用框架：看板的价值在信息层级，不在构建工具链。
//
// i18n（默认英文）：界面骨架文案全部来自 core/i18n.mjs 的词典，每个文案节点带 data-i18n，
// 右上角一个按钮原地切换（不刷新，选择存 localStorage）。**任务内容不翻译**。

import { STATUSES } from './board.mjs';
import { DEFAULT_LANG, CLIENT_DICT, normalizeLang, t } from './i18n.mjs';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const FLAG_ICON = {
  blocked: '⛔', watch: '👀', waiting: '⏳', running: '▶', delivered: '📦',
};

const CSS = `
:root{--bg:#0f1115;--panel:#171a21;--line:#252a34;--fg:#e6e9ef;--dim:#8b93a3;
--decide:#ffb86b;--doing:#6ea8ff;--todo:#8b93a3;--done:#5fd08a;}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"Segoe UI",system-ui,sans-serif}
header{padding:28px 32px 8px;position:relative}
h1{margin:0;font-size:22px;letter-spacing:.4px}
.sub{color:var(--dim);font-size:13px;margin-top:6px}
#langbtn{position:absolute;top:24px;right:32px;background:var(--panel);color:var(--fg);
border:1px solid var(--line);border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer;font-family:inherit}
#langbtn:hover{border-color:var(--dim)}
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

function card(task, childrenOf, lang) {
  const flags = (task.flags || []).map((f) => {
    const icon = FLAG_ICON[f] || '•';
    const key = `flag.${f}`;
    const known = typeof t(lang, key) === key ? false : true;
    return known
      ? `<span class="chip ${esc(f)}">${icon} <span data-i18n="${esc(key)}">${esc(t(lang, key))}</span></span>`
      : `<span class="chip ${esc(f)}">${icon} ${esc(f)}</span>`;
  }).join('');
  const ask = task.status === 'decide' && task.askYou
    ? `<div class="kv"><span data-i18n="card.askYou">${esc(t(lang, 'card.askYou'))}</span>${esc(task.askYou)}</div>` : '';
  const result = task.status === 'done' && task.result
    ? `<div class="kv"><span data-i18n="card.result">${esc(t(lang, 'card.result'))}</span>${esc(task.result)}</div>` : '';
  const note = task.note ? `<div class="kv">${esc(String(task.note).split('\n')[0])}</div>` : '';
  const kids = childrenOf.get(task.id) || [];
  const inner = kids.length
    ? `<div class="children">${kids.map((k) => card(k, childrenOf, lang)).join('')}</div>`
    : '';
  const title = task.title || t(lang, 'card.untitled');
  return `<div class="card ${esc(task.status)}">
    <div class="id">${esc(task.path || task.id)}</div>
    <div class="title">${esc(title)}</div>
    <div>${flags}</div>${ask}${result}${note}${inner}
  </div>`;
}

export function renderHtml(board, meta = {}) {
  const lang = normalizeLang(meta.lang || DEFAULT_LANG);
  const tasks = board.tasks || [];
  const childrenOf = new Map();
  for (const task of tasks) {
    const k = task.parent || null;
    if (!childrenOf.has(k)) childrenOf.set(k, []);
    childrenOf.get(k).push(task);
  }
  const rootsOf = (s) => (childrenOf.get(null) || []).filter((x) => x.status === s);

  const cols = STATUSES.map((s) => {
    const roots = rootsOf(s);
    const key = `col.${s}`;
    const head = `<h2 data-i18n="${key}" data-n="${roots.length}">${esc(t(lang, key))} · ${roots.length}</h2>`;
    const body = roots.length
      ? roots.map((x) => card(x, childrenOf, lang)).join('')
      : `<div class="empty" data-i18n="empty">${esc(t(lang, 'empty'))}</div>`;
    return `<section>${head}${body}</section>`;
  }).join('');

  const stats = STATUSES.map((s) => {
    const n = tasks.filter((x) => x.status === s).length;
    return `<div class="stat"><b>${n}</b><span data-i18n="col.${s}">${esc(t(lang, `col.${s}`))}</span></div>`;
  }).join('') + `<div class="stat"><b>${tasks.length}</b><span data-i18n="stat.total">${esc(t(lang, 'stat.total'))}</span></div>`;

  const v = meta.verdict;
  let clockKey = 'clock.notRun';
  let clockVars = {};
  if (v) {
    clockKey = v.quiet ? 'clock.quiet' : 'clock.busy';
    clockVars = v.quiet ? { at: v.at || '' } : { hot: v.hot.length, warm: v.warm.length, at: v.at || '' };
  }
  const clockLine = `<span data-i18n="${clockKey}" data-vars="${esc(JSON.stringify(clockVars))}">${esc(t(lang, clockKey, clockVars))}</span>`;

  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t(lang, 'doc.title'))}</title><style>${CSS}</style></head><body>
<header><h1 data-i18n="doc.title">${esc(t(lang, 'doc.title'))}</h1>
<button id="langbtn" data-i18n="lang.button" title="${esc(t(lang, 'lang.button.title'))}">${esc(t(lang, 'lang.button'))}</button>
<div class="sub" data-i18n="header.sub" data-vars="${esc(JSON.stringify({ at: new Date(meta.at || Date.now()).toLocaleString() }))}">${esc(t(lang, 'header.sub', { at: new Date(meta.at || Date.now()).toLocaleString() }))}</div></header>
<div class="stats">${stats}</div>
<main>${cols}</main>
<footer>${clockLine}<br>
<span data-i18n="footer.statuses">${esc(t(lang, 'footer.statuses'))}</span><br>
<span data-i18n="footer.acceptance">${esc(t(lang, 'footer.acceptance'))}</span></footer>
<script>
(function () {
  var DICT = ${JSON.stringify(CLIENT_DICT)};
  var KEY = 'secretariat_lang';
  function lang() {
    try { var q = new URLSearchParams(location.search).get('lang'); if (q) return q === 'zh' ? 'zh' : 'en'; } catch (e) {}
    try { var s = localStorage.getItem(KEY); if (s) return s === 'zh' ? 'zh' : 'en'; } catch (e) {}
    return document.documentElement.lang === 'zh' ? 'zh' : 'en';
  }
  function apply(l) {
    var dict = DICT[l] || DICT.en, other = dict['lang.button'];
    document.documentElement.lang = l;
    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i], k = el.getAttribute('data-i18n'), raw = dict[k];
      if (raw == null) continue;
      var vars = {};
      try { vars = JSON.parse(el.getAttribute('data-vars') || '{}'); } catch (e) {}
      var text = raw.replace(/\\{(\\w+)\\}/g, function (m, name) { return vars[name] != null ? String(vars[name]) : m; });
      if (el.hasAttribute('data-n')) text += ' · ' + el.getAttribute('data-n');
      el.textContent = text;
    }
    var btn = document.getElementById('langbtn');
    if (btn && other != null) btn.textContent = other;
    document.title = dict['doc.title'] || document.title;
    try { localStorage.setItem(KEY, l); } catch (e) {}
  }
  var btn = document.getElementById('langbtn');
  if (btn) btn.addEventListener('click', function () { apply(lang() === 'zh' ? 'en' : 'zh'); });
  apply(lang());
})();
</script>
</body></html>`;
}
