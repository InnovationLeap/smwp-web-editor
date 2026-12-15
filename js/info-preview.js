/*
 * info-preview.js —— 信息砖/场景参数预览与信息砖输入
 *
 * 同格物件查询、信息砖/场景参数悬停预览、信息砖文字输入弹窗与最近文本记忆。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureInfoPreview(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { getLang, t } from './i18n.js';
import { readExtra, toEditor, writeExtra } from './items.js';
import { pipeEditorPos } from './level.js';
import { bgDisplayName } from './media-pickers.js';
import { WEATHER } from './settings-panels.js';

let $, CELL, INFO_BRICK_TEXT_KEY, MANIFEST, canvas, infoPreviewTimer, openModal, placeObject, state;

export function configureInfoPreview(deps) {
  ({
    $, CELL, INFO_BRICK_TEXT_KEY, MANIFEST, canvas,
    infoPreviewTimer, openModal, placeObject, state,
  } = deps);
}

function itemsInCell(cx, cy) {
  const lv = state.level;
  const out = [];
  for (const it of lv.items) {
    let ex, ey;
    if (it.cat === 4) { const p = pipeEditorPos(it); ex = p.x; ey = p.y; }
    else [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    if (Math.floor(ex / CELL) === cx && Math.floor(ey / CELL) === cy) out.push(it);
  }
  return out;
}

/* ---- 信息砖文本 / 场景控制参数预览：桌面鼠标悬停 / 选中对应工具时单击 ---- */
function infoBrickItemsInCell(cx, cy) {
  return itemsInCell(cx, cy).filter((it) => it.cat === 2 && it.code === 26);
}

function infoPreviewText(item) {
  return readExtra(2, 26, (item && item.extra) || '').text || '';
}

function sceneControlItemsInCell(cx, cy) {
  return itemsInCell(cx, cy).filter((it) => it.cat === 2 && it.code === 33);
}

/** 按 BGM 编号查曲名（用于场景控制参数预览） */
function bgmTitleForPreview(id) {
  const n = Number(id) || 0;
  const noMusic = Number(MANIFEST.bgmNoMusic) || 600;
  if (n === noMusic) return t(state.showCode ? 'bgm.noMusic' : 'bgm.noMusicNoCode');
  for (const tab of (MANIFEST.bgmTabs || [])) {
    for (const e of ((MANIFEST.bgmPages || {})[String(tab.page)] || [])) {
      if (e.id === n) return e.title + (state.showCode ? ` (#${n})` : '');
    }
  }
  return state.showCode ? '#' + n : t('bgm.unknownTrack');
}

function sceneControlPreviewText(item) {
  const vals = readExtra(2, 33, (item && item.extra) || '');
  const sep = getLang() === 'zh' ? '：' : ': ';
  const yn = (v) => (v ? t('xf.optYes') : t('xf.optNo'));
  const weather = WEATHER.map((key) => `${t('weather.short.' + key)} ${vals[key] ?? 0}`).join(' · ');
  const linked = vals.linked === 1 ? t('scene.linkedCamera') : vals.linked === 2 ? t('scene.linkedBowser') : t('scene.linkedNone');
  return [
    `${t('scene.bgmChange')}${sep}${yn(vals.bgmChange)} · ${bgmTitleForPreview(vals.bgmId)}`,
    `${t('scene.bgpChange')}${sep}${yn(vals.bgpChange)} · ${bgDisplayName(vals.bgpId)}${state.showCode ? ` (#${vals.bgpId})` : ''}`,
    `${t('scene.weatherChange')}${sep}${yn(vals.weatherChange)} · ${weather}`,
    `${t('scene.waterHeightLabel')}${sep}${vals.waterHeight > -64 ? vals.waterHeight : t('scene.noChange')}`,
    `${t('scene.linkedLabel')}${sep}${linked}`,
  ].join('\n');
}

function previewContent(item) {
  if (item && item.cat === 2 && item.code === 33) {
    return { title: t('scene.title'), text: sceneControlPreviewText(item), empty: false };
  }
  const text = infoPreviewText(item);
  return { title: t('info.previewTitle'), text, empty: text.length === 0 };
}

/** 同一格可能同时叠放信息砖(26)与场景控制(33)：当前工具对应的类型优先 */
function previewTargetInCell(cx, cy) {
  const infos = infoBrickItemsInCell(cx, cy);
  const scenes = sceneControlItemsInCell(cx, cy);
  const tool = state.tool;
  const sceneTool = tool && tool.kind === 'object' && tool.cat === 2 && tool.code === 33;
  if (sceneTool && scenes.length) return scenes[scenes.length - 1];
  if (infos.length) return infos[infos.length - 1];
  if (scenes.length) return scenes[scenes.length - 1];
  return null;
}

function hideInfoPreview() {
  if (infoPreviewTimer) { clearInterval(infoPreviewTimer); infoPreviewTimer = 0; }
  state.infoPreview = null;
  const el = $('#info-preview');
  if (el) { el.classList.add('hidden'); el.classList.remove('pinned'); }
}

function positionInfoPreview() {
  const pv = state.infoPreview;
  if (!pv) return;
  const el = $('#info-preview');
  const lv = state.level;
  if (!el || !lv || !lv.items.includes(pv.item)) { hideInfoPreview(); return; }
  const rect = canvas.getBoundingClientRect();
  const s = state.view.scale;
  const cellLeft = rect.left + (pv.cx * CELL - state.view.x) * s;
  const cellTop = rect.top + (pv.cy * CELL - state.view.y) * s;
  const cellSize = CELL * s;
  // 锚点格已滚出画布：收起预览
  if (cellLeft + cellSize < rect.left || cellLeft > rect.right || cellTop + cellSize < rect.top || cellTop > rect.bottom) {
    hideInfoPreview();
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 8;
  const gap = 10;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = cellLeft + cellSize + gap;
  if (left + w > vw - pad) left = cellLeft - w - gap;
  if (left < pad) left = Math.min(Math.max(pad, cellLeft), Math.max(pad, vw - pad - w));
  let top = cellTop + cellSize / 2 - h / 2;
  top = Math.max(pad, Math.min(top, vh - pad - h));
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
}

function showInfoPreview(item, cx, cy, { pinned = false } = {}) {
  if (!state.level || !item || !state.level.items.includes(item)) return;
  const el = $('#info-preview');
  if (!el) return;
  // 已固定的预览不会被悬停预览替换；点击另一块信息砖时由调用方直接切换
  if (state.infoPreview && state.infoPreview.pinned && !pinned) return;
  const cur = state.infoPreview;
  if (cur && cur.item === item && cur.cx === cx && cur.cy === cy && cur.pinned === !!pinned) {
    positionInfoPreview();
    return;
  }
  state.infoPreview = { item, cx, cy, pinned: !!pinned };
  const content = previewContent(item);
  const titleEl = $('#info-preview-title');
  if (titleEl && titleEl.textContent !== content.title) titleEl.textContent = content.title;
  const text = content.text;
  const txt = $('#info-preview-text');
  const empty = !!content.empty;
  if (txt) {
    const shown = empty ? t('info.empty') : text;
    if (txt.textContent !== shown) txt.textContent = shown;
    txt.classList.toggle('empty', empty);
  }
  el.classList.remove('hidden');
  el.classList.toggle('pinned', !!pinned);
  positionInfoPreview();
  if (!infoPreviewTimer) {
    infoPreviewTimer = setInterval(() => {
      if (!state.infoPreview) { clearInterval(infoPreviewTimer); infoPreviewTimer = 0; return; }
      positionInfoPreview();
    }, 120);
  }
}

/** 桌面端鼠标悬停信息砖时显示文本预览；不抢已固定的预览。 */
function updateHoverInfoPreview(e, cx, cy) {
  if (e.pointerType !== 'mouse' || e.buttons || state.modalOpen || state.panMode
    || state.selection.active || state.regionDrag || state.itemDrag || state.panning) {
    if (state.infoPreview && !state.infoPreview.pinned) hideInfoPreview();
    return;
  }
  if (state.infoPreview && state.infoPreview.pinned) return;
  const item = previewTargetInCell(cx, cy);
  if (!item) {
    if (state.infoPreview) hideInfoPreview();
    return;
  }
  const cur = state.infoPreview;
  if (cur && cur.item === item && cur.cx === cx && cur.cy === cy) return;
  showInfoPreview(item, cx, cy, { pinned: false });
}

/* ---- 信息砖（标记 26）：放置时输入文字，默认沿用上一次输入 ---- */
function getLastInfoBrickText() {
  try { return localStorage.getItem(INFO_BRICK_TEXT_KEY) ?? ''; } catch { return ''; }
}

function rememberInfoBrickText(text) {
  try { localStorage.setItem(INFO_BRICK_TEXT_KEY, String(text ?? '')); } catch { /* ignore */ }
}

/** 放置信息砖前弹出文本输入框；确定后以该文本放置，取消不放置。 */
function openInfoBrickDialog(cx, cy, opts = {}) {
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('info.hint');
  body.appendChild(hint);
  const row = document.createElement('div');
  row.className = 'field wide';
  const label = document.createElement('label');
  label.textContent = t('xf.text');
  label.htmlFor = 'info-brick-text-input';
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'info-brick-text-input';
  input.autocomplete = 'off';
  input.value = getLastInfoBrickText();
  input.setAttribute('aria-label', t('xf.text'));
  row.appendChild(label);
  row.appendChild(input);
  body.appendChild(row);
  openModal({
    title: t('info.title'),
    body,
    actions: [
      { label: t('ui.cancel') },
      {
        label: t('ui.ok'),
        kind: 'primary',
        id: 'info-brick-ok',
        onClick: () => {
          const text = input.value;
          rememberInfoBrickText(text);
          placeObject(2, 26, cx, cy, {
            extra: writeExtra(2, 26, { text }, ''),
            mouseX: opts.mouseX,
            skipInfoPrompt: true,
          });
          return true;
        },
      },
    ],
  });
  requestAnimationFrame(() => {
    try { input.focus(); input.select(); } catch { /* ignore */ }
  });
}


export {
  bgmTitleForPreview, getLastInfoBrickText, hideInfoPreview, infoBrickItemsInCell, infoPreviewText, itemsInCell,
  openInfoBrickDialog, positionInfoPreview, previewContent, previewTargetInCell, rememberInfoBrickText, sceneControlItemsInCell,
  sceneControlPreviewText, showInfoPreview, updateHoverInfoPreview,
};
