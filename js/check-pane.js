/*
 * check-pane.js —— 关卡体检面板
 *
 * 关卡校验刷新与检查结果渲染。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureCheckPane(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { getLang, t } from './i18n.js';
import { formatIssue, validateLevel } from './level.js';

let $, state;

export function configureCheckPane(deps) {
  ({
    $, state,
  } = deps);
}

/* ------------------------------------------------------------------ */
/* 检查面板                                                             */
/* ------------------------------------------------------------------ */

let checkTimer = 0;
function refreshCheck() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(renderCheck, 120);
}

function renderCheck() {
  const pane = $('#pane-check');
  if (!state.level) { pane.innerHTML = `<p class="readout">${t('check.noLevel')}</p>`; return; }
  const result = validateLevel(state.level);
  const warnings = state.level.warnings || [];
  pane.innerHTML = '';
  const summary = document.createElement('div');
  summary.className = 'section';
  const bad = result.errors.length;
  const warn = result.warns.length + warnings.length;
  summary.innerHTML = `<h3>${t('check.result')}</h3>
    <div class="readout">
      <span class="badge ${bad ? 'err' : 'ok'}">${t('check.errors', { n: bad })}</span>
      <span class="badge ${warn ? 'warn' : 'ok'}">${t('check.warnings', { n: warn })}</span>
    </div>`;
  pane.appendChild(summary);
  const list = document.createElement('ul');
  list.className = 'notes';
    for (const msg of result.errors) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'error'));
    for (const msg of result.warns) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'warn'));
    for (const msg of warnings) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'warn'));
    for (const msg of result.info) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'info'));
  pane.appendChild(list);
}

function note(text, cls) {
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = text;
  return li;
}


export {
  checkTimer, note, refreshCheck, renderCheck,
};
