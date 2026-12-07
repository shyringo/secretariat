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
.toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 32px 0}
#q{flex:1 1 260px;min-width:200px;background:var(--panel);border:1px solid var(--line);border-radius:9px;color:var(--fg);padding:9px 12px;font:14px/1.4 inherit}
#q:focus{outline:none;border-color:var(--dim)}
#qclr{background:transparent;border:0;color:var(--dim);font-size:12px;cursor:pointer;padding:4px 6px}
.fbtn{background:var(--panel);border:1px solid var(--line);border-radius:99px;color:var(--dim);padding:5px 12px;font:12px/1.4 inherit;cursor:pointer}
.fbtn.on{color:var(--fg);border-color:var(--decide)}
#qhit{color:var(--dim);font-size:12px}
.card.hidden{display:none!important}
.card .id{display:flex;align-items:center;gap:8px}
.tid{font:12px ui-monospace,Consolas,monospace;color:var(--fg);background:#1d222c;border:1px solid var(--line);border-radius:6px;padding:1px 6px;cursor:pointer}
.tid:hover{border-color:var(--dim)}
#noresult{color:var(--dim);font-size:14px;padding:24px 32px;display:none}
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
  const hay = [task.id, task.path, task.title, task.note, task.result, task.askYou].filter(Boolean).join(' ').toLowerCase();
  const tid = String(task.path || task.id);
  return `<div class="card ${esc(task.status)}" data-status="${esc(task.status)}" data-search="${esc(hay)}">
    <div class="id"><b class="tid" data-id="${esc(tid)}" title="${esc(t(lang, 'card.copy'))}">${esc(tid)}</b><span>${esc(task.status)}</span></div>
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
<div class="toolbar">
  <input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(t(lang, 'search.placeholder'))}">
  <button id="qclr" data-i18n="search.clear">${esc(t(lang, 'search.clear'))}</button>
  <span id="qhit"></span>
  <span data-i18n="filter.pick">${esc(t(lang, 'filter.pick'))}</span>
  <button class="fbtn on" data-f="all" data-i18n="filter.all">${esc(t(lang, 'filter.all'))}</button>
  ${STATUSES.map((x) => `<button class="fbtn" data-f="${x}" data-i18n="col.${x}">${esc(t(lang, `col.${x}`))}</button>`).join('')}
</div>
<div class="stats">${stats}</div>
<main id="cols">${cols}</main>
<div id="noresult" data-i18n="search.none">${esc(t(lang, 'search.none'))}</div>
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
    var q2 = document.getElementById('q');
    if (q2 && dict['search.placeholder']) q2.setAttribute('placeholder', dict['search.placeholder']);
    try { localStorage.setItem(KEY, l); } catch (e) {}
  }
  // ---------- 搜索 / 筛选（本地过滤 DOM + 记忆） ----------
  var QKEY = 'secretariat_q', FKEY = 'secretariat_filter';
  var q = document.getElementById('q'), hit = document.getElementById('qhit'), nores = document.getElementById('noresult');
  var filter = 'all';
  function allCards() { return Array.prototype.slice.call(document.querySelectorAll('.card')); }
  function applyFilter() {
    var term = (q && q.value || '').trim().toLowerCase();
    var shown = 0, total = allCards().length;
    allCards().forEach(function (c) {
      var okText = !term || (c.getAttribute('data-search') || '').indexOf(term) >= 0;
      var okStatus = filter === 'all' || c.getAttribute('data-status') === filter;
      var ok = okText && okStatus;
      c.classList.toggle('hidden', !ok);
      if (ok) shown++;
    });
    Array.prototype.slice.call(document.querySelectorAll('#cols section')).forEach(function (sec) {
      var any = sec.querySelector('.card:not(.hidden)');
      sec.style.display = any ? '' : 'none';
    });
    if (hit) hit.textContent = (term || filter !== 'all') ? (shown + ' / ' + total) : '';
    if (nores) nores.style.display = shown ? 'none' : 'block';
    try { localStorage.setItem(QKEY, term); localStorage.setItem(FKEY, filter); } catch (e) {}
  }
  try {
    if (q) q.value = localStorage.getItem(QKEY) || '';
    var lf = localStorage.getItem(FKEY); if (lf) filter = lf;
  } catch (e) {}
  Array.prototype.slice.call(document.querySelectorAll('.fbtn')).forEach(function (b) {
    b.classList.toggle('on', b.getAttribute('data-f') === filter);
    b.addEventListener('click', function () {
      filter = b.getAttribute('data-f');
      Array.prototype.slice.call(document.querySelectorAll('.fbtn')).forEach(function (x) { x.classList.toggle('on', x === b); });
      applyFilter();
    });
  });
  if (q) {
    q.addEventListener('input', applyFilter);
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyFilter(); } });
  }
  var clr = document.getElementById('qclr');
  if (clr) clr.addEventListener('click', function () {
    if (q) q.value = '';
    filter = 'all';
    Array.prototype.slice.call(document.querySelectorAll('.fbtn')).forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-f') === 'all'); });
    applyFilter();
  });
  applyFilter();

  // ---------- 点任务号 = 复制 ----------
  document.addEventListener('click', function (e) {
    var t2 = e.target && e.target.closest ? e.target.closest('.tid') : null;
    if (!t2) return;
    var id = t2.getAttribute('data-id') || t2.textContent;
    var restore = function () {
      var old = t2.getAttribute('data-label') || t2.textContent;
      t2.textContent = (DICT[lang()] || DICT.en)['card.copied'] || 'copied';
      setTimeout(function () { t2.textContent = old; }, 1000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(id).then(restore, restore);
    else restore();
  });

  var btn = document.getElementById('langbtn');
  if (btn) btn.addEventListener('click', function () { apply(lang() === 'zh' ? 'en' : 'zh'); });
  apply(lang());
})();
</script>
</body></html>`;
}
