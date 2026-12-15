/*
 * region-tools.js —— 区域拖框向导与流体放置设置
 *
 * 游鱼/飞鱼、镜头控制、流体区域的拖框创建与预览，以及流体放置参数弹窗。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureRegionTools(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t } from './i18n.js';
import { selectItem } from './item-pane.js';
import { writeExtra } from './items.js';

let CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT, cancelPendingClick, ctx, drawCameraRegion, drawPanoSprite, itemsInCell, openModal, placeObject, renderPalette, renderVariantBar, requestRender, state, toast;

export function configureRegionTools(deps) {
  ({
    CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT, cancelPendingClick,
    ctx, drawCameraRegion, drawPanoSprite, itemsInCell, openModal,
    placeObject, renderPalette, renderVariantBar, requestRender, state,
    toast,
  } = deps);
}

export function setRegionToolsCanvasContext(next) {
  ctx = next;
}

/* ------------------------------------------------------------------ */
/* 区域拖框向导 / 流体放置设置                                            */
/* ------------------------------------------------------------------ */

function openFluidPlaceDialog() {
  const cur = state.fluidPlace;
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('fluidSetup.hint');
  body.appendChild(hint);
  const makeRow = (labelKey, control) => {
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    label.textContent = t(labelKey);
    row.appendChild(label);
    row.appendChild(control);
    body.appendChild(row);
    return row;
  };
  const typeSelect = document.createElement('select');
  for (const d of [0, 1, 2]) {
    const opt = document.createElement('option');
    opt.value = String(d);
    opt.textContent = t('xf.fluidType' + d);
    typeSelect.appendChild(opt);
  }
  typeSelect.value = String(cur.type);
  makeRow('fluidSetup.type', typeSelect);
  const targetInput = document.createElement('input');
  targetInput.type = 'number';
  targetInput.min = '-64';
  targetInput.max = '61999';
  targetInput.step = '1';
  targetInput.value = String(cur.target);
  makeRow('xf.target', targetInput);
  const velocityInput = document.createElement('input');
  velocityInput.type = 'number';
  velocityInput.min = '0';
  velocityInput.max = '9';
  velocityInput.step = '1';
  velocityInput.value = String(cur.velocity);
  makeRow('xf.velocity', velocityInput);
  const hint2 = document.createElement('div');
  hint2.className = 'readout';
  hint2.textContent = t('fluidSetup.typeHint');
  body.appendChild(hint2);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.hidden = true;
  body.appendChild(warning);
  const showWarn = (msg) => { warning.textContent = msg; warning.hidden = !msg; };
  const actions = [
    { label: t('ui.cancel') },
    {
      label: t('fluidSetup.apply'),
      kind: 'primary',
      onClick: () => {
        const type = Number(typeSelect.value);
        const target = Number(targetInput.value);
        const velocity = Number(velocityInput.value);
        if (![0, 1, 2].includes(type)) { showWarn(t('toast.fluidTypeRange')); return false; }
        if (!Number.isInteger(target) || target < -64 || target > 61999) { showWarn(t('toast.fluidTargetRange')); return false; }
        if (!Number.isInteger(velocity) || velocity < 0 || velocity > 9) { showWarn(t('toast.fluidVelocityRange')); return false; }
        state.fluidPlace = { type, target, velocity };
        renderPalette();
        renderVariantBar();
        requestRender();
        toast(t('fluidSetup.saved', { type: t('xf.fluidType' + type) }));
        return true;
      },
    },
  ];
  openModal({ title: t('fluidSetup.title'), body, actions });
}

function placeFluidPoint(cx, cy) {
  const fp = state.fluidPlace;
  const extra = writeExtra(2, 32, { target: fp.target, velocity: fp.velocity, type: fp.type, areaEndX: 0, areaEndY: 0 }, '');
  const item = placeObject(2, 32, cx, cy, { extra });
  return item;
}

/** 当前物件工具是否对应区域拖框（游鱼/飞鱼、镜头控制、流体区域）。 */
function regionKindForTool(cat, code) {
  if (cat === 0 && (code === 40 || code === 41)) return 'fish';
  if (cat === 2 && code === 34) return 'camera';
  if (cat === 2 && code === 32 && state.fluidPlace.type === 2) return 'fluid';
  return null;
}

function startRegionDrag(kind, code, cx, cy) {
  const lv = state.level;
  if (!lv) return;
  cancelPendingClick();
  const maxCx = Math.max(0, lv.cellsX - 1);
  const maxCy = Math.max(0, lv.cellsY - 1);
  const sx = Math.min(maxCx, Math.max(0, cx));
  const sy = Math.min(maxCy, Math.max(0, cy));
  state.regionDrag = { kind, code, startCx: sx, startCy: sy, curCx: sx, curCy: sy };
  requestRender();
}

function cancelRegionDrag() {
  if (!state.regionDrag) return;
  state.regionDrag = null;
  requestRender();
}

function finishRegionDrag() {
  const d = state.regionDrag;
  if (!d) return false;
  state.regionDrag = null;
  const lv = state.level;
  if (!lv) { requestRender(); return true; }
  const maxCx = Math.max(0, lv.cellsX - 1);
  const maxCy = Math.max(0, lv.cellsY - 1);
  const cx = Math.min(maxCx, Math.max(0, d.curCx));
  const cy = Math.min(maxCy, Math.max(0, d.curCy));
  const moved = cx !== d.startCx || cy !== d.startCy;
  const startX = d.startCx * CELL;
  const startY = d.startCy * CELL;
  if (d.kind === 'camera') {
    const startItems = itemsInCell(d.startCx, d.startCy);
    if (!moved && startItems.length) { selectItem(startItems[startItems.length - 1]); requestRender(); return true; }
    const endX = (cx + 1) * CELL;
    const endY = (cy + 1) * CELL;
    if (cx < d.startCx || cy < d.startCy || endX - startX < 640 || endY - startY < 480) {
      toast(t('toast.cameraTooSmall'), true);
      requestRender();
      return true;
    }
    const extra = writeExtra(2, 34, { camEndX: endX, camEndY: endY }, '');
    placeObject(2, 34, d.startCx, d.startCy, { extra });
    requestRender();
    return true;
  }
  if (d.kind === 'fish') {
    const code = d.code;
    const startItems = itemsInCell(d.startCx, d.startCy);
    if (!moved && startItems.some((it) => it.cat === 0)) {
      const found = [...startItems].reverse().find((it) => it.cat === 0);
      if (found) { selectItem(found); requestRender(); return true; }
    }
    const tailX = cx * CELL;
    const tailY = Math.max(startY, cy * CELL);
    const styleKey = code === 40 ? 'swimType' : 'flyType';
    const values = { tailX, tailY };
    values[styleKey] = 0;
    const extra = writeExtra(0, code, values, '');
    placeObject(0, code, d.startCx, d.startCy, { extra });
    requestRender();
    return true;
  }
  if (d.kind === 'fluid') {
    const endCx = Math.max(d.startCx, cx);
    const endCy = Math.max(d.startCy, cy);
    const endX = (endCx + 1) * CELL;
    const endY = (endCy + 1) * CELL;
    const fp = state.fluidPlace;
    const extra = writeExtra(2, 32, { target: fp.target, velocity: fp.velocity, type: 2, areaEndX: endX, areaEndY: endY }, '');
    placeObject(2, 32, d.startCx, d.startCy, { extra });
    requestRender();
    return true;
  }
  requestRender();
  return true;
}

function drawRegionDragPreview(lv) {
  const d = state.regionDrag;
  if (!d) return;
  const sx = d.startCx * CELL;
  const sy = d.startCy * CELL;
  const maxCx = Math.max(0, lv.cellsX - 1);
  const maxCy = Math.max(0, lv.cellsY - 1);
  const cx = Math.min(maxCx, Math.max(0, d.curCx));
  const cy = Math.min(maxCy, Math.max(0, d.curCy));
  if (d.kind === 'camera') {
    const endX = (cx + 1) * CELL;
    const endY = (cy + 1) * CELL;
    ctx.save();
    ctx.globalAlpha = 0.8;
    if (endX > sx && endY > sy) drawCameraRegion(sx, sy, Math.max(sx + CELL, endX), Math.max(sy + CELL, endY));
    ctx.restore();
    ctx.save();
    ctx.font = `bold 12px ${UI_FONT}`;
    ctx.fillStyle = PROP_TEXT_FILL;
    ctx.strokeStyle = PROP_TEXT_OUTLINE;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = 4 / state.view.scale;
    ctx.textAlign = 'left';
    const label = Math.max(0, endX - sx) + '×' + Math.max(0, endY - sy);
    ctx.strokeText(label, sx, sy - 6);
    ctx.fillText(label, sx, sy - 6);
    ctx.restore();
    return;
  }
  if (d.kind === 'fish') {
    const tailX = cx * CELL;
    const tailY = Math.max(sy, cy * CELL);
    const beginBank = d.code === 40 ? 's_swimfishbegin' : 's_flyfishbegin';
    const endBank = d.code === 40 ? 's_swimfishend' : 's_flyfishend';
    drawPanoSprite(beginBank, 0, sx, sy, { alpha: 0.85 });
    drawPanoSprite(endBank, 0, tailX, tailY, { alpha: 0.85 });
    ctx.save();
    ctx.lineWidth = 1.5 / state.view.scale;
    ctx.strokeStyle = 'rgb(173,16,0)';
    const rx1 = Math.min(sx, tailX);
    const rx2 = Math.max(sx, tailX) + CELL;
    ctx.strokeRect(rx1 + 0.5, sy + 0.5, rx2 - rx1 - 1, tailY + CELL - sy - 1);
    ctx.restore();
    return;
  }
  if (d.kind === 'fluid') {
    const endCx = Math.max(d.startCx, cx);
    const endCy = Math.max(d.startCy, cy);
    const endX = (endCx + 1) * CELL;
    const endY = (endCy + 1) * CELL;
    drawPanoSprite('s_waterbegin', 0, sx, sy, { alpha: 0.85 });
    drawPanoSprite('s_waterend', 0, endX - CELL, endY - CELL, { alpha: 0.85 });
    ctx.save();
    ctx.lineWidth = 1.5 / state.view.scale;
    ctx.strokeStyle = 'rgb(64,64,255)';
    ctx.strokeRect(sx + 0.5, sy + 0.5, endX - sx - 1, endY - sy - 1);
    ctx.restore();
  }
}

export {
  cancelRegionDrag, drawRegionDragPreview, finishRegionDrag, openFluidPlaceDialog, placeFluidPoint, regionKindForTool,
  startRegionDrag,
};
