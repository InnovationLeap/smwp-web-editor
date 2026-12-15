/*
 * view-status.js —— 视图缩放、缩放菜单与底部状态栏
 *
 * 适应窗口、缩放标签、视图菜单动作、底部状态模式判定与坐标换算。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureViewStatus(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { normalizeEraserMode } from './eraser.js';
import { getLang, t } from './i18n.js';
import { statusModeState } from './status.js';

let $, CELL, blockDisplayName, canvas, catLabel, changeToolVariant, closeEraserMenu, getVariantValue, itemDisplayName, requestRender, stage, state, variantBarLabel, variantOptionLabel, variantSpecsFor, zoomBy;

export function configureViewStatus(deps) {
  ({
    $, CELL, blockDisplayName, canvas, catLabel,
    changeToolVariant, closeEraserMenu, getVariantValue, itemDisplayName, requestRender,
    stage, state, variantBarLabel, variantOptionLabel, variantSpecsFor,
    zoomBy,
  } = deps);
}

function fitView() {
  const lv = state.level;
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!lv || w < 40 || h < 40) { state.fitPending = true; return; }
  const pad = 24;
  const scale = Math.min((w - pad) / Math.max(1, lv.width), (h - pad) / Math.max(1, lv.height), 2);
  const s = Math.max(0.05, scale);
  state.viewAnim = null;
  state.view = {
    x: (lv.width - (w / s)) / 2,
    y: (lv.height - (h / s)) / 2,
    scale: s,
  };
  state.fitPending = false;
  updateZoomLabel();
  requestRender();
}

function updateZoomLabel() {
  const text = `${Math.round(state.view.scale * 100)}%`;
  const label = $('#zoom-label');
  if (label) label.textContent = text;
  const statusZoom = $('#status-zoom');
  if (statusZoom) statusZoom.textContent = text;
  const menuZoom = $('#view-menu-zoom');
  if (menuZoom) menuZoom.textContent = text;
}

/* ---------- 视图与缩放菜单（移动端右下角按钮列移出的缩放/适应入口） ---------- */

function isViewMenuOpen() {
  const menu = $('#view-menu');
  return !!menu && !menu.classList.contains('hidden');
}

function syncViewMenuExpanded() {
  const trigger = $('#status-zoom');
  if (trigger) trigger.setAttribute('aria-expanded', isViewMenuOpen() ? 'true' : 'false');
}

function openViewMenu() {
  const menu = $('#view-menu');
  const backdrop = $('#view-menu-backdrop');
  if (!menu || !backdrop) return;
  closeEraserMenu();
  backdrop.classList.remove('hidden');
  menu.classList.remove('hidden');
  updateZoomLabel();
  syncViewMenuExpanded();
  const first = menu.querySelector('.view-menu-item');
  if (first && typeof first.focus === 'function') {
    try { first.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}

function closeViewMenu({ restoreFocus = false } = {}) {
  const menu = $('#view-menu');
  const backdrop = $('#view-menu-backdrop');
  if (backdrop) backdrop.classList.add('hidden');
  if (!menu || menu.classList.contains('hidden')) { syncViewMenuExpanded(); return; }
  const hadFocus = menu.contains(document.activeElement);
  menu.classList.add('hidden');
  syncViewMenuExpanded();
  if (restoreFocus || hadFocus) {
    const trigger = $('#status-zoom');
    if (trigger && typeof trigger.focus === 'function') {
      try { trigger.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }
}

function toggleViewMenu() {
  if (isViewMenuOpen()) closeViewMenu({ restoreFocus: true });
  else openViewMenu();
}

function runViewMenuAction(action) {
  if (action === 'zoomIn') zoomBy(1.25);
  else if (action === 'zoomOut') zoomBy(0.8);
  else if (action === 'fit') fitView();
  closeViewMenu();
}

/** 底部状态栏的模式标签：摆放 / 平移 / 选区（含匹配模式）/ 删除。 */
function currentStatusMode() {
  const mode = statusModeState({
    panMode: state.panMode,
    selectionActive: state.selection.active,
    selectionMode: state.selection.mode,
    deleteMode: state.deleteMode,
    fillMode: state.fillMode,
  });
  if (mode.key === 'select') return { key: mode.key, label: `${t('status.mode.select')} · ${mode.selectionMode}` };
  return { key: mode.key, label: t('status.mode.' + mode.key) };
}

/** 当前工具的类别与名称。 */
function currentToolStatus() {
  const tool = state.tool;
  if (!tool) return { cat: '', name: '' };
  if (tool.kind === 'block') return { cat: t('tab.terrain'), name: blockDisplayName(tool.id) };
  if (tool.kind === 'eraser') return { cat: '', name: t('eraser.option.' + normalizeEraserMode(state.eraserMode)) };
  if (tool.kind === 'pipe') return { cat: t('tab.mark'), name: t('recent.pipeName') };
  if (tool.kind === 'object') return { cat: catLabel(tool.cat), name: itemDisplayName(tool.cat, tool.code) };
  return { cat: '', name: '' };
}

let statusToolSig = '';

/** 底部状态栏左侧：当前工具 + 变体切换（与物品库上方的选择器共用同一份状态）。 */
function updateToolStatus() {
  const catEl = $('#tool-chip-cat');
  const nameEl = $('#tool-chip-name');
  const variantsEl = $('#tool-chip-variants');
  if (!catEl || !nameEl || !variantsEl) return;
  const tool = state.tool;
  const info = currentToolStatus();
  const specs = tool && tool.kind === 'object' ? variantSpecsFor(tool.cat, tool.code) : [];
  const sig = [
    getLang(), state.showCode ? '1' : '0',
    tool ? tool.kind : '',
    tool && tool.kind === 'object' ? `${tool.cat}:${tool.code}` : (tool && tool.id != null ? String(tool.id) : ''),
    tool && tool.kind === 'eraser' ? normalizeEraserMode(state.eraserMode) : '',
    specs.map((s) => s.key).join(','), info.cat, info.name,
  ].join('|');
  if (sig !== statusToolSig) {
    statusToolSig = sig;
    catEl.textContent = info.cat;
    catEl.classList.toggle('hidden', !info.cat);
    nameEl.textContent = info.name;
    variantsEl.innerHTML = '';
    for (const spec of specs) {
      const label = document.createElement('label');
      label.className = 'status-variant';
      const text = document.createElement('span');
      text.className = 'status-variant-label';
      text.textContent = variantBarLabel(spec);
      label.appendChild(text);
      const select = document.createElement('select');
      select.dataset.statusVariant = spec.key;
      select.setAttribute('aria-label', variantBarLabel(spec));
      for (let value = spec.min; value <= spec.max; value++) {
        const opt = document.createElement('option');
        opt.value = String(value);
        opt.textContent = variantOptionLabel(spec, value);
        select.appendChild(opt);
      }
      select.onchange = () => {
        if (!state.tool || state.tool.kind !== 'object') return;
        changeToolVariant(spec, Number(select.value));
      };
      label.appendChild(select);
      variantsEl.appendChild(label);
    }
  }
  if (specs.length && tool && tool.kind === 'object') {
    for (const select of variantsEl.querySelectorAll('select[data-status-variant]')) {
      const spec = specs.find((s) => s.key === select.dataset.statusVariant);
      if (!spec) continue;
      const value = String(getVariantValue(tool.cat, tool.code, spec));
      if (select.value !== value) select.value = value;
    }
  }
  const chip = $('#tool-chip');
  if (chip) chip.title = [t('status.currentTool'), info.cat, info.name].filter(Boolean).join(' · ');
}

function updateStatus(extra = '') {
  updateToolStatus();
  const lv = state.level;
  const fileEl = $('#status-file');
  if (fileEl) {
    const fileName = lv ? (state.fileName || 'untitled') : t('status.noLevel');
    fileEl.textContent = fileName;
    fileEl.title = fileName;
  }
  const dirtyEl = $('#status-dirty');
  if (dirtyEl) {
    const dirty = !!(lv && lv.dirty);
    dirtyEl.classList.toggle('hidden', !dirty);
    dirtyEl.textContent = dirty ? t('status.unsaved') : '';
    dirtyEl.title = dirty ? t('status.dirtyHint') : '';
  }
  const cellEl = $('#status-cell');
  if (cellEl) {
    const showCell = !!(lv && state.hoverActive && state.hover.cx >= 0 && state.hover.cy >= 0);
    cellEl.textContent = showCell ? t('status.cell', { cx: state.hover.cx, cy: state.hover.cy }) : '';
    cellEl.classList.toggle('hidden', !showCell);
  }
  const zoomEl = $('#status-zoom');
  if (zoomEl) {
    zoomEl.textContent = `${Math.round(state.view.scale * 100)}%`;
    zoomEl.title = t('status.zoomHint');
  }
  const modeEl = $('#status-mode');
  if (modeEl) {
    const mode = currentStatusMode();
    modeEl.textContent = mode.label;
    modeEl.dataset.mode = mode.key;
  }
  const msgEl = $('#status-msg');
  if (msgEl) {
    msgEl.textContent = extra || '';
    msgEl.title = extra || '';
  }
}

function cellAt(worldX, worldY) {
  return { cx: Math.floor(worldX / CELL), cy: Math.floor(worldY / CELL) };
}

function screenToWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: state.view.x + (clientX - rect.left) / state.view.scale,
    y: state.view.y + (clientY - rect.top) / state.view.scale,
  };
}

export {
  cellAt, closeViewMenu, currentStatusMode, currentToolStatus, fitView, isViewMenuOpen,
  openViewMenu, runViewMenuAction, screenToWorld, statusToolSig, syncViewMenuExpanded, toggleViewMenu,
  updateStatus, updateToolStatus, updateZoomLabel,
};
