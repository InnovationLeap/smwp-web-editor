/*
 * accurate-move.js —— 精确移动与延迟落笔
 *
 * 精确移动（方向键 1px / RFDG 16px）、物件状态快照、延迟落笔与待处理点击。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureAccurateMove(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t } from './i18n.js';
import { buildItemPane } from './item-pane.js';
import { readExtra, toEditor, writeExtra } from './items.js';
import { COORD_MAX, COORD_MIN, pipeEditorPos } from './level.js';

let $, CELL, afterMutation, beginStroke, endStroke, itemDisplayName, paintCell, placeObject, pushCommand, regionHandleRect, requestRender, showInfoPreview, stage, state, toast, updateStatus;

export function configureAccurateMove(deps) {
  ({
    $, CELL, afterMutation, beginStroke, endStroke,
    itemDisplayName, paintCell, placeObject, pushCommand, regionHandleRect,
    requestRender, showInfoPreview, stage, state, toast,
    updateStatus,
  } = deps);
}

const CLICK_DEFER_MS = 320;

/* ---------- EDIT-07/08 精确移动（按住 Z 锁定 + 方向键 1px / RFDG 16px） ---------- */

const ARROW_DIRS = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};
const BIG_DIRS = {
  r: [0, -16], f: [0, 16], d: [-16, 0], g: [16, 0],
};
const NUDGE_REPEAT_DELAY_MS = (10 * 1000) / 60;

function activeToolCategory() {
  if (!state.tool) return null;
  if (state.tool.kind === 'object') return state.tool.cat;
  if (state.tool.kind === 'pipe') return 4;
  return null;
}

function pointInCellRect(p, x, y) {
  return p.x >= x && p.x < x + CELL && p.y >= y && p.y < y + CELL;
}

function findAccurateTarget() {
  const cat = activeToolCategory();
  if (cat == null || !state.level) return null;
  let p = state.mouseWorld;
  if (!p && state.hover.cx >= 0) p = { x: state.hover.cx * CELL + CELL / 2, y: state.hover.cy * CELL + CELL / 2 };
  if (!p) return null;
  const cx = Math.floor(p.x / CELL);
  const cy = Math.floor(p.y / CELL);
  const candidates = state.level.items.filter((it) => it.cat === cat);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const it = candidates[i];
    let ex, ey;
    if (it.cat === 4) { const p = pipeEditorPos(it); ex = p.x; ey = p.y; }
    else [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    if (Math.floor(ex / CELL) === cx && Math.floor(ey / CELL) === cy) return { item: it, part: 'item' };
  }
  if (cat === 4) {
    for (let i = candidates.length - 1; i >= 0; i--) {
      const it = candidates[i];
      if (pointInCellRect(p, it.exitX, it.exitY)) return { item: it, part: 'pipeExit' };
    }
    return null;
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    const it = candidates[i];
    const h = regionHandleRect(it);
    if (h && it.cat !== 4 && pointInCellRect(p, h.x, h.y)) return { item: it, part: 'range' };
  }
  return null;
}

function snapshotItemState(it) {
  return {
    x: it.x, y: it.y, extra: it.extra,
    exitX: it.exitX, exitY: it.exitY,
    dirIn: it.dirIn, dirOut: it.dirOut,
  };
}

function restoreItemState(it, s) {
  it.x = s.x;
  it.y = s.y;
  it.extra = s.extra;
  if (s.exitX !== undefined) it.exitX = s.exitX;
  if (s.exitY !== undefined) it.exitY = s.exitY;
  if (s.dirIn !== undefined) it.dirIn = s.dirIn;
  if (s.dirOut !== undefined) it.dirOut = s.dirOut;
  it.dirty = true;
}

function clampCoordValue(v) {
  return Math.max(COORD_MIN, Math.min(COORD_MAX, Math.trunc(v)));
}

function nudgeItem(acc, dx, dy) {
  const it = acc.item;
  const old = snapshotItemState(it);
  if (it.cat === 4) {
    if (acc.part === 'pipeExit') {
      it.exitX = clampCoordValue((Number(it.exitX) || 0) + dx);
      it.exitY = clampCoordValue((Number(it.exitY) || 0) + dy);
    } else {
      it.x = clampCoordValue(it.x + dx);
      it.y = clampCoordValue(it.y + dy);
    }
  } else if (acc.part === 'range') {
    if (it.cat === 0 && (it.code === 40 || it.code === 41)) {
      const v = readExtra(0, it.code, it.extra);
      v.tailX = clampCoordValue(v.tailX + dx);
      v.tailY = clampCoordValue(Math.max(it.y, Math.max(it.y, v.tailY) + dy));
      it.extra = writeExtra(0, it.code, v, it.extra);
    } else if (it.cat === 2 && it.code === 34) {
      const v = readExtra(2, 34, it.extra);
      const effX = Math.max(it.x + 640, v.camEndX);
      const effY = Math.max(it.y + 480, v.camEndY);
      v.camEndX = clampCoordValue(Math.max(it.x + 640, effX + dx));
      v.camEndY = clampCoordValue(Math.max(it.y + 480, effY + dy));
      it.extra = writeExtra(2, 34, v, it.extra);
    } else if (it.cat === 2 && it.code === 32) {
      const v = readExtra(2, 32, it.extra);
      const effX = Math.max(it.x + 32, v.areaEndX);
      const effY = Math.max(it.y + 32, v.areaEndY);
      v.areaEndX = clampCoordValue(Math.max(it.x + 32, effX + dx));
      v.areaEndY = clampCoordValue(Math.max(it.y + 32, effY + dy));
      it.extra = writeExtra(2, 32, v, it.extra);
    }
  } else {
    const nx = clampCoordValue(it.x + dx);
    const ny = clampCoordValue(it.y + dy);
    const adx = nx - it.x;
    const ady = ny - it.y;
    if (adx === 0 && ady === 0) return false;
    it.x = nx;
    it.y = ny;
    if (it.cat === 0 && (it.code === 40 || it.code === 41)) {
      const v = readExtra(0, it.code, it.extra);
      v.tailX = clampCoordValue(v.tailX + adx);
      v.tailY = clampCoordValue(v.tailY + ady);
      it.extra = writeExtra(0, it.code, v, it.extra);
    } else if (it.cat === 2 && it.code === 34) {
      const v = readExtra(2, 34, it.extra);
      v.camEndX = clampCoordValue(v.camEndX + adx);
      v.camEndY = clampCoordValue(v.camEndY + ady);
      it.extra = writeExtra(2, 34, v, it.extra);
    } else if (it.cat === 2 && it.code === 32) {
      const v = readExtra(2, 32, it.extra);
      if (v.type === 2) {
        v.areaEndX = clampCoordValue(v.areaEndX + adx);
        v.areaEndY = clampCoordValue(v.areaEndY + ady);
        it.extra = writeExtra(2, 32, v, it.extra);
      }
    }
  }
  const changed = ['x', 'y', 'exitX', 'exitY', 'extra'].some((k) => old[k] !== it[k]);
  if (changed) it.dirty = true;
  return changed;
}

function ensureNudgeReadout() {
  let el = $('#nudge-readout');
  if (!el) {
    el = document.createElement('div');
    el.id = 'nudge-readout';
    el.className = 'nudge-readout hidden';
    stage.appendChild(el);
  }
  return el;
}

function formatSignedDelta(n) {
  return n > 0 ? '+' + n : String(n);
}

function accurateDisplayCoords(acc) {
  const it = acc.item;
  if (acc.part === 'pipeExit') return { x: Number(it.exitX) || 0, y: Number(it.exitY) || 0 };
  if (acc.part === 'range') {
    const h = regionHandleRect(it);
    if (h) return { x: h.x, y: h.y };
  }
  const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
  return { x: ex, y: ey };
}

function updateAccurateReadout() {
  const el = ensureNudgeReadout();
  const acc = state.accurate;
  if (!acc) { el.classList.add('hidden'); el.textContent = ''; return; }
  const c = accurateDisplayCoords(acc);
  let dx = ((Math.round(c.x) % 32) + 32) % 32;
  if (dx > 16) dx -= 32;
  let dy = ((Math.round(c.y) % 32) + 32) % 32;
  if (dy > 16) dy -= 32;
  let label = acc.item.cat === 4 ? t('cat.4') : itemDisplayName(acc.item.cat, acc.item.code);
  if (acc.part === 'range') label += ' · ' + t('nudge.rangeEnd');
  else if (acc.part === 'pipeExit') label += ' · ' + t('nudge.pipeExit');
  el.textContent = t('nudge.readout', {
    label, x: c.x, y: c.y, dx: formatSignedDelta(dx), dy: formatSignedDelta(dy),
  });
  el.classList.remove('hidden');
}

function beginAccurateMove() {
  if (state.accurate) return;
  if (state.pipeWizard) return;
  const target = findAccurateTarget();
  if (!target) return;
  state.accurate = {
    item: target.item, part: target.part,
    before: snapshotItemState(target.item),
    changed: false, held: new Map(), lastPaneSync: 0,
  };
  updateAccurateReadout();
  requestRender();
}

function applyAccurateStep(dx, dy) {
  const acc = state.accurate;
  if (!acc) return;
  if (!nudgeItem(acc, dx, dy)) return;
  acc.changed = true;
  updateAccurateReadout();
  requestRender();
  updateStatus();
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (state.selected === acc.item && now - acc.lastPaneSync > 120) {
    acc.lastPaneSync = now;
    buildItemPane();
  }
}

function endAccurateMove() {
  const acc = state.accurate;
  if (!acc) return;
  const after = snapshotItemState(acc.item);
  state.accurate = null;
  updateAccurateReadout();
  if (!acc.changed) { requestRender(); return; }
  const item = acc.item;
  const lv = state.level;
  pushCommand(t('cmd.nudge'),
    () => {
      if (!lv.items.includes(item)) return;
      restoreItemState(item, acc.before);
      afterMutation();
      if (state.selected === item) buildItemPane();
    },
    () => {
      if (!lv.items.includes(item)) return;
      restoreItemState(item, after);
      afterMutation();
      if (state.selected === item) buildItemPane();
    });
  afterMutation();
  if (state.selected === item) buildItemPane();
  requestRender();
}

function updateAccurateHold(now) {
  const acc = state.accurate;
  if (!acc) return;
  for (const [key, start] of acc.held) {
    if (now - start >= NUDGE_REPEAT_DELAY_MS) {
      const d = ARROW_DIRS[key];
      if (d) applyAccurateStep(d[0], d[1]);
    }
  }
}

function cancelPendingClick() {
  if (state.pendingClick) {
    clearTimeout(state.pendingClick.timer);
    state.pendingClick = null;
  }
}

function commitPendingClick(pending) {
  if (!pending) return;
  if (pending.kind === 'block') {
    if (!state.level || !state.level.isBlockInside(pending.cx, pending.cy)) {
      toast(t('toast.blockOutOfBounds'), true);
      return;
    }
    beginStroke();
    paintCell(pending.cx, pending.cy, pending.id);
    if (!state.pointerDown) endStroke();
  } else if (pending.kind === 'infoPreview' || pending.kind === 'scenePreview') {
    const item = pending.item;
    if (item && state.level && state.level.items.includes(item)) {
      const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
      showInfoPreview(item, Math.floor(ex / CELL), Math.floor(ey / CELL), { pinned: true });
    }
  } else if (pending.kind === 'object') {
    placeObject(pending.cat, pending.code, pending.cx, pending.cy, { extra: pending.extra || '', mouseX: pending.mouseX });
  }
}

function flushPendingClick() {
  const pending = state.pendingClick;
  if (!pending) return;
  clearTimeout(pending.timer);
  state.pendingClick = null;
  commitPendingClick(pending);
}

function scheduleClickEdit(action, cx, cy) {
  cancelPendingClick();
  const pending = { ...action, cx, cy, timer: 0 };
  pending.timer = setTimeout(() => {
    if (state.pendingClick !== pending) return;
    state.pendingClick = null;
    commitPendingClick(pending);
  }, CLICK_DEFER_MS);
  state.pendingClick = pending;
}


export {
  ARROW_DIRS, BIG_DIRS, CLICK_DEFER_MS, NUDGE_REPEAT_DELAY_MS, accurateDisplayCoords, activeToolCategory,
  applyAccurateStep, beginAccurateMove, cancelPendingClick, clampCoordValue, commitPendingClick, endAccurateMove,
  ensureNudgeReadout, findAccurateTarget, flushPendingClick, formatSignedDelta, nudgeItem, pointInCellRect,
  restoreItemState, scheduleClickEdit, snapshotItemState, updateAccurateHold, updateAccurateReadout,
};
