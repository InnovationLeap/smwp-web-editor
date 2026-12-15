/*
 * fill-interaction.js —— 矩形填充与油漆桶交互
 *
 * 矩形填充拖拽、油漆桶应用与填充状态取消。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureFillInteraction(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { FILL_MAX_CELLS, floodFillCells, normalizeFillRect } from './fill.js';
import { t } from './i18n.js';

let beginStroke, cancelPendingClick, endStroke, paintCell, requestRender, state, toast;

export function configureFillInteraction(deps) {
  ({
    beginStroke, cancelPendingClick, endStroke, paintCell, requestRender,
    state, toast,
  } = deps);
}

/* ---------- 方块填充交互 ---------- */

function fillTargetBlockId() {
  const tool = state.tool;
  if (!tool || tool.kind !== 'block') return null;
  const id = Number(tool.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function cancelFillDrag() {
  if (!state.fillDrag) return;
  state.fillDrag = null;
  requestRender();
}

function startFillRect(e, cx, cy) {
  const lv = state.level;
  if (!lv || state.fillMode !== 'rect' || fillTargetBlockId() == null) return;
  if (!lv.isBlockInside(cx, cy)) { toast(t('toast.blockOutOfBounds'), true); return; }
  cancelPendingClick();
  state.lastPointerDown = null;
  state.fillDrag = { pointerId: e.pointerId, startCx: cx, startCy: cy, curCx: cx, curCy: cy };
  state.hover = { cx, cy };
  state.hoverActive = true;
  requestRender();
}

function updateFillRectDrag(cx, cy) {
  const drag = state.fillDrag;
  const lv = state.level;
  if (!drag || !lv) return;
  const maxCx = Math.max(0, lv.blockCols - 1);
  const maxCy = Math.max(0, lv.blockRows - 1);
  const nx = Math.min(maxCx, Math.max(0, cx));
  const ny = Math.min(maxCy, Math.max(0, cy));
  if (nx !== drag.curCx || ny !== drag.curCy) {
    drag.curCx = nx;
    drag.curCy = ny;
    requestRender();
  }
}

function applyBlockFillCells(cells, label) {
  const lv = state.level;
  const id = fillTargetBlockId();
  if (!lv || id == null) return;
  beginStroke(label);
  let changed = false;
  for (const [cx, cy] of cells) {
    if (paintCell(cx, cy, id)) changed = true;
  }
  if (!changed) {
    state.stroke = null;
    requestRender();
    toast(t('toast.fillNoChange'));
    return;
  }
  endStroke();
}

function finishFillRectDrag(e) {
  const drag = state.fillDrag;
  if (!drag) return;
  if (e && e.pointerId != null && drag.pointerId != null && e.pointerId !== drag.pointerId) return;
  state.fillDrag = null;
  const lv = state.level;
  if (!lv || state.fillMode !== 'rect') return;
  const rect = normalizeFillRect(drag.startCx, drag.startCy, drag.curCx, drag.curCy, lv.blockCols, lv.blockRows);
  if (!rect) return;
  if (rect.width * rect.height > FILL_MAX_CELLS) {
    toast(t('toast.fillTooLarge', { max: FILL_MAX_CELLS }), true);
    requestRender();
    return;
  }
  const cells = [];
  for (let y = rect.y1; y <= rect.y2; y++) {
    for (let x = rect.x1; x <= rect.x2; x++) cells.push([x, y]);
  }
  applyBlockFillCells(cells, 'cmd.fillRect');
  requestRender();
}

function applyBucketFill(cx, cy) {
  const lv = state.level;
  const id = fillTargetBlockId();
  if (!lv || id == null || state.fillMode !== 'bucket') return;
  cancelPendingClick();
  state.lastPointerDown = null;
  if (!lv.isBlockInside(cx, cy)) { toast(t('toast.blockOutOfBounds'), true); return; }
  if (lv.cell(cx, cy) === id) { toast(t('toast.fillNoChange')); return; }
  const result = floodFillCells({
    cols: lv.blockCols,
    rows: lv.blockRows,
    startX: cx,
    startY: cy,
    getCell: (x, y) => lv.cell(x, y),
    maxCells: FILL_MAX_CELLS,
  });
  if (result.truncated) {
    toast(t('toast.fillTooLarge', { max: FILL_MAX_CELLS }), true);
    return;
  }
  if (result.cells.length) applyBlockFillCells(result.cells, 'cmd.fillBucket');
}


export {
  applyBlockFillCells, applyBucketFill, cancelFillDrag, fillTargetBlockId, finishFillRectDrag, startFillRect,
  updateFillRectDrag,
};
