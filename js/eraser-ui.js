/*
 * eraser-ui.js —— 橡皮擦工具与吸管
 *
 * 橡皮擦菜单、模式切换/退出、批量擦除、取色吸管与橡皮擦按钮同步。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureEraserUi(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import {
  ERASER_MODES, eraserMatchesItem, eraserModeForTool, normalizeEraserMode,
} from './eraser.js';
import { t } from './i18n.js';
import { itemsInCell } from './info-preview.js';
import { removeItemsAndSetCell } from './item-pane.js';
import { isValidPlaceableObject, readExtra } from './items.js';
import { renderPalette } from './palette.js';

let $, blockDisplayName, cancelPipeWizard, closeDrawersOnMobile, closeViewMenu, deleteModeClear, isImitatorMode, isValidImitatorBlock, itemDisplayName, markToolSelected, requestRender, setImitatorBlock, setShowSolid, state, toast, updateDeleteModeUI, updateStatus;

export function configureEraserUi(deps) {
  ({
    $, blockDisplayName, cancelPipeWizard, closeDrawersOnMobile, closeViewMenu,
    deleteModeClear, isImitatorMode, isValidImitatorBlock, itemDisplayName, markToolSelected,
    requestRender, setImitatorBlock, setShowSolid, state, toast,
    updateDeleteModeUI, updateStatus,
  } = deps);
}

function eraserOptionLabel(mode) {
  const key = 'eraser.option.' + normalizeEraserMode(mode);
  const label = t(key);
  return label === key ? normalizeEraserMode(mode) : label;
}

function isEraserMenuOpen() {
  const menu = $('#eraser-menu');
  return !!(menu && !menu.classList.contains('hidden'));
}

function syncEraserMenuExpanded() {
  const open = isEraserMenuOpen();
  document.querySelectorAll('.eraser-btn').forEach((btn) => btn.setAttribute('aria-expanded', open ? 'true' : 'false'));
}

function visibleEraserButton() {
  for (const sel of ['#btn-eraser', '#m-eraser']) {
    const btn = $(sel);
    if (btn && btn.getClientRects().length) return btn;
  }
  return $('#btn-eraser') || $('#m-eraser');
}

let eraserMenuAnchorBtn = null;

function buildEraserMenu() {
  const menu = $('#eraser-menu');
  if (!menu) return;
  menu.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'eraser-menu-head';
  head.textContent = t('eraser.menuTitle');
  menu.appendChild(head);
  for (const mode of ERASER_MODES) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'eraser-menu-item' + (state.eraserMode === mode ? ' active' : '');
    item.dataset.eraserMode = mode;
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', state.eraserMode === mode ? 'true' : 'false');
    item.textContent = eraserOptionLabel(mode);
    if (mode === 'all') item.title = t('eraser.option.allHint');
    item.onclick = () => setEraserMode(mode);
    menu.appendChild(item);
  }
  const sep = document.createElement('div');
  sep.className = 'eraser-menu-sep';
  sep.setAttribute('role', 'separator');
  menu.appendChild(sep);
  const exit = document.createElement('button');
  exit.type = 'button';
  exit.className = 'eraser-menu-item eraser-menu-exit';
  exit.textContent = t('eraser.exit');
  exit.onclick = () => exitEraser();
  menu.appendChild(exit);
}

function openEraserMenu(anchor) {
  const menu = $('#eraser-menu');
  if (!menu) return;
  closeViewMenu();
  eraserMenuAnchorBtn = anchor || visibleEraserButton();
  buildEraserMenu();
  const backdrop = $('#eraser-menu-backdrop');
  if (backdrop) backdrop.classList.remove('hidden');
  menu.classList.remove('hidden');
  menu.style.left = '0px';
  menu.style.top = '0px';
  const menuRect = menu.getBoundingClientRect();
  const rect = eraserMenuAnchorBtn && eraserMenuAnchorBtn.getBoundingClientRect
    ? eraserMenuAnchorBtn.getBoundingClientRect()
    : { left: 8, top: 8, bottom: 8, width: 0, height: 0 };
  const inStageTools = !!(eraserMenuAnchorBtn && eraserMenuAnchorBtn.closest && eraserMenuAnchorBtn.closest('#stage-tools'));
  let left;
  let top;
  if (inStageTools) {
    left = rect.left - menuRect.width - 8;
    top = rect.top + rect.height / 2 - menuRect.height / 2;
  } else {
    left = rect.left;
    top = rect.bottom + 6;
  }
  left = Math.max(8, Math.min(left, window.innerWidth - menuRect.width - 8));
  top = Math.max(8, Math.min(top, window.innerHeight - menuRect.height - 8));
  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
  syncEraserMenuExpanded();
  const current = menu.querySelector('.eraser-menu-item.active') || menu.querySelector('.eraser-menu-item');
  if (current && typeof current.focus === 'function') {
    try { current.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}

function closeEraserMenu() {
  const menu = $('#eraser-menu');
  const backdrop = $('#eraser-menu-backdrop');
  if (backdrop) backdrop.classList.add('hidden');
  if (!menu || menu.classList.contains('hidden')) return;
  const hadFocus = menu.contains(document.activeElement);
  menu.classList.add('hidden');
  menu.innerHTML = '';
  eraserMenuAnchorBtn = null;
  syncEraserMenuExpanded();
  if (hadFocus) {
    const anchor = visibleEraserButton();
    if (anchor) { try { anchor.focus({ preventScroll: true }); } catch { /* ignore */ } }
  }
}

function setEraserMode(mode) {
  const next = normalizeEraserMode(mode);
  const changed = next !== state.eraserMode;
  state.eraserMode = next;
  closeEraserMenu();
  updateEraserButtons();
  updateStatus();
  requestRender();
  if (changed) toast(t('toast.eraserSwitched', { mode: eraserOptionLabel(next) }));
}

function exitEraser() {
  closeEraserMenu();
  const prev = state.toolBeforeEraser;
  state.tool = prev && prev.kind !== 'eraser' ? prev : { kind: 'block', id: 1 };
  state.toolBeforeEraser = null;
  markToolSelected();
  updateEraserButtons();
  renderPalette();
  updateStatus();
  requestRender();
  toast(t('toast.eraserOff'));
}

function eraseAt(cx, cy) {
  const lv = state.level;
  if (!lv) return;
  const mode = normalizeEraserMode(state.eraserMode);
  if (mode === 'all') {
    deleteModeClear(cx, cy, t('cmd.eraserAll'));
    return;
  }
  if (mode === 'block') {
    const list = itemsInCell(cx, cy);
    const linked = list.filter((it) => it.cat === 2 && (it.code === 18 || it.code === 22));
    if (lv.cell(cx, cy) === 0 && !linked.length) return;
    removeItemsAndSetCell(linked, cx, cy, 0, t('cmd.erase'));
    return;
  }
  const targets = itemsInCell(cx, cy).filter((it) => eraserMatchesItem(mode, it));
  if (!targets.length) return;
  removeItemsAndSetCell(targets, cx, cy, lv.cell(cx, cy), t('cmd.delete'));
}

function updateEraserButtons() {
  const active = !!(state.tool && state.tool.kind === 'eraser');
  if (!active && isEraserMenuOpen()) closeEraserMenu();
  const mode = active ? normalizeEraserMode(state.eraserMode) : 'block';
  const option = active ? eraserOptionLabel(mode) : '';
  document.querySelectorAll('.eraser-btn').forEach((btn) => {
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('aria-expanded', isEraserMenuOpen() ? 'true' : 'false');
    if (active) {
      btn.title = t('btn.eraserModeTitle', { mode: option });
      btn.setAttribute('aria-label', `${t('btn.eraser')} · ${option}`);
    } else {
      btn.title = t('btn.eraserHint');
      btn.setAttribute('aria-label', t('btn.eraser'));
    }
  });
}

function toggleEraser(anchor) {
  closeViewMenu();
  if (state.pipeWizard) cancelPipeWizard(false);
  if (state.tool && state.tool.kind === 'eraser') {
    if (isEraserMenuOpen()) closeEraserMenu();
    else openEraserMenu(anchor || visibleEraserButton());
    return;
  }
  closeEraserMenu();
  if (state.deleteMode) { state.deleteMode = false; updateDeleteModeUI(); }
  state.toolBeforeEraser = state.tool;
  state.eraserMode = eraserModeForTool(state.tool);
  state.tool = { kind: 'eraser' };
  markToolSelected();
  updateEraserButtons();
  renderPalette();
  toast(t('toast.eraserOn', { mode: eraserOptionLabel(state.eraserMode) }));
  updateStatus();
  requestRender();
}

function pickAt(cx, cy) {
  if (state.pipeWizard) cancelPipeWizard(false);
  const list = itemsInCell(cx, cy);
  if (list.length) {
    const it = [...list].reverse().find((entry) => isValidPlaceableObject(entry.cat, entry.code));
    if (!it) {
      const onlyPipes = list.every((entry) => entry.cat === 4);
      toast(t(onlyPipes ? 'toast.pipeNoPick' : 'toast.legacyNoPlace'), true);
      return;
    }
    state.tool = { kind: 'object', cat: it.cat, code: it.code };
    if (it.cat === 1 && it.code === 42) {
      const b = readExtra(1, 42, it.extra).block;
      state.toolVariant['1-42'] = { ...(state.toolVariant['1-42'] || {}), block: isValidImitatorBlock(b) ? b : 1 };
    }
    if (it.cat === 2 && it.code === 25) {
      const bv = readExtra(2, 25, it.extra || '');
      state.toolVariant['2-25'] = {
        ...(state.toolVariant['2-25'] || {}),
        bridgeType: Math.max(0, Math.min(5, bv.bridgeType | 0)),
        bridgeStyle: Math.max(0, Math.min(18, bv.bridgeStyle | 0)),
      };
    }
    markToolSelected();
    if (it.cat === 2 && (it.code === 18 || it.code === 22 || it.code === 31) && !state.showSolid) setShowSolid(true);
    renderPalette();
      updateStatus(t('toast.pickedObj', { label: itemDisplayName(it.cat, it.code) }));
    closeDrawersOnMobile();
    return;
  }
  const id = state.level.cell(cx, cy);
  if (id > 0) {
    if (isImitatorMode()) {
      setImitatorBlock(id);
      updateStatus(t('imitator.picked', { id }));
      closeDrawersOnMobile();
      return;
    }
    state.tool = { kind: 'block', id };
    markToolSelected();
    renderPalette();
      updateStatus(t('toast.pickedBlock', { label: blockDisplayName(id) }));
    closeDrawersOnMobile();
  }
}


export {
  buildEraserMenu, closeEraserMenu, eraseAt, eraserMenuAnchorBtn, eraserOptionLabel, exitEraser,
  isEraserMenuOpen, openEraserMenu, pickAt, setEraserMode, syncEraserMenuExpanded, toggleEraser,
  updateEraserButtons, visibleEraserButton,
};
