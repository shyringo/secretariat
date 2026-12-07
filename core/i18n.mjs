// core/i18n.mjs — 界面骨架的双语词典（默认英文）。
//
// 边界：只翻"界面骨架"（标题、列名、标记、按钮、空态、说明句、页脚）。
// **任务内容（card 的 title / note / result / askYou）一律不翻** —— 那是用户的数据，不是我们的文案。
//
// 设计要点：
//   · 零依赖：两套并列的普通对象，`t(lang, key, vars)` 做 `{n}` 替换。
//   · 可切换：渲染时每个文案节点带 `data-i18n`，浏览器里用一份 JSON 字典原地换 textContent，
//     不需要刷新（省一次往返，也避免打不开本地文件时的 FOUC）。
//   · 默认英文：`renderHtml(board)` 不传 lang 就是 en；`?lang=zh` 或点右上角即切。

export const LANGS = ['en', 'zh'];
export const DEFAULT_LANG = 'en';

export const STRINGS = {
  en: {
    'doc.title': 'BOARD',
    'header.sub': 'Single source of truth · generated {at} · editing this file does nothing',
    'lang.button': '中文',
    'lang.button.title': 'Switch interface language (content stays as written)',

    'col.decide': 'Decision needed',
    'col.todo': 'To do',
    'col.doing': 'In progress',
    'col.done': 'Done',
    'stat.total': 'Total cards',
    'stat.cards': '{n} cards',

    'card.askYou': 'Decision needed: ',
    'card.result': 'Outcome: ',
    'card.untitled': '(untitled)',

    'flag.blocked': 'blocked',
    'flag.watch': 'watching',
    'flag.waiting': 'awaiting reply',
    'flag.running': 'running',
    'flag.delivered': 'awaiting acceptance',

    'search.placeholder': 'Search id / title / note (Enter to search)',
    'search.clear': 'clear',
    'filter.all': 'All',
    'filter.pick': 'Show:',
    'search.hit': '{n} of {total} cards',
    'search.none': 'No card matches.',
    'card.copy': 'Copy id',
    'card.copied': 'copied',

    'empty': 'Nothing here.',
    'clock.notRun': 'Clock: not run yet (node scripts/tick.mjs)',
    'clock.quiet': 'Clock: quiet (nothing to report) · {at}',
    'clock.busy': 'Clock: {hot} hot / {warm} warm · {at}',

    'footer.statuses': 'Four states: decide / todo / doing / done. Flags are attributes: blocked watch waiting running delivered.',
    'footer.acceptance': 'done is written only by the decision hub (acceptance). Executors can only write delivered — delivery is not acceptance.',
  },
  zh: {
    'doc.title': '任务板',
    'header.sub': '唯一真相源 · 生成于 {at} · 手改本页无效',
    'lang.button': 'EN',
    'lang.button.title': '切换界面语言（任务内容保持原文，不翻译）',

    'col.decide': '待你决定',
    'col.todo': '待办',
    'col.doing': '在做',
    'col.done': '已完成',
    'stat.total': '总卡数',
    'stat.cards': '{n} 张',

    'card.askYou': '要定的事：',
    'card.result': '结论：',
    'card.untitled': '（无标题）',

    'flag.blocked': '卡住',
    'flag.watch': '在看',
    'flag.waiting': '等回信',
    'flag.running': '在跑',
    'flag.delivered': '待验收',

    'search.placeholder': '搜 ID / 标题 / 备注（回车即搜）',
    'search.clear': '清除',
    'filter.all': '全部',
    'filter.pick': '筛选：',
    'search.hit': '{n} / {total} 张',
    'search.none': '没有匹配的卡。',
    'card.copy': '复制任务号',
    'card.copied': '已复制',

    'empty': '—',
    'clock.notRun': '钟：尚未运行（node scripts/tick.mjs）',
    'clock.quiet': '钟：安静（无异常） · {at}',
    'clock.busy': '钟：{hot} hot / {warm} warm · {at}',

    'footer.statuses': '状态四个：decide / todo / doing / done。标记是属性：blocked watch waiting running delivered。',
    'footer.acceptance': 'done 只由决策中枢写（验收）。交付方只能写 delivered ——「交付 ≠ 验收」。',
  },
};

export const normalizeLang = (v) => {
  const s = String(v || '').toLowerCase();
  return LANGS.includes(s) ? s : DEFAULT_LANG;
};

// t('en', 'clock.busy', { hot: 2, warm: 1 })
export function t(lang, key, vars = {}) {
  const dict = STRINGS[normalizeLang(lang)] || STRINGS[DEFAULT_LANG];
  const raw = dict[key] != null ? dict[key] : (STRINGS[DEFAULT_LANG][key] != null ? STRINGS[DEFAULT_LANG][key] : key);
  return String(raw).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

// 浏览器端字典（内联进 HTML；切换时原地替换，不需要刷新）
export const CLIENT_DICT = { en: STRINGS.en, zh: STRINGS.zh };
