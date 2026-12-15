/*
 * sidebar.js —— 侧栏抽屉、悬停伸缩与语言切换刷新
 *
 * 移动端抽屉、桌面端侧栏悬停/固定、侧栏按钮同步与语言切换后的界面刷新。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureSidebar(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { updateAccurateReadout } from './accurate-move.js';
import { renderCheck } from './check-pane.js';
import { t } from './i18n.js';
import { buildItemPane } from './item-pane.js';
import { renderPalette, renderRecentBar } from './palette.js';
import { renderPlaceWizardPanel } from './place-wizard.js';
import { detectMobilePlatform } from './platform.js';
import { updateSelectionUI } from './selection.js';
import { buildEditorPane, buildLevelPane } from './settings-panels.js';

let $, closeEraserMenu, closeViewMenu, requestRender, stage, state, toast, updateDeleteModeUI, updateDocumentTitle, updateEraserButtons, updateFillUI, updateGridUI, updateImitatorUI, updatePanModeUI, updateStatus, updateThemeButton, updateTouchPlaceModeUI;

export function configureSidebar(deps) {
  ({
    $, closeEraserMenu, closeViewMenu, requestRender, stage,
    state, toast, updateDeleteModeUI, updateDocumentTitle, updateEraserButtons,
    updateFillUI, updateGridUI, updateImitatorUI, updatePanModeUI, updateStatus,
    updateThemeButton, updateTouchPlaceModeUI,
  } = deps);
}

function closeDrawers() {
  document.body.classList.remove('panel-left', 'panel-right', 'panel-open');
  updateSidebarButtons();
}

function toggleDrawer(which) {
  const cls = `panel-${which}`;
  const open = document.body.classList.contains(cls);
  closeDrawers();
  if (!open) {
    document.body.classList.add(cls, 'panel-open');
    if (which === 'left') requestAnimationFrame(() => renderPalette());
  }
  updateSidebarButtons();
}

function closeDrawersOnMobile() {
  if (window.matchMedia && window.matchMedia('(max-width: 860px)').matches) closeDrawers();
}

/* ---------- 桌面端侧栏：悬停自动伸缩 / Pin 固定 ---------- */

const SIDEBAR_KEYS = { left: 'smwp.sidebar.left', right: 'smwp.sidebar.right' }; // 旧版显隐键，仅用于迁移
const SIDEBAR_PIN_KEYS = { left: 'smwp.sidebar.pin.left', right: 'smwp.sidebar.pin.right' };
const SIDEBAR_EDGE_ZONE = 14;
const SIDEBAR_HIDE_DELAY = 220;
const sidebarPeek = { left: false, right: false };
const sidebarHideTimers = { left: 0, right: 0 };
let sidebarPointer = null;
let sidebarWasMobile = false;

function isMobileLayout() {
  return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
}

/** 是否显示触摸摆放模式设置：窄屏布局或移动端 UA/触屏平台。 */
function isMobileTouchUi() {
  if (isMobileLayout()) return true;
  if (typeof navigator === 'undefined') return false;
  const uaData = navigator.userAgentData;
  return detectMobilePlatform({
    mobile: uaData && uaData.mobile,
    userAgent: navigator.userAgent || '',
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
}

function sidebarEl(side) {
  return $(side === 'left' ? '#left' : '#right');
}

function isSidebarPinned(side) {
  return document.body.classList.contains('pin-' + side);
}

function clearSidebarHideTimer(side) {
  if (sidebarHideTimers[side]) {
    clearTimeout(sidebarHideTimers[side]);
    sidebarHideTimers[side] = 0;
  }
}

function isPointerInsideSidebar(side) {
  if (!sidebarPointer) return false;
  const el = sidebarEl(side);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return sidebarPointer.x >= r.left - 10 && sidebarPointer.x <= r.right + 12
    && sidebarPointer.y >= r.top - 4 && sidebarPointer.y <= r.bottom + 8;
}

function isPointerNearSidebarEdge(side) {
  if (!sidebarPointer || sidebarPointer.y < 48) return false;
  return side === 'left'
    ? sidebarPointer.x <= SIDEBAR_EDGE_ZONE
    : sidebarPointer.x >= window.innerWidth - SIDEBAR_EDGE_ZONE;
}

function updateSidebarButtons() {
  const mobile = isMobileLayout();
  for (const side of ['left', 'right']) {
    const btn = $(side === 'left' ? '#btn-palette' : '#btn-props');
    if (!btn) continue;
    const pinned = !mobile && isSidebarPinned(side);
    const open = mobile
      ? document.body.classList.contains('panel-' + side)
      : (pinned || sidebarPeek[side]);
    const label = t(`sidebar.${pinned ? 'hide' : 'show'}${side === 'left' ? 'Left' : 'Right'}`);
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('active', open && (mobile || pinned));
  }
}

function updateSidebarPinButtons() {
  for (const side of ['left', 'right']) {
    const btn = $(side === 'left' ? '#pin-left' : '#pin-right');
    if (!btn) continue;
    const pinned = isSidebarPinned(side);
    const label = t(pinned
      ? (side === 'left' ? 'sidebar.unpinLeft' : 'sidebar.unpinRight')
      : (side === 'left' ? 'sidebar.pinLeft' : 'sidebar.pinRight'));
    btn.classList.toggle('active', pinned);
    btn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
}

/**
 * 侧栏展开/收起会改变 stage 左边界（左侧栏占布局列时）。
 * 这里补偿 view.x，使画布内容在屏幕上的位置保持不变，避免开合侧栏时画面瞬移。
 */
function compensateSidebarStageShift(beforeLeft) {
  if (!state.level) return;
  const dx = stage.getBoundingClientRect().left - beforeLeft;
  if (Math.abs(dx) > 0.5) state.view.x += dx / state.view.scale;
}

function revealSidebarPeek(side) {
  if (sidebarWasMobile || isSidebarPinned(side)) return;
  clearSidebarHideTimer(side);
  if (sidebarPeek[side]) return;
  const beforeLeft = stage.getBoundingClientRect().left;
  sidebarPeek[side] = true;
  document.body.classList.add('peek-' + side);
  compensateSidebarStageShift(beforeLeft);
  updateSidebarButtons();
  requestRender();
}

function scheduleSidebarHide(side) {
  if (sidebarWasMobile || isSidebarPinned(side) || !sidebarPeek[side]) return;
  if (sidebarHideTimers[side]) return;
  sidebarHideTimers[side] = setTimeout(() => {
    sidebarHideTimers[side] = 0;
    if (sidebarWasMobile || isSidebarPinned(side)) return;
    if (isPointerInsideSidebar(side) || isPointerNearSidebarEdge(side)) return;
    const beforeLeft = stage.getBoundingClientRect().left;
    sidebarPeek[side] = false;
    document.body.classList.remove('peek-' + side);
    compensateSidebarStageShift(beforeLeft);
    updateSidebarButtons();
    requestRender();
  }, SIDEBAR_HIDE_DELAY);
}

function hideAllSidebarPeeks() {
  const beforeLeft = stage.getBoundingClientRect().left;
  for (const side of ['left', 'right']) {
    clearSidebarHideTimer(side);
    sidebarPeek[side] = false;
    document.body.classList.remove('peek-' + side);
  }
  compensateSidebarStageShift(beforeLeft);
  updateSidebarButtons();
  requestRender();
}

function handleSidebarPointerMove(e) {
  if (e.pointerType === 'touch') return;
  sidebarPointer = { x: e.clientX, y: e.clientY };
  if (sidebarWasMobile || state.modalOpen) return;
  if (e.buttons) return; // 按住拖动时不触发自动伸缩，避免打断画布拖拽
  for (const side of ['left', 'right']) {
    if (isSidebarPinned(side)) { clearSidebarHideTimer(side); continue; }
    if (isPointerNearSidebarEdge(side) || isPointerInsideSidebar(side)) revealSidebarPeek(side);
    else scheduleSidebarHide(side);
  }
}

/**
 * 固定/取消固定侧栏（桌面端）。固定后常驻并占据布局列；
 * 取消固定时若鼠标仍在侧栏内则保持临时展开，移开后自动收起。
 * collapsed=true 表示由顶栏「物品库/属性」按钮主动收起，立即隐藏。
 */
function setSidebarPinned(side, pinned, { silent = false, collapsed = false } = {}) {
  const on = !!pinned;
  const beforeLeft = stage.getBoundingClientRect().left;
  clearSidebarHideTimer(side);
  document.body.classList.toggle('pin-' + side, on);
  if (on) {
    sidebarPeek[side] = false;
    document.body.classList.remove('peek-' + side);
  } else {
    const keepPeek = !collapsed && !sidebarWasMobile && isPointerInsideSidebar(side);
    sidebarPeek[side] = keepPeek;
    document.body.classList.toggle('peek-' + side, keepPeek);
  }
  compensateSidebarStageShift(beforeLeft);
  try { localStorage.setItem(SIDEBAR_PIN_KEYS[side], on ? '1' : '0'); } catch { /* ignore */ }
  updateSidebarButtons();
  updateSidebarPinButtons();
  requestAnimationFrame(() => {
    if (side === 'left') renderPalette();
    requestRender();
  });
  if (!silent) {
    if (on) toast(t(side === 'left' ? 'sidebar.pinnedLeft' : 'sidebar.pinnedRight'));
    else if (collapsed) toast(t(side === 'left' ? 'sidebar.collapsedLeft' : 'sidebar.collapsedRight'));
    else toast(t(side === 'left' ? 'sidebar.unpinnedLeft' : 'sidebar.unpinnedRight'));
  }
}

function toggleSidebarPin(side) {
  if (isMobileLayout()) return;
  setSidebarPinned(side, !isSidebarPinned(side));
}

function setSidebarVisible(side, visible) {
  if (isMobileLayout()) {
    if (visible) {
      closeDrawers();
      document.body.classList.add('panel-' + side, 'panel-open');
      if (side === 'left') requestAnimationFrame(() => renderPalette());
    } else {
      closeDrawers();
    }
    updateSidebarButtons();
    return;
  }
  setSidebarPinned(side, !!visible, { silent: true });
}

function toggleSidebar(side) {
  if (isMobileLayout()) {
    toggleDrawer(side);
    return;
  }
  const pinned = isSidebarPinned(side);
  setSidebarPinned(side, !pinned, { collapsed: pinned });
}

function initSidebarPrefs() {
  sidebarWasMobile = isMobileLayout();
  document.body.classList.remove('hide-left', 'hide-right', 'peek-left', 'peek-right');
  for (const side of ['left', 'right']) {
    let pinned = false;
    try {
      const saved = localStorage.getItem(SIDEBAR_PIN_KEYS[side]);
      if (saved === '1') pinned = true;
      else if (saved === '0') pinned = false;
      else pinned = localStorage.getItem(SIDEBAR_KEYS[side]) === '1'; // 旧版显式展开过 → 迁移为固定
    } catch { /* ignore */ }
    document.body.classList.toggle('pin-' + side, pinned);
  }
  updateSidebarButtons();
  updateSidebarPinButtons();
}

function onLangChange() {
  closeEraserMenu();
  closeViewMenu();
  updateDocumentTitle();
  updateSelectionUI();
  updateDeleteModeUI();
  updateImitatorUI();
  updateGridUI();
  updateFillUI();
  updateEraserButtons();
  updatePanModeUI();
  updateTouchPlaceModeUI();
  updateThemeButton();
  buildLevelPane();
  buildEditorPane();
  buildItemPane();
  renderCheck();
  renderPalette();
  renderRecentBar();
  renderPlaceWizardPanel();
  updateStatus();
  updateAccurateReadout();
  updateSidebarButtons();
  updateSidebarPinButtons();
  requestRender();
}

export {
  SIDEBAR_EDGE_ZONE, SIDEBAR_HIDE_DELAY, SIDEBAR_KEYS, SIDEBAR_PIN_KEYS, clearSidebarHideTimer, closeDrawers,
  closeDrawersOnMobile, compensateSidebarStageShift, handleSidebarPointerMove, hideAllSidebarPeeks, initSidebarPrefs, isMobileLayout,
  isMobileTouchUi, isPointerInsideSidebar, isPointerNearSidebarEdge, isSidebarPinned, onLangChange, revealSidebarPeek,
  scheduleSidebarHide, setSidebarPinned, setSidebarVisible, sidebarEl, sidebarHideTimers, sidebarPeek,
  sidebarPointer, sidebarWasMobile, toggleDrawer, toggleSidebar, toggleSidebarPin, updateSidebarButtons,
  updateSidebarPinButtons,
};
