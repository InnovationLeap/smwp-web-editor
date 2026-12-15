/*
 * modes.js —— 工具模式与显示开关
 *
 * 模仿者、变体调整、颜色辅助/自动实心、删除/平移/填充模式与文档标题更新。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureModes(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { cancelPendingClick, endAccurateMove } from './accurate-move.js';
import { syncAutopairUI } from './canvas-overlays.js';
import { cancelFillDrag } from './fill-interaction.js';
import { shouldShowFillTools } from './fill.js';
import { t, tMobile } from './i18n.js';
import { buildItemPane } from './item-pane.js';
import { shouldShowImitatorToggle, writeExtra } from './items.js';
import { renderPalette, renderPaletteKeepScroll, renderRecentBar } from './palette.js';
import { cancelFlameWizard, cancelPlaceWizard } from './place-wizard.js';
import { cancelRegionDrag } from './region-tools.js';
import { exitSelectionMode } from './selection.js';

let $, AUTOSOLID_KEY, COLOR_ASSIST_KEY, PAN_MODE_KEY, afterMutation, applyVariantToSelected, cancelPipeWizard, canvas, closeEraserMenu, closeViewMenu, confirmModal, getVariantValue, itemDisplayName, markToolSelected, pushCommand, requestRender, setVariantValue, state, toast, updateStatus, variantBarLabel, variantOptionLabel, variantSpecsFor;

export function configureModes(deps) {
  ({
    $, AUTOSOLID_KEY, COLOR_ASSIST_KEY, PAN_MODE_KEY, afterMutation,
    applyVariantToSelected, cancelPipeWizard, canvas, closeEraserMenu, closeViewMenu,
    confirmModal, getVariantValue, itemDisplayName, markToolSelected, pushCommand,
    requestRender, setVariantValue, state, toast, updateStatus,
    variantBarLabel, variantOptionLabel, variantSpecsFor,
  } = deps);
}

function isImitatorMode() {
  const tool = state.tool;
  return !!(tool && tool.kind === 'object' && tool.cat === 1 && tool.code === 42);
}

function isValidImitatorBlock(id) {
  return Number.isInteger(id) && id >= 1 && id <= 425 && !(id >= 253 && id <= 273);
}

function nextImitatorBlock(cur, delta) {
  let id = isValidImitatorBlock(cur) ? cur : 1;
  const step = delta >= 0 ? 1 : -1;
  let remaining = Math.abs(delta) || 1;
  let guard = 0;
  while (remaining > 0 && guard++ < 5000) {
    id += step;
    if (id > 425) id = 1;
    if (id < 1) id = 425;
    if (id >= 253 && id <= 273) continue;
    remaining--;
  }
  return id;
}

function currentImitatorBlock() {
  const v = state.toolVariant['1-42'];
  if (v && isValidImitatorBlock(v.block)) return v.block;
  if (isValidImitatorBlock(state.lastBlockId)) return state.lastBlockId;
  return 1;
}

function updateImitatorUI() {
  const on = isImitatorMode();
  const showToggle = shouldShowImitatorToggle(state.tool);
  if (canvas) canvas.classList.toggle('imitator-mode', on);
  const badge = $('#imitator-badge');
  if (badge) badge.classList.toggle('hidden', !on);
  const badgeLabel = $('#imitator-badge-label');
  if (badgeLabel) badgeLabel.textContent = t(state.showCode ? 'imitator.badge' : 'imitator.badgeNoCode');
  const input = $('#imitator-block-input');
  if (input && on && document.activeElement !== input) input.value = String(currentImitatorBlock());
  const title = tMobile(state.showCode ? 'btn.imitatorHint' : 'btn.imitatorHintNoCode');
  const btn = $('#btn-imitator');
  if (btn) {
    btn.hidden = !showToggle;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = title;
  }
  const mbtn = $('#m-imitator');
  if (mbtn) {
    mbtn.hidden = !showToggle;
    mbtn.classList.toggle('active', on);
    mbtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    mbtn.title = title;
  }
}

function setImitatorBlock(id) {
  let nid = Math.trunc(Number(id) || 1);
  if (nid < 1) nid = 1;
  if (nid > 425) nid = 425;
  if (nid >= 253 && nid <= 273) nid = 274;
  state.toolVariant['1-42'] = { ...(state.toolVariant['1-42'] || {}), block: nid };
  if (state.selected && state.selected.cat === 1 && state.selected.code === 42) {
    const item = state.selected;
    const old = item.extra || '';
    const next = writeExtra(1, 42, { block: nid }, old);
    if (next !== old) {
      item.extra = next;
      item.dirty = true;
      pushCommand(t('cmd.field', { label: t('imitator.block') }),
        () => { item.extra = old; item.dirty = true; afterMutation(); buildItemPane(); },
        () => { item.extra = next; item.dirty = true; afterMutation(); buildItemPane(); });
      afterMutation();
      buildItemPane();
    }
  }
  updateImitatorUI();
  renderPalette();
  requestRender();
}

function toggleImitatorMode() {
  if (isImitatorMode()) {
    const b = currentImitatorBlock();
    state.tool = { kind: 'block', id: b };
    state.lastBlockId = b;
    markToolSelected();
    toast(t('imitator.off'));
  } else {
    const fromBlock = state.tool && state.tool.kind === 'block' ? state.tool.id : null;
    if (fromBlock) state.lastBlockId = fromBlock;
    const b = fromBlock || currentImitatorBlock();
    state.tool = { kind: 'object', cat: 1, code: 42 };
    state.toolVariant['1-42'] = { ...(state.toolVariant['1-42'] || {}), block: b };
    markToolSelected();
    toast(tMobile('imitator.on', { id: b }));
  }
  renderPalette();
  updateImitatorUI();
  updateStatus();
  requestRender();
}

function adjustToolVariant(delta) {
  const tool = state.tool;
  if (isImitatorMode()) {
    const next = nextImitatorBlock(currentImitatorBlock(), delta);
    setImitatorBlock(next);
    toast(t('toast.variant', { label: t('imitator.block'), value: String(next) }));
    updateStatus();
    return true;
  }
  if (!tool || tool.kind !== 'object') return false;
  const cat = tool.cat;
  const code = tool.code;
  const specs = variantSpecsFor(cat, code);
  if (!specs.length) return false;
  const spec = specs[0];
  const cur = getVariantValue(cat, code, spec);
  const span = spec.max - spec.min + 1;
  const next = ((cur - spec.def + delta) % span + span) % span + spec.def;
  if (next === cur) return true;
  setVariantValue(cat, code, spec, next);
  renderPaletteKeepScroll();
  renderRecentBar();
  if (state.selected && state.selected.cat === cat && state.selected.code === code) applyVariantToSelected(spec, next);
  toast(t('toast.variant', { label: variantBarLabel(spec), value: variantOptionLabel(spec, next) }));
  updateStatus();
  requestRender();
  return true;
}

function performMiddleClickAction() {
  const tool = state.tool;
  if (tool && (tool.kind === 'block' || (tool.kind === 'object' && tool.cat === 1 && tool.code === 42))) {
    toggleImitatorMode();
    return true;
  }
  if (tool && tool.kind === 'object' && tool.cat === 2 && (tool.code === 28 || tool.code === 29)) {
    const next = tool.code === 28 ? 29 : 28;
    state.tool = { kind: 'object', cat: 2, code: next };
    renderPalette();
    updateStatus(t('toast.middleToggle', { label: itemDisplayName(2, next) }));
    requestRender();
    return true;
  }
  return false;
}



function syncColorAssistUI() {
  const box = $('#ed-assist');
  if (box) box.checked = state.colorAssist;
}

function setColorAssist(on) {
  state.colorAssist = !!on;
  try { localStorage.setItem(COLOR_ASSIST_KEY, state.colorAssist ? '1' : '0'); } catch { /* ignore */ }
  syncColorAssistUI();
  renderPalette();
  renderRecentBar();
  requestRender();
}

function syncAutosolidUI() {
  const box = $('#ed-autosolid');
  if (box) box.checked = state.autosolid;
}

function setAutosolid(on, { quiet = false } = {}) {
  state.autosolid = !!on;
  try { localStorage.setItem(AUTOSOLID_KEY, state.autosolid ? '1' : '0'); } catch { /* ignore */ }
  syncAutosolidUI();
  if (!quiet) toast(t(state.autosolid ? 'toast.autosolidOn' : 'toast.autosolidOff'));
}

function toggleAutosolid() {
  setAutosolid(!state.autosolid);
}

function updateDocumentTitle() {
  document.title = (state.deleteMode ? 'DELETE MODE: ON - ' : '') + t('app.title');
}

function updateDeleteModeUI() {
  const badge = $('#delete-badge');
  if (badge) badge.classList.toggle('hidden', !state.deleteMode);
  updateDocumentTitle();
  updateStatus();
  requestRender();
}

function setDeleteMode(on) {
  state.deleteMode = !!on;
  if (state.deleteMode) {
    closeEraserMenu();
    closeViewMenu();
    if (state.panMode) setPanMode(false, { quiet: true });
    if (state.selection.active) exitSelectionMode(false);
    if (state.fillMode) setFillMode(null, { quiet: true });
    cancelPendingClick();
    cancelRegionDrag();
    if (state.pipeWizard) cancelPipeWizard(false);
    if (state.placeWizard) cancelPlaceWizard(false);
    if (state.accurate) endAccurateMove();
  }
  updateDeleteModeUI();
  toast(tMobile(state.deleteMode ? 'deleteMode.on' : 'deleteMode.off'));
}

async function requestToggleDeleteMode() {
  if (state.deleteMode) {
    const ok = await confirmModal(t('deleteMode.confirmOff'), { danger: false });
    if (ok) setDeleteMode(false);
    else updateDeleteModeUI();
  } else {
    const ok = await confirmModal(tMobile('deleteMode.confirmOn'), {});
    if (ok) setDeleteMode(true);
    else updateDeleteModeUI();
  }
}

/* ---------- 摆放 / 平移模式 ---------- */

function updatePanModeUI() {
  const on = !!state.panMode;
  canvas.classList.toggle('pan-mode', on);
  for (const btn of [$('#btn-pan-mode'), $('#m-pan-mode')]) {
    if (!btn) continue;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = tMobile(on ? 'btn.panHintOn' : 'btn.panHint');
  }
  const badge = $('#pan-badge');
  if (badge) badge.classList.toggle('hidden', !on);
  if (!on) canvas.classList.remove('grab');
  syncAutopairUI();
  updateStatus();
  requestRender();
}

/**
 * 切换「摆放物品 / 拖动平移镜头」。
 * 开启后左键与单指拖动只平移视图，不摆放、不选中、不删除；右键与中键单击动作也停用。
 * 选择工具/选区/删除模式会自动退回摆放模式。
 */
function setPanMode(on, { quiet = false } = {}) {
  const next = !!on;
  state.panMode = next;
  state.storageLimitHoverKey = '';
  try { localStorage.setItem(PAN_MODE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  if (next) {
    closeEraserMenu();
    closeViewMenu();
    cancelPendingClick();
    state.lastPointerDown = null;
    cancelRegionDrag();
    if (state.placeWizard) cancelPlaceWizard(false);
    if (state.selection.active) exitSelectionMode(false);
    if (state.deleteMode) { state.deleteMode = false; updateDeleteModeUI(); }
    if (state.fillMode) setFillMode(null, { quiet: true });
    if (state.accurate) endAccurateMove();
    state.eHeld = false;
    state.middleClick = null;
    state.pointerDown = false;
    state.suppressClick = false;
    canvas.classList.remove('grab');
  }
  updatePanModeUI();
  if (!quiet) toast(tMobile(next ? 'pan.on' : 'pan.off'));
}

function togglePanMode() {
  setPanMode(!state.panMode);
}

/* ---------- 矩形填充 / 油漆桶模式 ---------- */

const FILL_BUTTONS = [
  ['#btn-fill-rect', '#m-fill-rect', 'rect'],
  ['#btn-fill-bucket', '#m-fill-bucket', 'bucket'],
];

function updateFillUI() {
  const mode = state.fillMode === 'rect' || state.fillMode === 'bucket' ? state.fillMode : null;
  const showFill = shouldShowFillTools(state.tool);
  for (const [topSel, mobileSel, key] of FILL_BUTTONS) {
    for (const sel of [topSel, mobileSel]) {
      const btn = $(sel);
      if (!btn) continue;
      const on = mode === key;
      btn.hidden = !showFill;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  const badge = $('#fill-badge');
  if (badge) {
    const show = mode !== null && showFill;
    badge.classList.toggle('hidden', !show);
    if (show) badge.textContent = t(mode === 'rect' ? 'fill.badge.rect' : 'fill.badge.bucket');
  }
  syncAutopairUI();
  updateStatus();
  requestRender();
}

/** 进入填充模式前退出与摆放互斥的模式/未完成手势。 */
function clearOtherModesForFill() {
  closeEraserMenu();
  closeViewMenu();
  cancelFillDrag();
  if (state.panMode) setPanMode(false, { quiet: true });
  if (state.selection.active) exitSelectionMode(false);
  if (state.deleteMode) { state.deleteMode = false; updateDeleteModeUI(); }
  cancelPendingClick();
  cancelRegionDrag();
  if (state.pipeWizard) cancelPipeWizard(false);
  if (state.placeWizard) cancelPlaceWizard(false);
  if (state.flameWizard) cancelFlameWizard(false);
  if (state.accurate) endAccurateMove();
  state.eHeld = false;
  state.lastPointerDown = null;
}

/** 切换矩形填充 / 油漆桶；填充分方块工具使用，当前不是方块工具时自动切回上一次使用的方块。 */
function setFillMode(mode, { quiet = false } = {}) {
  const next = mode === 'rect' || mode === 'bucket' ? mode : null;
  if (next === state.fillMode) { updateFillUI(); return; }
  if (next) {
    clearOtherModesForFill();
    if (!state.tool || state.tool.kind !== 'block') {
      const id = Number.isInteger(state.lastBlockId) && state.lastBlockId > 0 ? state.lastBlockId : 1;
      state.lastBlockId = id;
      state.tool = { kind: 'block', id };
      state.pipeWizard = null;
      state.accurate = null;
      state.fillMode = next;
      markToolSelected();
      const blockTab = document.querySelector('#palette-tabs button[data-cat="block"]');
      if (blockTab && !blockTab.classList.contains('active')) {
        document.querySelectorAll('#palette-tabs button').forEach((b) => b.classList.toggle('active', b === blockTab));
        renderPalette();
      } else {
        renderPaletteKeepScroll();
      }
    }
  } else {
    cancelFillDrag();
  }
  state.fillMode = next;
  updateFillUI();
  if (!quiet) {
    if (next === 'rect') toast(t('toast.fillRectOn'));
    else if (next === 'bucket') toast(t('toast.fillBucketOn'));
    else toast(t('toast.fillOff'));
  }
}

function toggleFillMode(mode) {
  setFillMode(state.fillMode === mode ? null : mode);
}


export {
  FILL_BUTTONS, adjustToolVariant, clearOtherModesForFill, currentImitatorBlock, isImitatorMode, isValidImitatorBlock,
  nextImitatorBlock, performMiddleClickAction, requestToggleDeleteMode, setAutosolid, setColorAssist, setDeleteMode,
  setFillMode, setImitatorBlock, setPanMode, syncAutosolidUI, syncColorAssistUI, toggleAutosolid,
  toggleFillMode, toggleImitatorMode, togglePanMode, updateDeleteModeUI, updateDocumentTitle, updateFillUI,
  updateImitatorUI, updatePanModeUI,
};
