/*
 * item-drag.js —— E 键拖动带参数物件
 *
 * E + 拖动带参数物件（20/23/26/32/33，多轨 20/39 同坐标整组）与拖动预览。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureItemDrag(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t } from './i18n.js';
import { buildItemPane, selectItem } from './item-pane.js';
import { readExtra, toEditor, writeExtra } from './items.js';
import { COORD_MAX, COORD_MIN, isValidCoordValue } from './level.js';
import { cancelRegionDrag } from './region-tools.js';

let CELL, afterMutation, cancelPendingClick, canvas, canvasColors, cellAt, ctx, drawObjectIcon, itemsInCell, pushCommand, requestRender, screenToWorld, state, toast;

export function configureItemDrag(deps) {
  ({
    CELL, afterMutation, cancelPendingClick, canvas, canvasColors,
    cellAt, ctx, drawObjectIcon, itemsInCell, pushCommand,
    requestRender, screenToWorld, state, toast,
  } = deps);
}

export function setItemDragCanvasContext(next) {
  ctx = next;
}

/* ---- EDIT-10 E 键拖动带参数物件（20/23/26/32/33，多轨 20/39 同坐标整组） ---- */
function isEDragItem(it) {
  if (!it) return false;
  if (it.cat === 0 && (it.code === 20 || it.code === 39)) return true;
  return it.cat === 2 && (it.code === 23 || it.code === 26 || it.code === 32 || it.code === 33);
}

function beginItemDrag(e, cx, cy) {
  const lv = state.level;
  if (!lv) return false;
  const list = itemsInCell(cx, cy).filter(isEDragItem);
  if (!list.length) return false;
  const top = list[list.length - 1];
  const same = lv.items.filter((it) => it !== top && it.cat === top.cat && it.code === top.code && it.x === top.x && it.y === top.y);
  const group = [...same, top];
  cancelPendingClick();
  cancelRegionDrag();
  selectItem(top);
  const startWorld = state.mouseWorld || screenToWorld(e.clientX, e.clientY);
  const startCell = cellAt(startWorld.x, startWorld.y);
  state.itemDrag = {
    pointerId: e.pointerId,
    startClient: { x: e.clientX, y: e.clientY },
    startWorld,
    startCell,
    dxCells: 0,
    dyCells: 0,
    moved: false,
    items: group.map((it) => ({ item: it, x: it.x, y: it.y, extra: it.extra || '' })),
  };
  canvas.classList.add('item-dragging');
  requestRender();
  return true;
}

function updateItemDrag(e) {
  const d = state.itemDrag;
  if (!d) return;
  const w = screenToWorld(e.clientX, e.clientY);
  state.mouseWorld = { x: w.x, y: w.y };
  const c = cellAt(w.x, w.y);
  d.dxCells = c.cx - d.startCell.cx;
  d.dyCells = c.cy - d.startCell.cy;
  d.moved = d.dxCells !== 0 || d.dyCells !== 0;
  state.hover = { cx: c.cx, cy: c.cy };
  state.hoverActive = true;
  requestRender();
}

function cancelItemDrag() {
  if (!state.itemDrag) return;
  state.itemDrag = null;
  canvas.classList.remove('item-dragging');
  requestRender();
}

function finishItemDrag(e) {
  const d = state.itemDrag;
  if (!d) return;
  state.itemDrag = null;
  canvas.classList.remove('item-dragging');
  const lv = state.level;
  if (!e || e.type !== 'pointerup' || !d.moved || !lv) { requestRender(); return; }
  const dx = d.dxCells * CELL;
  const dy = d.dyCells * CELL;
  const oldStates = d.items.map(({ item, x, y, extra }) => ({ item, x, y, extra }));
  const newStates = d.items.map(({ item, x, y, extra }) => {
    let nextExtra = extra;
    if (item.cat === 2 && item.code === 32) {
      const v = readExtra(2, 32, extra);
      if (v.type === 2) {
        v.areaEndX += dx;
        v.areaEndY += dy;
        nextExtra = writeExtra(2, 32, v, extra);
      }
    }
    return { item, x: x + dx, y: y + dy, extra: nextExtra };
  });
  const bad = newStates.some((s) => !isValidCoordValue(s.x) || !isValidCoordValue(s.y));
  if (bad) { toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true); requestRender(); return; }
  const apply = (states) => {
    for (const s of states) {
      s.item.x = s.x;
      s.item.y = s.y;
      s.item.extra = s.extra;
      s.item.dirty = true;
    }
    afterMutation();
    if (state.selected) buildItemPane();
  };
  pushCommand(t('cmd.dragMove'), () => apply(oldStates), () => apply(newStates));
  apply(newStates);
  toast(t('toast.dragged', { dx: d.dxCells, dy: d.dyCells }));
  requestRender();
}

function drawItemDragPreview(lv) {
  const d = state.itemDrag;
  if (!d || !d.moved) return;
  const dx = d.dxCells * CELL;
  const dy = d.dyCells * CELL;
  const scale = state.view.scale;
  const accent = canvasColors().accent;
  ctx.save();
  for (const it of d.items) {
    const [ex, ey] = toEditor(it.item.cat, it.item.code, it.x, it.y);
    const nx = ex + dx;
    const ny = ey + dy;
    ctx.fillStyle = 'rgba(91,212,122,.18)';
    ctx.fillRect(nx, ny, CELL, CELL);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2 / scale;
    ctx.setLineDash([5 / scale, 3 / scale]);
    ctx.strokeRect(nx + 1, ny + 1, CELL - 2, CELL - 2);
    ctx.setLineDash([]);
    const pseudo = { cat: it.item.cat, code: it.item.code, x: 0, y: 0, extra: it.item.extra || '' };
    drawObjectIcon(pseudo, nx, ny, 0.8);
  }
  ctx.restore();
}

/**
 * 花瓣探照灯预览的有效参数：旧数据或属性面板刚切到花瓣时可能留下 maxRadius=0 / radiusSpeed=0，
 * 实际 GM82 花瓣默认是 200/1；这种 0/0 组合按默认值演示，避免预览看起来没有半径变化。
 */

export {
  beginItemDrag, cancelItemDrag, drawItemDragPreview, finishItemDrag, isEDragItem, updateItemDrag,
};
