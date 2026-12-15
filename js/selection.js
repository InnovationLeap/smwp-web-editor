/*
 * selection.js —— 选区模式：框选、移动、复制/粘贴与批量删除
 *
 * EDIT-13/14/15、PARAM-02：选区进入/退出、框选命中、整体移动、复制模式、粘贴、删除与选区叠加层绘制。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureSelection(ctx) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t, tMobile } from './i18n.js';
import { readExtra, toEditor, toStored, writeExtra } from './items.js';
import {
  COORD_MAX, COORD_MIN, isValidCoordValue, pipeEditorPos,
  pipeStoredY,
} from './level.js';

let $, CELL, afterMutation, applyPipeEditorState, buildItemPane, cancelFlameWizard, cancelPendingClick, cancelPipeWizard, cancelPlaceWizard, cancelRegionDrag, canvas, canvasColors, cellAt, closeEraserMenu, closeViewMenu, ctx, drawObjectIcon, endAccurateMove, pipeEditorState, pushCommand, requestRender, screenToWorld, setFillMode, setPanMode, state, syncAutopairUI, toast, updateDeleteModeUI, updateStatus;

export function configureSelection(deps) {
  ({
    $, CELL, afterMutation, applyPipeEditorState, buildItemPane,
    cancelFlameWizard, cancelPendingClick, cancelPipeWizard, cancelPlaceWizard, cancelRegionDrag,
    canvas, canvasColors, cellAt, closeEraserMenu, closeViewMenu,
    ctx, drawObjectIcon, endAccurateMove, pipeEditorState, pushCommand,
    requestRender, screenToWorld, setFillMode, setPanMode, state,
    syncAutopairUI, toast, updateDeleteModeUI, updateStatus,
  } = deps);
}

export function setSelectionCanvasContext(next) {
  ctx = next;
}

/* ------------------------------------------------------------------ */
/* EDIT-13/14/15 选区：U 进入、T 切匹配模式、拖框、移动、复制/粘贴、删除        */
/* PARAM-02：水管按入口/出口分端选择、移动、复制（只选出口不复制）               */
/* ------------------------------------------------------------------ */
const SEL_MODE_ORDER = ['any', 'full', 'half'];

function selectionCatForTool() {
  if (state.deleteMode) return 'all';
  const tool = state.tool;
  if (!tool) return 'all';
  if (tool.kind === 'block') return 'block';
  if (tool.kind === 'object' && [0, 1, 2, 3].includes(tool.cat)) return 'cat' + tool.cat;
  return 'all';
}

function hasSelectionContent() {
  return state.selection.items.length > 0 || state.selection.blocks.length > 0;
}

function updateSelectionUI() {
  const sel = state.selection;
  const bar = $('#selection-bar');
  for (const btn of [$('#btn-select'), $('#m-select')]) {
    if (!btn) continue;
    btn.classList.toggle('active', sel.active);
    btn.setAttribute('aria-pressed', sel.active ? 'true' : 'false');
  }
  document.body.classList.toggle('selection-active', !!sel.active);
  if (!bar) return;
  if (!sel.active) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  let info = t('sel.info', {
    cat: t('sel.cat.' + sel.category), mode: t('sel.mode.' + sel.mode),
    blocks: sel.blocks.length, items: sel.items.length,
  });
  if (sel.copying) info += tMobile('sel.copying');
  const infoEl = $('#selection-info');
  if (infoEl) infoEl.textContent = info;
  const copyBtn = $('#sel-copy');
  if (copyBtn) copyBtn.disabled = !hasSelectionContent();
  const pasteBtn = $('#sel-paste');
  if (pasteBtn) pasteBtn.disabled = !state.clipboard;
  const deleteBtn = $('#sel-delete');
  if (deleteBtn) deleteBtn.disabled = !hasSelectionContent();
  syncAutopairUI();
}

function resetSelectionState() {
  state.selection = {
    active: false, category: 'all', mode: 'any', rect: null, lastRect: null,
    items: [], blocks: [], copying: false, copyDrag: null, moveDrag: null, rectDrag: false,
  };
  state.clipboard = null;
  canvas.classList.remove('selection-moving', 'selection-copying', 'selection-rect');
  updateSelectionUI();
}

function enterSelectionMode() {
  const sel = state.selection;
  if (sel.active) return;
  closeEraserMenu();
  closeViewMenu();
  if (state.panMode) setPanMode(false, { quiet: true });
  const category = selectionCatForTool();
  cancelPendingClick();
  cancelRegionDrag();
  if (state.pipeWizard) cancelPipeWizard(false);
  if (state.placeWizard) cancelPlaceWizard(false);
  cancelFlameWizard(false);
  if (state.deleteMode) { state.deleteMode = false; updateDeleteModeUI(); }
  if (state.fillMode) setFillMode(null, { quiet: true });
  if (state.accurate) endAccurateMove();
  state.eHeld = false;
  canvas.classList.remove('grab');
  sel.active = true;
  sel.category = category;
  sel.mode = 'any';
  sel.rect = null;
  sel.lastRect = null;
  sel.items = [];
  sel.blocks = [];
  sel.copying = false;
  sel.copyDrag = null;
  sel.moveDrag = null;
  sel.rectDrag = false;
  state.selected = null;
  buildItemPane();
  updateSelectionUI();
  updateStatus();
  requestRender();
  toast(tMobile('sel.enter', { cat: t('sel.cat.' + category), mode: t('sel.mode.any') }));
}

function exitSelectionMode(showToast = true) {
  const sel = state.selection;
  if (!sel.active) return;
  sel.active = false;
  sel.rect = null;
  sel.lastRect = null;
  sel.items = [];
  sel.blocks = [];
  sel.copying = false;
  sel.copyDrag = null;
  sel.moveDrag = null;
  sel.rectDrag = false;
  canvas.classList.remove('selection-moving', 'selection-copying', 'selection-rect');
  updateSelectionUI();
  updateStatus();
  requestRender();
  if (showToast) toast(t('sel.exited'));
}

function toggleSelectionMode() {
  if (state.selection.active) exitSelectionMode();
  else enterSelectionMode();
}

function cancelSelectionDrags() {
  const sel = state.selection;
  sel.copyDrag = null;
  sel.moveDrag = null;
  sel.rect = null;
  sel.rectDrag = false;
  sel.copying = false;
  canvas.classList.remove('selection-moving', 'selection-copying', 'selection-rect');
  updateSelectionUI();
  requestRender();
}

function cycleSelectionModeType() {
  const sel = state.selection;
  if (!sel.active) return;
  const i = SEL_MODE_ORDER.indexOf(sel.mode);
  sel.mode = SEL_MODE_ORDER[(i + 1) % SEL_MODE_ORDER.length];
  if (sel.lastRect) {
    const res = computeSelectionFromRect(sel.lastRect);
    sel.blocks = res.blocks;
    sel.items = res.items;
  }
  updateSelectionUI();
  updateStatus();
  requestRender();
  toast(t('sel.modeChanged', { mode: t('sel.mode.' + sel.mode) }));
}

function rectHitMode(selRect, x1, y1, x2, y2, mode) {
  const ix1 = Math.max(selRect.x1, x1);
  const ix2 = Math.min(selRect.x2, x2);
  const iy1 = Math.max(selRect.y1, y1);
  const iy2 = Math.min(selRect.y2, y2);
  if (ix2 <= ix1 || iy2 <= iy1) return false;
  if (mode === 'any') return true;
  if (mode === 'full') return (ix2 - ix1) >= (x2 - x1) - 1e-6 && (iy2 - iy1) >= (y2 - y1) - 1e-6;
  return (ix2 - ix1) * (iy2 - iy1) >= 512;
}

function computeSelectionFromRect(rect) {
  const lv = state.level;
  const sel = state.selection;
  const out = { blocks: [], items: [] };
  if (!lv || !rect) return out;
  const norm = { x1: Math.min(rect.x1, rect.x2), y1: Math.min(rect.y1, rect.y2), x2: Math.max(rect.x1, rect.x2), y2: Math.max(rect.y1, rect.y2) };
  if (norm.x2 - norm.x1 < 1 || norm.y2 - norm.y1 < 1) return out;
  if (sel.category === 'all' || sel.category === 'block') {
    const c1 = Math.max(0, Math.floor(norm.x1 / CELL));
    const c2 = Math.min(lv.cellsX - 1, Math.floor((norm.x2 - 1) / CELL));
    const r1 = Math.max(0, Math.floor(norm.y1 / CELL));
    const r2 = Math.min(lv.cellsY - 1, Math.floor((norm.y2 - 1) / CELL));
    for (let cy = r1; cy <= r2; cy++) {
      for (let cx = c1; cx <= c2; cx++) {
        const id = lv.cell(cx, cy);
        if (!id) continue;
        if (rectHitMode(norm, cx * CELL, cy * CELL, cx * CELL + CELL, cy * CELL + CELL, sel.mode)) out.blocks.push({ cx, cy, id });
      }
    }
  }
  for (const it of lv.items) {
    if (it.cat === 4) {
      const ent = pipeEditorPos(it);
      const hitEnt = rectHitMode(norm, ent.x, ent.y, ent.x + CELL, ent.y + CELL, sel.mode);
      const hitExit = rectHitMode(norm, it.exitX, it.exitY, it.exitX + CELL, it.exitY + CELL, sel.mode);
      if (hitEnt || hitExit) out.items.push({ item: it, ent: hitEnt, exit: hitExit });
      continue;
    }
    if (it.cat < 0 || it.cat > 3) continue;
    if (sel.category !== 'all' && sel.category !== ('cat' + it.cat)) continue;
    const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    if (rectHitMode(norm, ex, ey, ex + CELL, ey + CELL, sel.mode)) out.items.push({ item: it, ent: false, exit: false });
  }
  return out;
}

function pointInRect(px, py, x, y, w = CELL, h = CELL) {
  return px >= x && px <= x + w && py >= y && py <= y + h;
}

function hitSelectionContent(world) {
  const sel = state.selection;
  if (!world) return false;
  for (const b of sel.blocks) {
    if (pointInRect(world.x, world.y, b.cx * CELL, b.cy * CELL)) return true;
  }
  for (const rec of sel.items) {
    const it = rec.item;
    if (it.cat === 4) {
      const ent = pipeEditorPos(it);
      if (rec.ent && pointInRect(world.x, world.y, ent.x, ent.y)) return true;
      if (rec.exit && pointInRect(world.x, world.y, it.exitX, it.exitY)) return true;
    } else {
      const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
      if (pointInRect(world.x, world.y, ex, ey)) return true;
    }
  }
  return false;
}

function cloneSelectionContent() {
  return {
    active: state.selection.active,
    items: state.selection.items.map((r) => ({ item: r.item, ent: r.ent, exit: r.exit })),
    blocks: state.selection.blocks.map((b) => ({ ...b })),
  };
}

function snapshotItemStateForSelection(item) {
  if (item.cat === 4) return { kind: 'pipe', item, state: pipeEditorState(item) };
  return { kind: 'item', item, state: { x: item.x, y: item.y, extra: item.extra || '' } };
}

function applyItemStateForSelection(s) {
  if (s.kind === 'pipe') {
    applyPipeEditorState(s.item, s.state);
    s.item.dirty = true;
  } else {
    s.item.x = s.state.x;
    s.item.y = s.state.y;
    s.item.extra = s.state.extra;
    s.item.dirty = true;
  }
}

function shiftedItemStateForSelection(item, rec, dx, dy) {
  if (item.cat === 4) {
    const cur = pipeEditorState(item);
    const next = {
      ...cur,
      entX: cur.entX + (rec.ent ? dx : 0),
      entY: cur.entY + (rec.ent ? dy : 0),
      exitX: cur.exitX + (rec.exit ? dx : 0),
      exitY: cur.exitY + (rec.exit ? dy : 0),
    };
    const storedY = pipeStoredY(next.entY, next.dirIn);
    if (![next.entX, storedY, next.exitX, next.exitY].every((v) => Number.isInteger(v) && isValidCoordValue(v))) return null;
    return { kind: 'pipe', item, state: next };
  }
  const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
  let nx = ex + dx;
  let ny = ey + dy;
  if (item.cat === 2 && item.code === 22) ny = 0;
  if (!isValidCoordValue(nx) || !isValidCoordValue(ny)) return null;
  const [sx, sy] = toStored(item.cat, item.code, nx, ny);
  if (!isValidCoordValue(sx) || !isValidCoordValue(sy)) return null;
  let extra = item.extra || '';
  if (item.cat === 0 && (item.code === 40 || item.code === 41)) {
    const v = readExtra(0, item.code, extra);
    v.tailX += dx;
    v.tailY += dy;
    if (!isValidCoordValue(v.tailX) || !isValidCoordValue(v.tailY)) return null;
    extra = writeExtra(0, item.code, v, extra);
  }
  if (item.cat === 2 && item.code === 32) {
    const v = readExtra(2, 32, extra);
    if (v.type === 2) {
      v.areaEndX += dx;
      v.areaEndY += dy;
      if (!isValidCoordValue(v.areaEndX) || !isValidCoordValue(v.areaEndY)) return null;
      extra = writeExtra(2, 32, v, extra);
    }
  }
  if (item.cat === 2 && item.code === 34) {
    const v = readExtra(2, 34, extra);
    v.camEndX += dx;
    v.camEndY += dy;
    if (!isValidCoordValue(v.camEndX) || !isValidCoordValue(v.camEndY)) return null;
    extra = writeExtra(2, 34, v, extra);
  }
  return { kind: 'item', item, state: { x: sx, y: sy, extra } };
}

function copySelection() {
  if (!hasSelectionContent()) { toast(t('sel.copiedNone'), true); return; }
  const sel = state.selection;
  state.clipboard = {
    blocks: sel.blocks.map((b) => ({ cx: b.cx, cy: b.cy, id: b.id })),
    items: sel.items.map((rec) => {
      const it = rec.item;
      if (it.cat === 4) return { cat: 4, code: 1, ent: rec.ent, exit: rec.exit, pipe: { ...pipeEditorState(it) } };
      return { cat: it.cat, code: it.code, ent: false, exit: false, x: it.x, y: it.y, extra: it.extra || '' };
    }),
  };
  sel.copying = true;
  sel.copyDrag = null;
  updateSelectionUI();
  requestRender();
  toast(tMobile('sel.copied', { blocks: state.clipboard.blocks.length, items: state.clipboard.items.length }));
}

function clampBlockOffset(blocks, dx, dy, lv) {
  if (!blocks.length) return [dx, dy];
  // 只对原本在房间内的方块做边界钳制；旧档界外方块在粘贴时会按目标界内与否跳过
  const movable = blocks.filter((b) => lv.isBlockInside(b.cx, b.cy));
  if (!movable.length) return [dx, dy];
  let minc = Infinity;
  let maxc = -Infinity;
  let minr = Infinity;
  let maxr = -Infinity;
  for (const b of movable) {
    minc = Math.min(minc, b.cx);
    maxc = Math.max(maxc, b.cx);
    minr = Math.min(minr, b.cy);
    maxr = Math.max(maxr, b.cy);
  }
  return [Math.max(-minc, Math.min(lv.blockCols - 1 - maxc, dx)), Math.max(-minr, Math.min(lv.blockRows - 1 - maxr, dy))];
}

function planPaste(clip, dxCells, dyCells, createItems) {
  const lv = state.level;
  const [bdx, bdy] = clampBlockOffset(clip.blocks, dxCells, dyCells, lv);
  const blocks = [];
  const blockChanges = [];
  for (const b of clip.blocks) {
    const tx = b.cx + bdx;
    const ty = b.cy + bdy;
    if (!lv.isBlockInside(tx, ty)) continue;
    blocks.push({ cx: tx, cy: ty, id: b.id });
    const old = lv.cell(tx, ty);
    if (old !== b.id) blockChanges.push({ cx: tx, cy: ty, old, new: b.id });
  }
  const items = [];
  const newItems = [];
  const previews = [];
  let skipped = 0;
  const offX = dxCells * CELL;
  const offY = dyCells * CELL;
  for (const snap of clip.items) {
    if (snap.cat === 4) {
      if (snap.exit && !snap.ent) { skipped++; continue; }
      const cur = snap.pipe;
      const next = {
        ...cur,
        entX: cur.entX + (snap.ent ? offX : 0),
        entY: cur.entY + (snap.ent ? offY : 0),
        exitX: cur.exitX + (snap.exit ? offX : 0),
        exitY: cur.exitY + (snap.exit ? offY : 0),
      };
      const storedY = pipeStoredY(next.entY, next.dirIn);
      if (![next.entX, storedY, next.exitX, next.exitY].every((v) => Number.isInteger(v) && isValidCoordValue(v))) { skipped++; continue; }
      previews.push({ kind: 'pipe', ent: { x: next.entX, y: next.entY }, exit: { x: next.exitX, y: next.exitY }, entSel: snap.ent, exitSel: snap.exit });
      if (createItems) {
        const it = { cat: 4, code: null, x: 0, y: 0, exitX: 0, exitY: 0, dirIn: next.dirIn, dirOut: next.dirOut, extra: '', raw: '', dirty: true };
        if (!applyPipeEditorState(it, next)) { skipped++; continue; }
        newItems.push(it);
        items.push({ item: it, ent: snap.ent, exit: snap.exit });
      }
      continue;
    }
    const [ex, ey] = toEditor(snap.cat, snap.code, snap.x, snap.y);
    const nex = ex + offX;
    const ney = ey + offY;
    if (!isValidCoordValue(nex) || !isValidCoordValue(ney)) { skipped++; continue; }
    const [sx, sy] = toStored(snap.cat, snap.code, nex, ney);
    if (!isValidCoordValue(sx) || !isValidCoordValue(sy)) { skipped++; continue; }
    let extra = snap.extra || '';
    let ok = true;
    if (snap.cat === 0 && (snap.code === 40 || snap.code === 41)) {
      const v = readExtra(0, snap.code, extra);
      v.tailX += offX;
      v.tailY += offY;
      if (!isValidCoordValue(v.tailX) || !isValidCoordValue(v.tailY)) ok = false;
      else extra = writeExtra(0, snap.code, v, extra);
    }
    if (snap.cat === 2 && snap.code === 32) {
      const v = readExtra(2, 32, extra);
      if (v.type === 2) {
        v.areaEndX += offX;
        v.areaEndY += offY;
        if (!isValidCoordValue(v.areaEndX) || !isValidCoordValue(v.areaEndY)) ok = false;
        else extra = writeExtra(2, 32, v, extra);
      }
    }
    if (snap.cat === 2 && snap.code === 34) {
      const v = readExtra(2, 34, extra);
      v.camEndX += offX;
      v.camEndY += offY;
      if (!isValidCoordValue(v.camEndX) || !isValidCoordValue(v.camEndY)) ok = false;
      else extra = writeExtra(2, 34, v, extra);
    }
    if (!ok) { skipped++; continue; }
    previews.push({ kind: 'item', cat: snap.cat, code: snap.code, x: nex, y: ney, extra });
    if (createItems) {
      const it = { cat: snap.cat, code: snap.code, x: sx, y: sy, extra, raw: '', dirty: true };
      newItems.push(it);
      items.push({ item: it, ent: false, exit: false });
    }
  }
  return { blocks, blockChanges, items, newItems, previews, skipped, pid: bdx, pidy: bdy };
}

function applySelectionFromSnapshot(snap) {
  const sel = state.selection;
  sel.active = snap.active;
  sel.items = snap.items.map((r) => ({ item: r.item, ent: r.ent, exit: r.exit }));
  sel.blocks = snap.blocks.map((b) => ({ ...b }));
  sel.copying = false;
  sel.copyDrag = null;
  sel.moveDrag = null;
  sel.rect = null;
  sel.rectDrag = false;
  canvas.classList.remove('selection-moving', 'selection-copying', 'selection-rect');
  updateSelectionUI();
}

function pasteClipboard(dxCells = 1, dyCells = 1) {
  const lv = state.level;
  if (!lv) return false;
  if (!state.clipboard) { toast(t('sel.nothingPaste'), true); return false; }
  const before = cloneSelectionContent();
  const plan = planPaste(state.clipboard, dxCells, dyCells, true);
  if (!plan.items.length && !plan.blocks.length) {
    state.selection.copying = false;
    updateSelectionUI();
    toast(plan.skipped ? t('sel.pasteSkipped', { n: plan.skipped }) : t('sel.copiedNone'), true);
    return false;
  }
  for (const ch of plan.blockChanges) lv.setCell(ch.cx, ch.cy, ch.new);
  for (const it of plan.newItems) lv.addItem(it);
  const after = {
    active: true,
    items: plan.items.map((r) => ({ item: r.item, ent: r.ent, exit: r.exit })),
    blocks: plan.blocks.map((b) => ({ ...b })),
  };
  const restoreBlocks = () => { for (const ch of plan.blockChanges) lv.setCell(ch.cx, ch.cy, ch.old); };
  const writeBlocks = () => { for (const ch of plan.blockChanges) lv.setCell(ch.cx, ch.cy, ch.new); };
  pushCommand(t('cmd.pasteSelection'),
    () => {
      restoreBlocks();
      for (const it of plan.newItems) { if (lv.items.includes(it)) lv.removeItem(it); if (state.selected === it) state.selected = null; }
      applySelectionFromSnapshot(before);
      afterMutation();
      requestRender();
    },
    () => {
      writeBlocks();
      for (const it of plan.newItems) { if (!lv.items.includes(it)) lv.addItem(it); }
      applySelectionFromSnapshot(after);
      afterMutation();
      requestRender();
    });
  state.selection.copying = false;
  state.selection.copyDrag = null;
  applySelectionFromSnapshot(after);
  afterMutation();
  requestRender();
  toast(t('sel.pasted', { blocks: plan.blocks.length, items: plan.newItems.length }));
  if (plan.skipped) toast(t('sel.pasteSkipped', { n: plan.skipped }), true);
  return true;
}

function commitSelectionMove(drag) {
  const lv = state.level;
  const sel = state.selection;
  const dxB = drag.dxBlocks || 0;
  const dyB = drag.dyBlocks || 0;
  const dxI = drag.dxInst || 0;
  const dyI = drag.dyInst || 0;
  if (!dxB && !dyB && !dxI && !dyI) { requestRender(); return; }
  const oldItems = [];
  const newItems = [];
  for (const rec of sel.items) {
    oldItems.push(snapshotItemStateForSelection(rec.item));
    const next = shiftedItemStateForSelection(rec.item, rec, dxI, dyI);
    if (!next) { toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true); requestRender(); return; }
    newItems.push(next);
  }
  const oldBlocks = sel.blocks.map((b) => ({ ...b }));
  // 只移动原本在房间内的方块；旧档界外方块保持原位（仍可删除/单独处理）
  const movableOld = oldBlocks.filter((b) => lv.isBlockInside(b.cx, b.cy));
  const fixedBlocks = oldBlocks.filter((b) => !lv.isBlockInside(b.cx, b.cy));
  const newBlocks = [...fixedBlocks, ...movableOld.map((b) => ({ ...b, cx: b.cx + dxB, cy: b.cy + dyB }))];
  const affected = new Map();
  for (const b of oldBlocks) affected.set(b.cx + ',' + b.cy, lv.cell(b.cx, b.cy));
  for (const b of newBlocks) if (!affected.has(b.cx + ',' + b.cy)) affected.set(b.cx + ',' + b.cy, lv.cell(b.cx, b.cy));
  const finalCells = new Map(affected);
  for (const b of oldBlocks) {
    const key = b.cx + ',' + b.cy;
    if (affected.get(key) === b.id) finalCells.set(key, 0);
  }
  for (const b of newBlocks) finalCells.set(b.cx + ',' + b.cy, b.id);
  const blockChanges = [];
  for (const [key, val] of finalCells.entries()) {
    const [cx, cy] = key.split(',').map(Number);
    const oldVal = affected.get(key);
    if (oldVal !== val) blockChanges.push({ cx, cy, old: oldVal, new: val });
  }
  const applyBlocks = (which) => { for (const ch of blockChanges) lv.setCell(ch.cx, ch.cy, which === 'old' ? ch.old : ch.new); };
  const applyItems = (states) => { for (const s of states) applyItemStateForSelection(s); };
  const setSelBlocks = (blocks) => { sel.blocks = blocks.map((b) => ({ ...b })); };
  pushCommand(t('cmd.moveSelection'),
    () => { applyBlocks('old'); applyItems(oldItems); setSelBlocks(oldBlocks); sel.copying = false; updateSelectionUI(); afterMutation(); requestRender(); },
    () => { applyBlocks('new'); applyItems(newItems); setSelBlocks(newBlocks); sel.copying = false; updateSelectionUI(); afterMutation(); requestRender(); });
  applyBlocks('new');
  applyItems(newItems);
  setSelBlocks(newBlocks);
  sel.copying = false;
  sel.copyDrag = null;
  sel.moveDrag = null;
  updateSelectionUI();
  afterMutation();
  requestRender();
  toast(t('sel.moved', { bx: dxB, by: dyB, ix: dxI, iy: dyI }));
}

function deleteSelection() {
  const lv = state.level;
  const sel = state.selection;
  if (!lv) return;
  if (!hasSelectionContent()) { toast(t('sel.empty')); return; }
  const before = cloneSelectionContent();
  const items = sel.items.map((r) => r.item);
  const itemInfos = items.map((it) => ({
    item: it,
    itemIndex: lv.items.indexOf(it),
    entry: lv.tail.find((e) => e.kind === 'item' && e.item === it),
  }));
  for (const info of itemInfos) info.tailIndex = info.entry ? lv.tail.indexOf(info.entry) : -1;
  const blocks = before.blocks.map((b) => ({ ...b, old: lv.cell(b.cx, b.cy) }));
  const removeItemsAndBlocks = () => {
    for (const it of items) { if (lv.items.includes(it)) lv.removeItem(it); if (state.selected === it) state.selected = null; }
    for (const b of blocks) lv.setCell(b.cx, b.cy, 0);
  };
  removeItemsAndBlocks();
  sel.items = [];
  sel.blocks = [];
  sel.copying = false;
  sel.copyDrag = null;
  updateSelectionUI();
  const restore = () => {
    for (const b of blocks) lv.setCell(b.cx, b.cy, b.old);
    const sorted = [...itemInfos].sort((a, b) => a.itemIndex - b.itemIndex);
    for (const info of sorted) {
      const idx = info.itemIndex < 0 ? lv.items.length : Math.min(info.itemIndex, lv.items.length);
      lv.items.splice(idx, 0, info.item);
      if (info.entry) {
        const ti = info.tailIndex < 0 ? lv.tail.length : Math.min(info.tailIndex, lv.tail.length);
        lv.tail.splice(ti, 0, info.entry);
      }
    }
    applySelectionFromSnapshot(before);
  };
  pushCommand(t('cmd.deleteSelection'),
    () => { restore(); afterMutation(); requestRender(); },
    () => {
      removeItemsAndBlocks();
      sel.items = [];
      sel.blocks = [];
      sel.copying = false;
      sel.copyDrag = null;
      updateSelectionUI();
      afterMutation();
      requestRender();
    });
  afterMutation();
  requestRender();
  toast(t('sel.deleted', { blocks: blocks.length, items: items.length }));
}

function selectionPointerDown(e, cx, cy) {
  const world = state.mouseWorld;
  if (!world) return;
  const sel = state.selection;
  if (sel.copying && state.clipboard && hitSelectionContent(world)) {
    sel.copyDrag = { startWorld: { ...world }, dxCells: 1, dyCells: 1 };
    canvas.classList.add('selection-copying');
    requestRender();
    return;
  }
  if (hasSelectionContent() && hitSelectionContent(world)) {
    sel.moveDrag = { startWorld: { ...world }, dxBlocks: 0, dyBlocks: 0, dxInst: 0, dyInst: 0 };
    canvas.classList.add('selection-moving');
    requestRender();
    return;
  }
  sel.copying = false;
  sel.copyDrag = null;
  sel.moveDrag = null;
  sel.rect = { x1: world.x, y1: world.y, x2: world.x, y2: world.y };
  sel.rectDrag = true;
  canvas.classList.add('selection-rect');
  requestRender();
}

function selectionPointerMove(e) {
  const lv = state.level;
  const sel = state.selection;
  const world = screenToWorld(e.clientX, e.clientY);
  state.mouseWorld = { x: world.x, y: world.y };
  const c = cellAt(world.x, world.y);
  state.hoverActive = true;
  if (c.cx !== state.hover.cx || c.cy !== state.hover.cy) {
    state.hover = { cx: c.cx, cy: c.cy };
    updateStatus();
  }
  if (sel.copyDrag) {
    sel.copyDrag.dxCells = 1 + Math.floor((world.x - sel.copyDrag.startWorld.x + 0.01) / CELL);
    sel.copyDrag.dyCells = 1 + Math.floor((world.y - sel.copyDrag.startWorld.y + 0.01) / CELL);
    requestRender();
    return;
  }
  if (sel.moveDrag) {
    const mv = sel.moveDrag;
    if (sel.blocks.length && lv) {
      const movable = sel.blocks.filter((b) => lv.isBlockInside(b.cx, b.cy));
      const rawx = Math.floor((world.x - mv.startWorld.x + 0.01) / CELL);
      const rawy = Math.floor((world.y - mv.startWorld.y + 0.01) / CELL);
      if (movable.length) {
        let minc = Infinity;
        let maxc = -Infinity;
        let minr = Infinity;
        let maxr = -Infinity;
        for (const b of movable) {
          minc = Math.min(minc, b.cx);
          maxc = Math.max(maxc, b.cx);
          minr = Math.min(minr, b.cy);
          maxr = Math.max(maxr, b.cy);
        }
        mv.dxBlocks = Math.max(-minc, Math.min(lv.blockCols - 1 - maxc, rawx));
        mv.dyBlocks = Math.max(-minr, Math.min(lv.blockRows - 1 - maxr, rawy));
      } else {
        mv.dxBlocks = 0;
        mv.dyBlocks = 0;
      }
    } else {
      mv.dxBlocks = 0;
      mv.dyBlocks = 0;
    }
    mv.dxInst = Math.floor((world.x - mv.startWorld.x + 0.01) / 16) * 16;
    mv.dyInst = Math.floor((world.y - mv.startWorld.y + 0.01) / 16) * 16;
    requestRender();
    return;
  }
  if (sel.rectDrag && sel.rect) {
    sel.rect.x2 = world.x;
    sel.rect.y2 = world.y;
    requestRender();
    return;
  }
}

function selectionPointerUp(e) {
  const sel = state.selection;
  const isUp = !!e && e.type === 'pointerup';
  if (sel.copyDrag) {
    const d = sel.copyDrag;
    sel.copyDrag = null;
    sel.copying = false;
    canvas.classList.remove('selection-copying');
    if (isUp) pasteClipboard(d.dxCells, d.dyCells);
    else { updateSelectionUI(); requestRender(); }
    return;
  }
  if (sel.moveDrag) {
    const d = sel.moveDrag;
    sel.moveDrag = null;
    canvas.classList.remove('selection-moving');
    if (isUp) commitSelectionMove(d);
    else { updateSelectionUI(); requestRender(); }
    return;
  }
  if (sel.rectDrag) {
    const r = sel.rect;
    sel.rect = null;
    sel.rectDrag = false;
    canvas.classList.remove('selection-rect');
    if (isUp && r) {
      const norm = { x1: Math.min(r.x1, r.x2), y1: Math.min(r.y1, r.y2), x2: Math.max(r.x1, r.x2), y2: Math.max(r.y1, r.y2) };
      sel.lastRect = norm;
      const res = computeSelectionFromRect(norm);
      sel.blocks = res.blocks;
      sel.items = res.items;
      if (!hasSelectionContent()) toast(t('sel.empty'));
      updateSelectionUI();
    }
    requestRender();
  }
}

function drawSelectionOverlay(lv) {
  const sel = state.selection;
  if (!sel.active) return;
  const scale = state.view.scale;
  const accent = canvasColors().accent;
  const mv = sel.moveDrag;
  const dxB = mv ? mv.dxBlocks : 0;
  const dyB = mv ? mv.dyBlocks : 0;
  const dxI = mv ? mv.dxInst : 0;
  const dyI = mv ? mv.dyInst : 0;
  const drawBox = (x, y, color) => {
    ctx.save();
    ctx.fillStyle = 'rgba(91,212,122,.18)';
    ctx.fillRect(x, y, CELL, CELL);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 / scale;
    ctx.setLineDash([5 / scale, 3 / scale]);
    ctx.strokeRect(x + 1, y + 1, CELL - 2, CELL - 2);
    ctx.restore();
  };
  for (const b of sel.blocks) drawBox((b.cx + dxB) * CELL, (b.cy + dyB) * CELL, accent);
  for (const rec of sel.items) {
    const it = rec.item;
    if (it.cat === 4) {
      const ent = pipeEditorPos(it);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.35)';
      ctx.lineWidth = 1 / scale;
      ctx.setLineDash([4 / scale, 4 / scale]);
      ctx.beginPath();
      ctx.moveTo(ent.x + 16, ent.y + 16);
      ctx.lineTo(it.exitX + 16, it.exitY + 16);
      ctx.stroke();
      ctx.restore();
      if (rec.ent) drawBox(ent.x + dxI, ent.y + dyI, '#5bd47a');
      if (rec.exit) drawBox(it.exitX + dxI, it.exitY + dyI, '#5bb8ff');
    } else {
      const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
      drawBox(ex + dxI, ey + dyI, accent);
    }
  }
  if (sel.rect) {
    const x = Math.min(sel.rect.x1, sel.rect.x2);
    const y = Math.min(sel.rect.y1, sel.rect.y2);
    const w = Math.abs(sel.rect.x2 - sel.rect.x1);
    const h = Math.abs(sel.rect.y2 - sel.rect.y1);
    ctx.save();
    ctx.fillStyle = 'rgba(91,212,122,.12)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.setLineDash([5 / scale, 3 / scale]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
  if (sel.copyDrag && state.clipboard && lv) {
    const plan = planPaste(state.clipboard, sel.copyDrag.dxCells, sel.copyDrag.dyCells, false);
    for (const b of plan.blocks) {
      ctx.save();
      ctx.fillStyle = 'rgba(91,212,122,.22)';
      ctx.fillRect(b.cx * CELL, b.cy * CELL, CELL, CELL);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([5 / scale, 3 / scale]);
      ctx.strokeRect(b.cx * CELL + 1, b.cy * CELL + 1, CELL - 2, CELL - 2);
      ctx.restore();
    }
    for (const p of plan.previews) {
      if (p.kind === 'pipe') {
        drawBox(p.ent.x, p.ent.y, '#5bd47a');
        drawBox(p.exit.x, p.exit.y, '#5bb8ff');
      } else {
        ctx.save();
        ctx.fillStyle = 'rgba(91,212,122,.2)';
        ctx.fillRect(p.x, p.y, CELL, CELL);
        ctx.restore();
        const pseudo = { cat: p.cat, code: p.code, x: 0, y: 0, extra: p.extra || '' };
        drawObjectIcon(pseudo, p.x, p.y, 0.75);
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2 / scale;
        ctx.setLineDash([5 / scale, 3 / scale]);
        ctx.strokeRect(p.x + 1, p.y + 1, CELL - 2, CELL - 2);
        ctx.restore();
      }
    }
  }
}

export {
  SEL_MODE_ORDER, selectionCatForTool, hasSelectionContent, updateSelectionUI, resetSelectionState, enterSelectionMode,
  exitSelectionMode, toggleSelectionMode, cancelSelectionDrags, cycleSelectionModeType, rectHitMode, computeSelectionFromRect,
  pointInRect, hitSelectionContent, cloneSelectionContent, snapshotItemStateForSelection, applyItemStateForSelection, shiftedItemStateForSelection,
  copySelection, clampBlockOffset, planPaste, applySelectionFromSnapshot, pasteClipboard, commitSelectionMove,
  deleteSelection, selectionPointerDown, selectionPointerMove, selectionPointerUp, drawSelectionOverlay,
};
