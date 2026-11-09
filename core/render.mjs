// core/render.mjs — 把 board.json 渲染成两种视图（Markdown 给人 / HTML 给扫一眼）。
//
// 渲染失败**不影响** board.json 落盘：Markdown/HTML 是派生视图，真相源永远只有一份。
// 反过来不成立——如果渲染器坏了还继续"看起来正常"，那才是灾难。

import fs from 'node:fs';
import path from 'node:path';
import { P } from './paths.mjs';
import { readBoard, writeBoard, auditBoard } from './board.mjs';
import { readJson } from './store.mjs';
import { renderMarkdown } from './render-md.mjs';
import { renderHtml } from './render-html.mjs';

const writeText = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
  return file;
};

export function renderAll({ board = readBoard(), verdict = readJson(P.verdict, null), write = true } = {}) {
  const issues = auditBoard(board);
  const meta = { at: board.updatedAt, verdict, issues };
  const md = renderMarkdown(board, meta);
  const html = renderHtml(board, meta);
  if (write) {
    writeText(P.boardMd, md);
    writeText(P.boardHtml, html);
  }
  return { fileMd: P.boardMd, fileHtml: P.boardHtml, md, html, issues };
}

/** 改板后的一站式动作：写盘 → 渲染两视图 → 返回产物路径 */
export function saveBoard(board) {
  writeBoard(board);
  const r = renderAll({ board });
  return { board, files: { md: r.fileMd, html: r.fileHtml }, issues: r.issues };
}
