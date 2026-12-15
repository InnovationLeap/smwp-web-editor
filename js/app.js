/*
 * app.js —— SMWP Web Editor 前端
 *
 * 数据模型见 level.js；图标/参数见 items.js；素材清单见 manifest.js（由 tools/build_manifest.py 生成）。
 */

import {
  Level, HEADER_FIELDS, CURRENT_VERSION,
  decodeLevelFile, encodeLevelFile, validateLevel, formatIssue, decodeCoord,
  blankLevelText, resizeLevel, isValidCoordValue, COORD_MIN, COORD_MAX,
  pipeEditorPos, pipeStoredY, sortedPassages,
} from './level.js';
import {
  paletteSlots, paletteBlockSlots, paletteIconScale, iconFor, itemName, codeLabel, toEditor, toStored, editorWysiwygShift, placementEditorPos,
  extraFields, readExtra, writeExtra, isValidPlaceableObject, isValidObjectPlacement, shouldShowImitatorToggle, storageLimitGuideLines, setObjectOffsetCorrection,
} from './items.js';
import { t, tMobile, setLang, getLang, initLang, applyStatic } from './i18n.js';
import {
  addHistoryEntry, listHistory, clearHistory, getHistoryEntry, pruneHistory,
  DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT,
} from './history.js';
import { FILL_MAX_CELLS, normalizeFillRect, floodFillCells, shouldShowFillTools } from './fill.js';
import { ERASER_MODES, normalizeEraserMode, eraserModeForTool, eraserMatchesItem } from './eraser.js';
import { placementConflict, canDeleteScenery, canDeleteMark, itemEditorCell } from './rules.js';
import { saveCustomMusicPack, loadCustomMusicPack, clearCustomMusicPack, orderCustomMusicFiles, isAudioFileName } from './music.js';
import { AUTOPAIR_GROUPS, autopairCheckFor, autopairChoiceValid, autopairPlan } from './autopair.js';
import { EXTRA_LIGHT_BITS, lightBitForItem, normalizeLightString, toggleLightBitInString, countLitBits } from './lighting.js';
import {
  KEY_ACTIONS, makeDefaultBindings, eventToBinding, bindingLabel, findBindingConflict,
  reservedReason, normalizeBindings, listBindingConflicts,
} from './keyconfig.js';
import { shouldCommitTouchIntent, isFineTouchPlacement, touchLoupeWorldSize } from './touch.js';
import {
  orbitFromCells, jumpHeightFromCells, wrapSpinSpeed, clampStepValue, petalRadiusAt,
  WIZARD_STEP_OPTIONS, normalizeWizardStep, firstStepMultiple, quantizeStepValue, stepRangeValue,
} from './stepwizard.js';
import { interpolateCubic, snapZoomScale } from './camera.js';
import { detectMobilePlatform } from './platform.js';
import { statusModeState } from './status.js';
import { RECENT_LIMIT, recentEntryKey, normalizeRecentState, recordRecentUsage, toggleRecentPin, recentEntryMatchesTool } from './recent.js';
import {
  bgDisplayName, configureMediaPickers, drawBackgroundThumb, openBackgroundPicker,
  openBgmPicker, toggleBgmPreviewPause,
} from './media-pickers.js';
import {
  WEATHER, WEATHER_RANGES, buildEditorPane, buildLevelPane,
  configureSettingsPanels, escapeHtml, getLightString, handleKeyCapture,
  loadKeyBindings, matchesKey, openResizeDialog, rangeControl,
  renderHistoryList, setSettingValue, settingLabel, syncLevelPane,
  toggleLightBit, updateLevelInfo,
} from './settings-panels.js';
import {
  applyAutopairAt, autopairDragTo, configureCanvasOverlays, currentAutopairCheck,
  drawHover, drawStorageLimitWarning, finishAutopairDrag, setCanvasOverlaysCanvasContext,
  syncAutopairUI, triggerStorageLimitWarning, updateScrollbars,
} from './canvas-overlays.js';
import {
  applyPipeEditorState, buildItemPane, configureItemPane, deleteItem,
  paramValueError, pipeEditorState, removeItemsAndSetCell, selectItem,
} from './item-pane.js';
import {
  cancelSelectionDrags, configureSelection, copySelection, cycleSelectionModeType,
  deleteSelection, drawSelectionOverlay, exitSelectionMode, hitSelectionContent,
  pasteClipboard, resetSelectionState, selectionPointerDown, selectionPointerMove,
  selectionPointerUp, setSelectionCanvasContext, toggleSelectionMode, updateSelectionUI,
} from './selection.js';
import {
  clearScenePreview, configureDialogs, openAutoscrollDialog, openAutoscrollPlaceDialog,
  openJumpHeightDialog, openSceneControlDialog, toggleScenePreview,
} from './dialogs.js';
import {
  configurePalette, loadRecentPrefs, recordRecentTool, renderPalette,
  renderPaletteKeepScroll, renderRecentBar, renderVariantBar, syncRecentBarHeight,
} from './palette.js';
import {
  cancelRegionDrag, configureRegionTools, drawRegionDragPreview, finishRegionDrag,
  openFluidPlaceDialog, placeFluidPoint, regionKindForTool, setRegionToolsCanvasContext,
  startRegionDrag,
} from './region-tools.js';
import {
  applyWaterDelta, configureWaterControls, finishWaterSession, openWaterDialog,
  waterKeyDelta,
} from './water-controls.js';
import {
  SCROLL_KEY_DIRS, applyScrollStep, configureNavigation, jumpCheckpoint,
} from './navigation.js';
import {
  adjustPlaceWizardWheel, cancelFlameWizard, cancelPlaceWizard, configurePlaceWizard,
  drawFlameWizardPreview, drawPlaceWizardPreview, finishPlaceWizard, handleFlameLeftClick,
  handleStepToolLeftClick, isStepToolCode, nowMs, placeWizardAnimated,
  renderPlaceWizardPanel, setPlaceWizardCanvasContext,
} from './place-wizard.js';
import {
  baseName, configureIo, confirmDiscard, downloadBytes,
  exportJson, isDirtyLevel, loadBytes, loadFromFile,
  requestNewLevel, requestOpenLevel, saveCurrent, saveLevel,
} from './io.js';
import {
  configureCheckPane, refreshCheck, renderCheck,
} from './check-pane.js';
import {
  beginItemDrag, cancelItemDrag, configureItemDrag, drawItemDragPreview,
  finishItemDrag, isEDragItem, setItemDragCanvasContext, updateItemDrag,
} from './item-drag.js';
import {
  applyBucketFill, cancelFillDrag, configureFillInteraction, finishFillRectDrag,
  startFillRect, updateFillRectDrag,
} from './fill-interaction.js';
import {
  configureInfoPreview, hideInfoPreview, itemsInCell, openInfoBrickDialog,
  rememberInfoBrickText, showInfoPreview, updateHoverInfoPreview,
} from './info-preview.js';
import {
  ARROW_DIRS, BIG_DIRS, CLICK_DEFER_MS, applyAccurateStep,
  beginAccurateMove, cancelPendingClick, configureAccurateMove, endAccurateMove,
  flushPendingClick, restoreItemState, scheduleClickEdit, snapshotItemState,
  updateAccurateHold, updateAccurateReadout,
} from './accurate-move.js';
import {
  initImageCache,
} from './image-cache.js';
import {
  adjustToolVariant, configureModes, currentImitatorBlock, isImitatorMode,
  isValidImitatorBlock, performMiddleClickAction, requestToggleDeleteMode, setAutosolid,
  setColorAssist, setFillMode, setImitatorBlock, setPanMode,
  syncAutosolidUI, syncColorAssistUI, toggleAutosolid, toggleFillMode,
  toggleImitatorMode, togglePanMode, updateDeleteModeUI, updateDocumentTitle,
  updateFillUI, updateImitatorUI, updatePanModeUI,
} from './modes.js';
import {
  cellAt, closeViewMenu, configureViewStatus, fitView,
  isViewMenuOpen, runViewMenuAction, screenToWorld, toggleViewMenu,
  updateStatus, updateZoomLabel,
} from './view-status.js';
import {
  closeEraserMenu, configureEraserUi, eraseAt, isEraserMenuOpen,
  pickAt, toggleEraser, updateEraserButtons,
} from './eraser-ui.js';
import {
  closeDrawers, closeDrawersOnMobile, configureSidebar, handleSidebarPointerMove,
  hideAllSidebarPeeks, initSidebarPrefs, isMobileLayout, isMobileTouchUi,
  isSidebarPinned, onLangChange, scheduleSidebarHide, setSidebarPinned,
  setSidebarVisible, sidebarPointer, sidebarWasMobile, toggleSidebar,
  toggleSidebarPin, updateSidebarButtons, updateSidebarPinButtons,
} from './sidebar.js';

/* 旧版 index.html 被缓存时可能加载到新版 app.js：关键新节点缺失会导致后续事件绑定中断。
 * 此时带时间戳强制重载一次，拿到与脚本匹配的页面；若仍缺失则继续执行（事件绑定均有空值保护）。 */
(function refreshIfStaleMarkup() {
  const required = ['btn-fill-rect', 'm-fill-rect', 'btn-fill-bucket', 'm-fill-bucket', 'eraser-menu', 'eraser-menu-backdrop', 'fill-badge', 'm-select', 'view-menu', 'view-menu-backdrop', 'sel-delete'];
  if (required.every((id) => document.getElementById(id))) return;
  try {
    const url = new URL(location.href);
    if (url.searchParams.get('__smwp_refresh') === '1') return;
    url.searchParams.set('__smwp_refresh', '1');
    url.searchParams.set('_', String(Date.now()));
    location.replace(url.toString());
  } catch { /* ignore */ }
})();

const $ = (sel, root = document) => root.querySelector(sel);
/** 静态按钮/输入框事件绑定；旧版 HTML 缺少新节点时跳过，避免一个空元素中断整个脚本。 */
function bindDomHandler(selector, prop, handler) {
  const el = $(selector);
  if (el) el[prop] = handler;
  return el;
}
const MANIFEST = window.SMWP_MANIFEST || { banks: {}, blockCells: {}, blockPages: [], names: {} };
const BANK_ORIGIN = (bank) => {
  const info = MANIFEST.banks && MANIFEST.banks[bank];
  return info && info.origin ? info.origin : [0, 0];
};
const SPRITE_BASE = new URL('assets/sprites/', document.baseURI).href;
const UI_FONT = '"Source Han Sans SC", "Source Han Sans CN", "思源黑体", "Noto Sans SC", "Microsoft YaHei", sans-serif';
// 编辑器视图属性文字：SMWP2 的白色字芯 + 深蓝描边。
// 蓝色取自 SMWP2 content/level/hud/level_title.tscn：
//   theme_override_colors/font_outline_color = Color(0.13725491, 0.13725491, 0.5176471, 1)
//   → RGB(35, 35, 132) = #232384（outline_size = 8，字芯由 HUD 主题保持白色 #ffffff）。
const PROP_TEXT_FILL = '#ffffff';
const PROP_TEXT_OUTLINE = '#232384';
const BG_BASE = new URL('assets/backgrounds/', document.baseURI).href;
const SHEET_URL = `${SPRITE_BASE}s_blocks_sheet/0.png`;
const CELL = 32;
const THEME_KEY = 'smwp.theme';
const TOUCH_PLACE_MODE_KEY = 'smwp.touchPlaceMode'; // 旧版持久化键，仅用于加载时清理
const RECENT_ITEMS_KEY = 'smwp.recentItems';
const RECENT_CELL = 32;

const catLabel = (cat) => t(`cat.${cat}`);
const fieldLabel = (key) => t(`field.${key}`);
const paramLabel = (f) => {
  const key = `xf.${f.key}`;
  const text = t(key);
  return text === key ? f.label : text;
};

let infoPreviewTimer = 0;
const state = {
  level: null,
  fileName: '',
  encoding: 'utf-8',
  gzipped: false,
  fileHandle: null,
  savedToFile: null,
  originalBytes: null,
  originalName: '',
  originalIsOld: false,
  backupDone: false,
  compressSave: true,
  historyLimit: DEFAULT_HISTORY_LIMIT,
  tool: { kind: 'block', id: 1 },
  toolBeforeEraser: null,
  eraserCell: null,
  eraserMode: 'block',
  fillMode: null,
  fillDrag: null,
  selected: null,
  view: { x: 0, y: 0, scale: 1 },
  hover: { cx: -1, cy: -1 },
  hoverActive: false,
  infoPreview: null,
  showGrid: true,
  levelFoldOpen: { weather: false, light: false },
  showIcons: true,
  showSolid: true,
  colorAssist: false,
  autosolid: false,
  showWater: true,
  objOffset: true,
  deleteMode: false,
  toolReadyAt: 0,
  toolVariant: {},
  recentItems: [],
  pinnedItems: [],
  lastBlockId: 1,
  scrollKeys: new Set(),
  waterKeys: new Set(),
  waterSession: null,
  waterCommitTimer: 0,
  cpIndex: -1,
  middleClick: null,
  eHeld: false,
  itemDrag: null,
  selection: {
    active: false,
    category: 'all',
    mode: 'any',
    rect: null,
    lastRect: null,
    items: [],
    blocks: [],
    copying: false,
    copyDrag: null,
    moveDrag: null,
    rectDrag: false,
  },
  clipboard: null,
  autopairChoice: 0,
  autopairDrag: null,
  keyBindings: {},
  keyCapture: null,
  keyStatus: null,
  modalOpen: false,
  pixelCanvas: false,
  showCode: false,
  showBackground: true,
  panoramaSolid: false,
  panoramaAutoscroll: false,
  exportMode: false,
  undo: [],
  redo: [],
  stroke: null,
  objectDrag: null,
  panning: null,
  viewAnim: null,
  spaceDown: false,
  panMode: false,
  touchPointers: new Map(),
  touchIntent: null,
  touchPlaceMode: 'slide',
  fineTouch: null,
  pinch: null,
  pendingClick: null,
  lastPointerDown: null,
  pointerDown: false,
  suppressClick: false,
  touchGestureSuppressed: false,
  mouseWorld: null,
  accurate: null,
  pipeWizard: null,
  regionDrag: null,
  storageLimitWarn: null,
  storageLimitHoverKey: '',
  flameWizard: null,
  placeWizard: null,
  placeWizardStep: 1,
  scenePreview: null,
  fluidPlace: { type: 0, target: 0, velocity: 1 },
  bgmAudio: null,
  bgmUrl: '',
  bgmPreviewId: null,
  bgmPreviewName: '',
  bgmStatusEl: null,
  bgmIdleText: '',
  customMusic: { pack: '', tracks: [] },
  bgAnim: { cloudDrift: 0, waterAlpha: 1, tick: 0, lastTs: 0, lastBid: -1 },
  needsRender: true,
};

const canvas = $('#canvas');
let ctx = canvas.getContext('2d');
const stage = $('#stage');
const toastEl = $('#toast');
const imgCache = new Map();

/* ------------------------------------------------------------------ */
/* 基础工具                                                            */
/* ------------------------------------------------------------------ */

let toastTimer = 0;
function toast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, isError ? 4200 : 2200);
}

function requestRender() { state.needsRender = true; }

/* ---------- 主题 ---------- */

function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function setTheme(theme, { persist = true } = {}) {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  state.colorKey = '';
  if (persist) {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
  }
  updateThemeButton();
  requestRender();
}

const SUN_ICON = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/></svg>';
const MOON_ICON = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>';

function updateThemeButton() {
  const box = $('#ed-dark');
  if (box) box.checked = currentTheme() === 'dark';
}

function initTheme() {
  let theme = '';
  try { theme = localStorage.getItem(THEME_KEY) || ''; } catch { /* ignore */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  setTheme(theme, { persist: false });
}

function toggleTheme() {
  setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

/* ---------- 画布分辨率 ---------- */

const PIXEL_CANVAS_KEY = 'smwp.pixelCanvas';
const DRAW_BG_KEY = 'smwp.showBackground';
const PANO_SOLID_KEY = 'smwp.panoramaSolid';
const PANO_AUTOSCROLL_KEY = 'smwp.panoramaAutoscroll';
const COMPRESS_SAVE_KEY = 'smwp.compressSave';
const HISTORY_LIMIT_KEY = 'smwp.historyLimit';
const SHOW_SOLID_KEY = 'smwp.showSolid';
const SHOW_GRID_KEY = 'smwp.showGrid';
const COLOR_ASSIST_KEY = 'smwp.colorAssist';
const AUTOSOLID_KEY = 'smwp.autosolid';
const SHOW_WATER_KEY = 'smwp.showWater';
const OBJECT_OFFSET_KEY = 'smwp.objectOffset';
const KEYBINDINGS_KEY = 'smwp.keybindings';
const PAN_MODE_KEY = 'smwp.panMode';
const WIZARD_STEP_KEY = 'smwp.wizardStep';
const INFO_BRICK_TEXT_KEY = 'smwp.infoBrickText';

function initRenderPrefs() {
  try {
    const v = localStorage.getItem(PIXEL_CANVAS_KEY);
    if (v != null) state.pixelCanvas = v === '1';
    const b = localStorage.getItem(DRAW_BG_KEY);
    if (b != null) state.showBackground = b !== '0';
    state.panoramaSolid = localStorage.getItem(PANO_SOLID_KEY) === '1';
    state.panoramaAutoscroll = localStorage.getItem(PANO_AUTOSCROLL_KEY) === '1';
    state.compressSave = localStorage.getItem(COMPRESS_SAVE_KEY) !== '0';
    state.showSolid = localStorage.getItem(SHOW_SOLID_KEY) !== '0';
    state.showGrid = localStorage.getItem(SHOW_GRID_KEY) !== '0';
    state.colorAssist = localStorage.getItem(COLOR_ASSIST_KEY) === '1';
    state.autosolid = localStorage.getItem(AUTOSOLID_KEY) === '1';
    state.showWater = localStorage.getItem(SHOW_WATER_KEY) !== '0';
    state.objOffset = localStorage.getItem(OBJECT_OFFSET_KEY) !== '0';
    try { localStorage.removeItem('smwp.autopair'); } catch { /* 旧版自动配对开关偏好已废弃 */ }
    state.panMode = localStorage.getItem(PAN_MODE_KEY) === '1';
    const ws = localStorage.getItem(WIZARD_STEP_KEY);
    if (ws != null) state.placeWizardStep = normalizeWizardStep(ws);
    loadKeyBindings();
    const hl = localStorage.getItem(HISTORY_LIMIT_KEY);
    if (hl != null && Number.isFinite(Number(hl))) state.historyLimit = Math.max(0, Math.min(MAX_HISTORY_LIMIT, Math.trunc(Number(hl))));
  } catch { /* ignore */ }
  syncShowSolidUI();
  syncColorAssistUI();
  syncAutosolidUI();
  updateGridUI();
  setObjectOffsetCorrection(state.objOffset);
}

function setObjOffset(on) {
  state.objOffset = !!on;
  setObjectOffsetCorrection(state.objOffset);
  try { localStorage.setItem(OBJECT_OFFSET_KEY, state.objOffset ? '1' : '0'); } catch { /* ignore */ }
  const box = $('#ed-objoffset');
  if (box) box.checked = state.objOffset;
  toast(t(state.objOffset ? 'toast.objOffsetOn' : 'toast.objOffsetOff'));
  buildItemPane();
  updateStatus();
  requestRender();
}

function setCompressSave(on) {
  state.compressSave = !!on;
  try { localStorage.setItem(COMPRESS_SAVE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  const box = $('#ed-compress');
  if (box) box.checked = state.compressSave;
}

async function setHistoryLimit(limit) {
  const n = Math.max(0, Math.min(MAX_HISTORY_LIMIT, Math.trunc(Number(limit) || 0)));
  state.historyLimit = n;
  try { localStorage.setItem(HISTORY_LIMIT_KEY, String(n)); } catch { /* ignore */ }
  const input = $('#ed-history-limit');
  if (input) input.value = String(n);
  try {
    const removed = await pruneHistory(n);
    if (removed > 0) toast(t('toast.historyPruned', { n: removed }));
    if (typeof renderHistoryList === 'function') renderHistoryList();
  } catch { /* ignore */ }
}

function setPanoramaOption(key, on) {
  const id = key === 'solid' ? 'ed-pano-solid' : 'ed-pano-autoscroll';
  if (key === 'solid') state.panoramaSolid = !!on;
  else if (key === 'autoscroll') state.panoramaAutoscroll = !!on;
  try { localStorage.setItem(key === 'solid' ? PANO_SOLID_KEY : PANO_AUTOSCROLL_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  const box = $(`#${id}`);
  if (box) box.checked = !!on;
}

function setDrawBackground(on) {
  state.showBackground = !!on;
  try { localStorage.setItem(DRAW_BG_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  const box = $('#ed-bg');
  if (box) box.checked = state.showBackground;
  requestRender();
}

function toggleDrawBackground() {
  setDrawBackground(!state.showBackground);
}

function setPixelCanvas(on) {
  state.pixelCanvas = !!on;
  try { localStorage.setItem(PIXEL_CANVAS_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  requestRender();
}

function syncShowSolidUI() {
  const top = $('#chk-solid');
  if (top) top.checked = state.showSolid;
  const ed = $('#ed-solid');
  if (ed) ed.checked = state.showSolid;
  const badge = $('#solid-badge');
  if (badge) badge.classList.toggle('hidden', state.showSolid);
}

function setShowSolid(on) {
  state.showSolid = !!on;
  try { localStorage.setItem(SHOW_SOLID_KEY, state.showSolid ? '1' : '0'); } catch { /* ignore */ }
  syncShowSolidUI();
  requestRender();
}

function updateGridUI() {
  const on = !!state.showGrid;
  const box = $('#ed-grid');
  if (box) box.checked = on;
}

function setShowGrid(on) {
  const next = !!on;
  const changed = state.showGrid !== next;
  state.showGrid = next;
  try { localStorage.setItem(SHOW_GRID_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  updateGridUI();
  requestRender();
  if (changed) toast(t(next ? 'toast.gridOn' : 'toast.gridOff'));
}

function setShowWater(on) {
  state.showWater = !!on;
  try { localStorage.setItem(SHOW_WATER_KEY, state.showWater ? '1' : '0'); } catch { /* ignore */ }
  const box = $('#ed-water');
  if (box) box.checked = state.showWater;
  requestRender();
}

function markToolSelected() {
  if (state.panMode) setPanMode(false, { quiet: true });
  state.toolReadyAt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 260;
  state.flameWizard = null;
  if (state.placeWizard) cancelPlaceWizard(false);
  if (state.regionDrag) cancelRegionDrag();
  if (state.selection.active) exitSelectionMode(false);
  if (state.fillMode && state.tool && state.tool.kind !== 'block') setFillMode(null, { quiet: true });
  if (state.tool && state.tool.kind === 'block') state.lastBlockId = state.tool.id;
  if (state.tool && state.tool.kind === 'object' && state.tool.cat === 1 && state.tool.code === 42) {
    if (!state.toolVariant['1-42'] || !isValidImitatorBlock(state.toolVariant['1-42'].block)) {
      state.toolVariant['1-42'] = { ...(state.toolVariant['1-42'] || {}), block: currentImitatorBlock() };
    }
  }
  updateImitatorUI();
  updateEraserButtons();
  updateFillUI();
  syncAutopairUI();
  state.storageLimitHoverKey = '';
  recordRecentTool();
  renderRecentBar();
}

const VARIANT_SPECS = {
  '0-17': [{ key: 'dir', labelKey: 'xf.dir', min: 0, max: 3, def: 0 }],
  '0-22': [{ key: 'dir', labelKey: 'xf.dir', min: 0, max: 3, def: 0 }],
  '0-37': [{ key: 'dir', labelKey: 'xf.dir', min: 0, max: 3, def: 0 }],
  '0-43': [{ key: 'shell', labelKey: 'xf.shell', min: 0, max: 11, def: 0 }],
  '0-49': [{ key: 'cycle', labelKey: 'xf.cycle', min: 0, max: 1, def: 0 }],
  '0-20': [{
    key: 'isPetal', labelKey: 'xf.isPetal', min: 0, max: 1, def: 0,
    set: (extra, val) => {
      const base = String(extra || '').padEnd(9, '0').slice(0, 9);
      if (!val) return base;
      const tail = String(extra || '').length >= 16 ? String(extra).slice(10, 16) : '200001';
      return base + '1' + tail.slice(0, 6);
    },
  }],
  '2-23': [{ key: 'halfOpen', labelKey: 'xf.halfOpen', min: 0, max: 1, def: 0 }],
  '2-25': [
    { key: 'bridgeStyle', labelKey: 'xf.bridgeStyle', min: 0, max: 18, def: 0 },
    { key: 'bridgeType', labelKey: 'xf.bridgeType', min: 0, max: 5, def: 0 },
  ],
  '2-27': [{ key: 'color', labelKey: 'xf.color', min: 0, max: 7, def: 0 }],
  '2-28': [{ key: 'color', labelKey: 'xf.color', min: 0, max: 7, def: 0 }],
  '2-29': [{ key: 'color', labelKey: 'xf.color', min: 0, max: 7, def: 0 }],
  '2-31': [{ key: 'solidType', labelKey: 'xf.solidType', min: 0, max: 2, def: 0 }],
  '2-32': [{ key: 'type', labelKey: 'xf.type', min: 0, max: 2, def: 0 }],
};

function variantSpecsFor(cat, code) {
  return VARIANT_SPECS[cat + '-' + code] || [];
}

function getVariantValue(cat, code, spec) {
  if (cat === 2 && code === 32 && spec.key === 'type') return state.fluidPlace.type;
  const store = state.toolVariant[cat + '-' + code];
  return store && store[spec.key] !== undefined ? store[spec.key] : (spec.def ?? 0);
}

function setVariantValue(cat, code, spec, value) {
  if (cat === 2 && code === 32 && spec.key === 'type') state.fluidPlace.type = value;
  const key = cat + '-' + code;
  if (!state.toolVariant[key]) state.toolVariant[key] = {};
  state.toolVariant[key][spec.key] = value;
}

/** 修改当前工具变体（物品库上方与底部状态栏共用），同步已选同编号物件。 */
function changeToolVariant(spec, value, { restoreFocus } = {}) {
  const tool = state.tool;
  if (!tool || tool.kind !== 'object') return;
  setVariantValue(tool.cat, tool.code, spec, value);
  if (state.selected && state.selected.cat === tool.cat && state.selected.code === tool.code) {
    applyVariantToSelected(spec, value);
  }
  toast(t('toast.variant', { label: variantBarLabel(spec), value: variantOptionLabel(spec, value) }));
  renderPaletteKeepScroll();
  renderRecentBar();
  updateStatus();
  if (restoreFocus) restoreFocus();
  requestRender();
}

function toolDefaultExtra(cat, code) {
  if (cat === 1 && code === 42) return writeExtra(1, 42, { block: currentImitatorBlock() }, '');
  if (cat === 0 && code === 35) return '096';
  if (cat === 0 && code === 20) return '096000001';
  if (cat === 0 && code === 39) return writeExtra(0, 39, { radius: 64, startAngle: 0, count: 12, rotation: 0 }, '');
  if (cat === 0 && code === 49) return '30';
  if (cat === 2 && code === 23) return '1000';
  if (cat === 2 && code === 25) return '000000';
  return '';
}

function buildToolExtra(cat, code) {
  let raw = toolDefaultExtra(cat, code);
  const specs = variantSpecsFor(cat, code);
  const store = state.toolVariant[cat + '-' + code];
  if (!store) return raw;
  const fields = extraFields(cat, code);
  // 先合并非滚轮变体字段（如 Q 弹窗给 23 设的 speed、35 的 jumph），再按滚轮变体覆盖
  for (const key of Object.keys(store)) {
    if (specs.some((s) => s.key === key)) continue;
    if (!fields.some((f) => f.key === key)) continue;
    const vals = { ...readExtra(cat, code, raw) };
    vals[key] = store[key];
    raw = writeExtra(cat, code, vals, raw);
  }
  for (const spec of specs) {
    if (store[spec.key] === undefined) continue;
    const val = store[spec.key];
    if (spec.set) {
      raw = spec.set(raw, val);
    } else if (fields.some((f) => f.key === spec.key)) {
      const vals = { ...readExtra(cat, code, raw) };
      vals[spec.key] = val;
      raw = writeExtra(cat, code, vals, raw);
    }
  }
  return raw;
}

/** 运输桥 25 当前工具类型（0..5）与样式（0..18；样式由滚轮/Q 修改） */
function currentBridgeType() {
  const store = state.toolVariant['2-25'];
  const n = store && store.bridgeType !== undefined ? Number(store.bridgeType) : 0;
  return Number.isFinite(n) ? Math.max(0, Math.min(5, n | 0)) : 0;
}

function currentBridgeStyle() {
  const store = state.toolVariant['2-25'];
  const n = store && store.bridgeStyle !== undefined ? Number(store.bridgeStyle) : 0;
  return Number.isFinite(n) ? Math.max(0, Math.min(18, n | 0)) : 0;
}

function variantLabel(spec) {
  const text = t(spec.labelKey || spec.key);
  return text === spec.labelKey ? (spec.key || '') : text;
}

function currentVariantValues(cat, code) {
  const out = {};
  for (const spec of variantSpecsFor(cat, code)) out[spec.key] = getVariantValue(cat, code, spec);
  return out;
}

function variantBarLabel(spec) {
  const key = 'xfb.' + spec.key;
  const text = t(key);
  return text === key ? variantLabel(spec) : text;
}

function variantOptionLabel(spec, value) {
  const key = 'xf.' + spec.key + value;
  const text = t(key);
  return text === key ? String(value) : text;
}

function applyVariantToSelected(spec, value) {
  const item = state.selected;
  if (!item) return;
  const oldExtra = item.extra || '';
  let nextExtra;
  if (spec.set) {
    nextExtra = spec.set(oldExtra, value);
  } else {
    const f = extraFields(item.cat, item.code).find((x) => x.key === spec.key);
    if (!f) return;
    const vals = { ...readExtra(item.cat, item.code, oldExtra) };
    vals[spec.key] = value;
    nextExtra = writeExtra(item.cat, item.code, vals, oldExtra);
  }
  if (nextExtra === oldExtra) return;
  item.extra = nextExtra;
  item.dirty = true;
  const label = variantLabel(spec);
  pushCommand(t('cmd.field', { label }),
    () => { item.extra = oldExtra; item.dirty = true; afterMutation(); if (state.selected === item) buildItemPane(); },
    () => { item.extra = nextExtra; item.dirty = true; afterMutation(); if (state.selected === item) buildItemPane(); });
  afterMutation();
  buildItemPane();
}



/* ---------- 代码显示 ---------- */

const SHOW_CODE_KEY = 'smwp.showCode';

function loadShowCodePref() {
  try {
    state.showCode = localStorage.getItem(SHOW_CODE_KEY) === '1';
  } catch { /* ignore */ }
}

function setShowCode(on) {
  state.showCode = !!on;
  try { localStorage.setItem(SHOW_CODE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  hideInfoPreview();
  renderPalette();
  renderRecentBar();
  buildItemPane();
  buildLevelPane();
  refreshCheck();
  updateImitatorUI();
  const solidBox = $('#ed-solid');
  const solidRow = solidBox && solidBox.closest ? solidBox.closest('label') : null;
  if (solidRow) solidRow.title = t(state.showCode ? 'editor.showSolidHint' : 'editor.showSolidHintNoCode');
  updateStatus();
}

/** 物品名称显示：关闭代码时只显示名称，开启时显示 名称（编号） */
function itemDisplayName(cat, code, withCode = state.showCode) {
  const name = itemName(cat, code);
  const label = codeLabel(cat, code);
  if (!name) return withCode ? label : t('item.noName');
  if (!withCode) return name;
  return getLang() === 'zh' ? `${name}（${label}）` : `${name} (${label})`;
}

function blockDisplayName(id, withCode = state.showCode) {
  const info = MANIFEST.blockCells[String(id)];
  const label = info && info.label;
  if (!label) return withCode ? String(id) : t('item.noName');
  if (!withCode) return label;
  return getLang() === 'zh' ? `${label}（${id}）` : `${label} (${id})`;
}

/** 画布后备分辨率：像素模式固定 1x（CSS 像素），否则按系统 DPI */
function canvasDpr() {
  return state.pixelCanvas ? 1 : Math.max(1, window.devicePixelRatio || 1);
}

/** 画布颜色取自 CSS 变量，切换主题后重新读取 */
function canvasColors() {
  const theme = currentTheme();
  if (state.colorKey === theme && state.colors) return state.colors;
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim();
  const colors = {
    bg: v('--canvas-bg') || '#0c0f14',
    floor: v('--canvas-floor') || '#171b22',
    grid: v('--canvas-grid') || 'rgba(255,255,255,.14)',
    room: v('--canvas-room') || 'rgba(91,212,122,.35)',
    unmapped: v('--canvas-unmapped') || '#7a2f57',
    block: v('--canvas-block') || '#3a4356',
    label: v('--canvas-label') || '#cbd6e6',
    accent: v('--accent') || '#5bd47a',
    plate: v('--canvas-plate') || 'rgba(0,0,0,.55)',
  };
  state.colorKey = theme;
  state.colors = colors;
  return colors;
}

function getImage(bank, frame) {
  if (frame == null || frame < 0) return null;
  const key = `${bank}/${frame}`;
  if (imgCache.has(key)) return imgCache.get(key);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => { img.ok = true; requestRender(); };
  img.onerror = () => { img.failed = true; };
  img.src = `${SPRITE_BASE}${bank}/${frame}.png`;
  imgCache.set(key, img);
  return img;
}

const bgCache = new Map();
function getBackgroundImage(name) {
  if (bgCache.has(name)) return bgCache.get(name);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => { img.ok = true; requestRender(); };
  img.onerror = () => { img.failed = true; };
  img.src = `${BG_BASE}${name}.png`;
  bgCache.set(name, img);
  return img;
}


/* ------------------------------------------------------------------ */
/* 撤销 / 重做                                                          */
/* ------------------------------------------------------------------ */

function pushCommand(label, undoFn, redoFn) {
  state.undo.push({ label, undoFn, redoFn });
  if (state.undo.length > 300) state.undo.shift();
  state.redo.length = 0;
  updateUndoButtons();
}

function undo() {
  const cmd = state.undo.pop();
  if (!cmd) { toast(t('toast.undoNothing')); return; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  cmd.undoFn();
  state.redo.push(cmd);
  updateUndoButtons();
  afterMutation();
  toast(t('toast.undo', { label: cmd.label || t('tab.level') }));
}

function redo() {
  const cmd = state.redo.pop();
  if (!cmd) { toast(t('toast.redoNothing')); return; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  cmd.redoFn();
  state.undo.push(cmd);
  updateUndoButtons();
  afterMutation();
  toast(t('toast.redo', { label: cmd.label || t('tab.level') }));
}

function updateUndoButtons() {
  $('#btn-undo').disabled = !state.undo.length;
  $('#btn-redo').disabled = !state.redo.length;
  const mUndo = $('#m-undo');
  const mRedo = $('#m-redo');
  if (mUndo) mUndo.disabled = !state.undo.length;
  if (mRedo) mRedo.disabled = !state.redo.length;
}

function afterMutation() {
  hideInfoPreview();
  state.level && (state.level.dirty = true);
  requestRender();
  refreshCheck();
  updateLevelInfo();
  updateStatus();
}

/* ------------------------------------------------------------------ */
/* 模态对话框                                                           */
/* ------------------------------------------------------------------ */

function ensureModalRoot() {
  let root = $('#modal');
  if (root) return root;
  root = document.createElement('div');
  root.id = 'modal';
  root.className = 'modal hidden';
  root.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true"><h3 id="modal-title"></h3><div id="modal-body"></div><div id="modal-actions" class="modal-actions"></div></div>';
  document.body.appendChild(root);
  return root;
}

/** 打开通用模态框；actions: [{label, kind, onClick}]（onClick 返回 false 时不自动关闭） */
function openModal({ title, body = '', actions = [], dismissible = true, onDismiss = null, wide = false } = {}) {
  hideInfoPreview();
  const root = ensureModalRoot();
  const card = root.querySelector('.modal-card');
  card.className = 'modal-card' + (wide ? ' wide' : '');
  const titleEl = root.querySelector('#modal-title');
  const bodyEl = root.querySelector('#modal-body');
  const actionsEl = root.querySelector('#modal-actions');
  titleEl.textContent = title || '';
  bodyEl.innerHTML = '';
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  actionsEl.innerHTML = '';
  let closed = false;
  const onKey = (e) => {
    if (e.key === 'Escape' && dismissible) {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    } else if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && actions.length) {
      const primary = actionsEl.querySelector('button.primary') || actionsEl.querySelector('button');
      if (primary) { e.preventDefault(); primary.click(); }
    }
  };
  const onBackdrop = (e) => { if (e.target === root && dismissible) dismiss(); };
  const close = (result) => {
    if (closed) return;
    closed = true;
    state.modalOpen = false;
    root.classList.add('hidden');
    document.removeEventListener('keydown', onKey, true);
    root.removeEventListener('mousedown', onBackdrop);
  };
  const dismiss = () => {
    if (closed) return;
    if (onDismiss) onDismiss();
    close();
  };
  for (const action of actions) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    if (action.kind === 'primary') btn.className = 'primary';
    if (action.kind === 'danger') btn.className = 'danger';
    if (action.id) btn.id = action.id;
    btn.onclick = () => {
      const ret = action.onClick ? action.onClick() : undefined;
      if (ret !== false) close();
    };
    actionsEl.appendChild(btn);
  }
  root.classList.remove('hidden');
  state.modalOpen = true;
  state.scrollKeys.clear();
  if (state.waterSession) finishWaterSession();
  root.addEventListener('mousedown', onBackdrop);
  document.addEventListener('keydown', onKey, true);
  const modal = { root, body: bodyEl, actions: actionsEl, close, dismiss };
  requestAnimationFrame(() => {
    const el = root.querySelector('input, select, textarea, button.primary, button');
    if (el) { try { el.focus(); } catch { /* ignore */ } }
  });
  return modal;
}

function openAboutDialog() {
  const body = document.createElement('div');
  body.className = 'about-body';
  const desc = document.createElement('p');
  desc.textContent = t('about.desc');
  body.appendChild(desc);
  const linkRow = document.createElement('p');
  linkRow.className = 'about-link';
  linkRow.appendChild(document.createTextNode(`${t('about.official')}：`));
  const link = document.createElement('a');
  link.href = 'https://smwp.marioforever.net/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'https://smwp.marioforever.net/';
  linkRow.appendChild(link);
  body.appendChild(linkRow);
  openModal({
    title: t('about.title'),
    body,
    actions: [{ label: t('ui.close'), kind: 'primary' }],
  });
}

function confirmModal(message, opts = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let modal = null;
    modal = openModal({
      title: opts.title || t('modal.confirm'),
      body: '<p class="modal-text">' + escapeHtml(message) + '</p>',
      actions: [
        { label: opts.cancelLabel || t('ui.cancel'), onClick: () => { finish(false); modal.close(); } },
        { label: opts.okLabel || t('ui.ok'), kind: opts.danger ? 'danger' : 'primary', onClick: () => { finish(true); modal.close(); } },
      ],
      onDismiss: () => finish(false),
    });
  });
}

/* ------------------------------------------------------------------ */
/* 全景图导出                                                           */
/* ------------------------------------------------------------------ */

const PANORAMA_MAX_SIDE = 16384;
const PANORAMA_MAX_AREA = 32_000_000;

function waitForImage(img) {
  if (!img) return Promise.resolve();
  if (img.ok || img.failed) return Promise.resolve();
  return new Promise((resolve) => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
  });
}

function panoramaScale(lv) {
  let s = 1;
  if (lv.width > PANORAMA_MAX_SIDE || lv.height > PANORAMA_MAX_SIDE) {
    s = Math.min(s, PANORAMA_MAX_SIDE / lv.width, PANORAMA_MAX_SIDE / lv.height);
  }
  const area = lv.width * lv.height * s * s;
  if (area > PANORAMA_MAX_AREA) s *= Math.sqrt(PANORAMA_MAX_AREA / area);
  return Math.max(0.01, Math.min(1, s));
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6000);
}

/* ------------------------------------------------------------------ */
/* 全景图渲染（绘制顺序与特殊物件参考在线 MW 全图生成器；素材全部来自 GM82 项目） */
/* ------------------------------------------------------------------ */

const PANORAMA_BG_COLOR = '#c1c1c1';

function panoNum(s, start = 0, len = 1) {
  return Number(String(s || '').substr(start, len)) || 0;
}

function panoClamp(v, min, max) {
  return Math.max(min, Math.min(max, Number(v) || 0));
}

/** 按当前 ctx 缩放画一张带 origin 的精灵（世界坐标）；x,y 是 GM 的 draw_sprite 落点 */
function drawPanoSprite(bank, frame, x, y, opts = {}) {
  const img = getImage(bank, frame);
  if (!img || !img.ok) return false;
  const [ox, oy] = BANK_ORIGIN(bank);
  const { alpha = 1, angle = 0, flipX = false, scaleX = 1, scaleY = 1 } = opts;
  const prev = ctx.globalAlpha;
  if (alpha !== 1) ctx.globalAlpha = prev * alpha;
  if (!angle && !flipX && scaleX === 1 && scaleY === 1) {
    ctx.drawImage(img, x - ox, y - oy);
  } else {
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.scale(flipX ? -scaleX : scaleX, scaleY);
    ctx.drawImage(img, -ox, -oy);
    ctx.restore();
  }
  ctx.globalAlpha = prev;
  return true;
}

function shellSprite(type) {
  switch (type) {
    case 0: return ['s_troopashell', 0];
    case 1: return ['s_troopashell', 1];
    case 2: return ['s_trooparedshell', 0];
    case 3: return ['s_trooparedshell', 1];
    case 4: return ['s_troopablueshell', 0];
    case 5: return ['s_troopablueshell', 3];
    case 6: return ['s_troopashellgold', 0];
    case 7: return ['s_troopashellgold', 1];
    case 8: return ['s_buzzyshell', 0];
    case 9: return ['s_buzzyshell', 1];
    case 10: return ['s_spinyshell', 0];
    case 11: return ['s_spinyshell', 1];
    default: return ['s_troopashell', 0];
  }
}

function drawPanoPlatform(x, y, type, style) {
  drawPanoSprite('s_platforms', panoClamp(style, 0, 18), x, y);
  drawPanoSprite('s_platformlabels', panoClamp(type, 0, 5), x, y);
}

function drawPanoScenery(item) {
  const code = sceneryDisplayCode(item);
  if (code >= 44 && code <= 46) {
    // 坦克轮子（旧档景物 44 + 类型）在 GM82 编辑器里用 s_tankwheel，原点 16,32
    drawPanoSprite('s_tankwheel', (code - 44) * 3, item.x + 16, item.y + 32);
    return;
  }
  drawPanoSprite('s_sceneriesbank', Math.max(0, code - 1), item.x, item.y);
}

function drawPanoImitator(item) {
  const blockId = Number((item.extra || '').slice(0, 3)) || 0;
  const info = MANIFEST.blockCells[String(blockId)];
  const sheet = getImage('s_blocks_sheet', 0);
  if (!info || !sheet || !sheet.ok) return;
  ctx.drawImage(sheet, info.x, info.y, 32, 32, item.x, item.y, 32, 32);
}

function drawPanoEnemyNormal(item) {
  const [ex, ey] = toEditor(0, item.code, item.x, item.y);
  // GM82 编辑器在 ObjOffset=YES 时对倒向食人花（7/9/45/47）的精灵额外下移
  const shiftY = state.objOffset ? editorWysiwygShift(0, item.code)[1] : 0;
  let drawY = ey + 32 + shiftY;
  drawPanoSprite('s_enemiesbank', Math.max(0, item.code - 1), ex + 16, drawY);
}

function drawPanoFishRegion(code, x, y, tailX, tailY, type) {
  const beginBank = code === 40 ? 's_swimfishbegin' : 's_flyfishbegin';
  const endBank = code === 40 ? 's_swimfishend' : 's_flyfishend';
  if (tailY < y) tailY = y;
  if (tailX >= x) {
    drawPanoSprite(beginBank, type, x, y);
    drawPanoSprite(endBank, type, tailX, tailY);
  } else {
    drawPanoSprite(beginBank, type, x + 31, y, { flipX: true });
    drawPanoSprite(endBank, type, tailX + 31, tailY, { flipX: true });
  }
  const rx1 = Math.min(x, tailX);
  const rx2 = Math.max(x, tailX) + 31;
  ctx.save();
  ctx.lineWidth = 1;
  if (type < 2) ctx.strokeStyle = 'rgb(173,16,0)';
  else ctx.strokeStyle = code === 40 ? 'rgb(40,173,0)' : 'rgb(0,85,173)';
  ctx.strokeRect(rx1, y, rx2 - rx1, tailY + 31 - y);
  ctx.restore();
  const labelFrame = code === 40 ? type : type + 3;
  drawPanoSprite('s_fishlabel', labelFrame, rx1, y - 16);
}

function drawPanoEnemy(item) {
  const ex = item.extra || '';
  const x = item.x;
  const y = item.y;
  const code = item.code;
  if (code === 49) {
    const dir = panoClamp(panoNum(ex, 0), 0, 3);
    const cycle = panoNum(ex, 1) ? 1 : 0;
    drawPanoSprite(cycle ? 's_flameguncycleb' : 's_flamegun', dir, x, y);
    return;
  }
  if (code === 17 || code === 22 || code === 37) {
    const dir = panoClamp(panoNum(ex, 0), 0, 3);
    if (code === 17) {
      const bank = ['s_groundpiranhaup', 's_groundpiranhadown', 's_groundpiranhaleft', 's_groundpiranharight'][dir];
      drawPanoSprite(bank, 2, x + 16, y + 16);
    } else if (code === 22) {
      drawPanoSprite(['s_spike', 's_spike2', 's_spike3', 's_spike4'][dir], 0, x, y);
    } else {
      drawPanoSprite(['s_mfc', 's_mfc2', 's_mfc3', 's_mfc4'][dir], 0, x, y);
    }
    return;
  }
  if (code === 20) {
    // 探照灯：核心 + 白色轨道圆 + 当前角度上的旋转球（s_roto）
    drawPanoSprite('s_enemiesbank', 19, x + 16, y + 32);
    const rad = panoNum(ex, 0, 3);
    const angle = panoNum(ex, 3, 3);
    const cx = x + 16;
    const cy = y + 16;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const a = (angle / 360) * Math.PI * 2;
    drawPanoSprite('s_roto', 0, cx + rad * Math.cos(a), cy - rad * Math.sin(a));
    return;
  }
  if (code === 39) {
    // 金飞龟：核心 + 轨道圆 + 多个 s_troopagoldfly 精灵
    drawPanoSprite('s_enemiesbank', 38, x + 16, y + 32);
    const rad = panoNum(ex, 0, 3);
    const angle = panoNum(ex, 3, 3);
    const count = Math.max(1, panoNum(ex, 6, 3));
    const cx = x + 16;
    const cy = y + 16;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const base = (angle / 360) * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = base + (Math.PI * 2 * i) / count;
      drawPanoSprite('s_troopagoldfly', 1, cx + rad * Math.cos(a), cy - rad * Math.sin(a));
    }
    return;
  }
  if (code === 40 || code === 41) {
    const tailX = decodeCoord(ex.slice(0, 4));
    const tailY = decodeCoord(ex.slice(4, 8));
    const type = panoClamp(panoNum(ex, 8), 0, 2);
    drawPanoFishRegion(code, x, y, tailX, tailY, type);
    return;
  }
  if (code === 43) {
    const type = parseInt(ex, 10) || 0;
    const [bank, frame] = shellSprite(type);
    drawPanoSprite(bank, frame, x + 16, y + 16);
    return;
  }
  if (code === 35) {
    drawPanoEnemyNormal(item);
    const jumph = panoNum(ex, 0, 3);
    if (jumph > 0) {
      const [exx, eyy] = toEditor(0, code, x, y);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(exx + 16, eyy);
      ctx.lineTo(exx + 16, eyy - jumph);
      ctx.stroke();
      ctx.restore();
      drawPanoSprite('s_enemiesbank', 34, exx + 16, eyy - jumph + 32, { alpha: 0.5 });
    }
    return;
  }
  drawPanoEnemyNormal(item);
}

function drawPanoFluidControl(item, lv) {
  const ex = item.extra || '';
  const x = item.x;
  const y = item.y;
  const target = decodeCoord(ex.slice(0, 4));
  const velocity = panoNum(ex, 4);
  const type = panoNum(ex, 5);
  const endX = decodeCoord(ex.slice(6, 10));
  const endY = decodeCoord(ex.slice(10, 14));
  const lava = lv.getSetting('lava', 0) ? 1 : 0;
  if (type < 2) {
    drawPanoSprite('s_waterchanger', type + 2 * lava, x, y);
  } else {
    drawPanoSprite('s_waterbegin', 0, x, y);
    if (endX > x && endY > y) {
      drawPanoSprite('s_waterend', 0, endX - 32, endY - 32);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgb(64,64,255)';
      ctx.strokeRect(x, y, endX - x, endY - y);
      ctx.restore();
    }
  }
  // 参考全图工具会在流体控制元件旁标注 目标高度,速度
  ctx.save();
  ctx.font = `bold 14px ${UI_FONT}`;
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = 'rgb(64,64,255)';
  ctx.strokeText(`${target}, ${velocity}`, x, y);
  ctx.fillText(`${target}, ${velocity}`, x, y);
  ctx.restore();
}

function drawPanoMarker(item, lv) {
  const ex = item.extra || '';
  const x = item.x;
  const y = item.y;
  const code = item.code;
  if (code >= 1 && code <= 16) {
    // 旧存档里的平台标记：style = code / 6，type = code % 6
    drawPanoPlatform(x, y, code % 6, Math.floor(code / 6));
    return;
  }
  switch (code) {
    case 21: drawPanoPlatform(x, y, 5, 2); break;
    case 17: drawPanoSprite('s_markersbank2', 0, x + 32, y + 32); break;
    case 18: if (state.panoramaSolid) drawPanoSprite('s_markersbank3', 0, x, y); break;
    case 19: drawPanoSprite('s_markersbank4', 0, x - 16, y - 32); break;
    case 20: drawPanoSprite('s_checkpoint', 0, x, y); break;
    case 22: if (state.panoramaSolid) drawPanoSprite('s_sealroof', 0, x, y); break;
    case 23: break; // 强制卷轴元件由 drawPanoAutoscroll 统一处理（带编号/连线/视口框）
    case 24: drawPanoSprite('s_onlyyou', 0, x, y); break;
    case 25: {
      const type = panoNum(ex, 0, 3);
      const style = panoNum(ex, 3, 3);
      drawPanoPlatform(x, y, type, style);
      break;
    }
    case 26: drawPanoSprite('s_pointblock5', 0, x, y); break;
    case 27: drawPanoSprite('s_pointblock6', panoClamp(panoNum(ex, 0), 0, 7), x, y); break;
    case 28: drawPanoSprite('s_yinyang', 2 * panoClamp(panoNum(ex, 0), 0, 7) + 1, x, y); break;
    case 29: drawPanoSprite('s_yinyang', 2 * panoClamp(panoNum(ex, 0), 0, 7), x, y); break;
    case 30: drawPanoSprite('s_ice', 0, x, y); break;
    case 31: if (state.panoramaSolid) drawPanoSprite('s_ledge', panoClamp(panoNum(ex, 0), 0, 2), x, y); break;
    case 32: drawPanoFluidControl(item, lv); break;
    case 33: break; // 场景控制元件在全图里没有可见图形（参考工具同样忽略）
    case 34: {
      const endX = decodeCoord(ex.slice(0, 4));
      const endY = decodeCoord(ex.slice(4, 8));
      if (endX > x && endY > y) {
        ctx.save();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgb(224,224,224)';
        ctx.strokeRect(x, y, endX - x, endY - y);
        ctx.restore();
      }
      break;
    }
    default: break;
  }
}

function drawPanoAutoscroll(lv) {
  if (!state.panoramaAutoscroll) return;
  let scrollIdx = 0;
  let last = null;
  for (const item of lv.items) {
    if (item.cat !== 2 || item.code !== 23) continue;
    const ex = item.extra || '';
    const x = item.x;
    const y = item.y;
    const speed = panoNum(ex, 0, 3);
    const frame = panoClamp(panoNum(ex, 3), 0, 1);
    if (last) {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(last.x + 16, last.y + 16);
      ctx.lineTo(x + 16, y + 16);
      ctx.stroke();
      ctx.restore();
    }
    drawPanoSprite('s_scrollcenter', frame, x, y);
    ctx.save();
    ctx.font = `bold 14px ${UI_FONT}`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'green';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.strokeText(String(speed / 100), x + 32, y + 32);
    ctx.fillText(String(speed / 100), x + 32, y + 32);
    ctx.textAlign = 'left';
    ctx.strokeText(String(scrollIdx), x, y + 13);
    ctx.fillText(String(scrollIdx), x, y + 13);
    ctx.strokeRect(x - 304, y - 224, 640, 480);
    ctx.restore();
    scrollIdx++;
    last = { x, y };
  }
}

function drawPanoPassages(lv) {
  const passPos = new Map();
  const exitPos = new Map();
  let passCount = 0;
  for (const item of lv.items) {
    if (item.cat !== 4) continue;
    const x = item.x;
    const y = item.y;
    const cy = item.dirIn === 1 ? y - 32 : y;
    const entranceKey = `${x},${cy}`;
    const en = (passPos.get(entranceKey) || 0) + 1;
    passPos.set(entranceKey, en);
    drawPanoSprite('s_enemiesblock2', 0, x, cy, { alpha: 0.5 });
    drawPipeDirArrow(x, cy, item.dirIn, 0.5);
    ctx.save();
    ctx.font = `bold 14px ${UI_FONT}`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = 'rgb(0,0,255)';
    ctx.textAlign = 'left';
    ctx.strokeText(String(passCount), x, cy + 16 * en);
    ctx.fillText(String(passCount), x, cy + 16 * en);
    ctx.restore();

    const exitKey = `${item.exitX},${item.exitY}`;
    const xn = (exitPos.get(exitKey) || 0) + 1;
    exitPos.set(exitKey, xn);
    drawPanoSprite('s_enemiesblock3', 0, item.exitX, item.exitY, { alpha: 0.5 });
    drawPipeDirArrow(item.exitX, item.exitY, item.dirOut, 0.5);
    ctx.save();
    ctx.font = `bold 14px ${UI_FONT}`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = 'rgb(255,0,0)';
    ctx.textAlign = 'right';
    ctx.strokeText(String(passCount), item.exitX + 64, item.exitY + 80 - 16 * xn);
    ctx.fillText(String(passCount), item.exitX + 64, item.exitY + 80 - 16 * xn);
    ctx.restore();
    passCount++;
  }
}

function drawPanoramaLevel(lv) {
  // 1) 模仿者（方块大表）与景物在主要方块下层
  for (const item of lv.items) if (item.cat === 1 && item.code === 42) drawPanoImitator(item);
  for (const item of lv.items) if (item.cat === 1 && item.code !== 42) drawPanoScenery(item);
  // 2) 主要方块
  drawTerrain(lv, 0, 0, lv.width, lv.height);
  // 3) 奖励
  for (const item of lv.items) {
    if (item.cat === 3) drawPanoSprite('s_edbonusbank', Math.max(0, item.code - 1), item.x, item.y);
  }
  // 4) 敌人（含特殊敌人）
  for (const item of lv.items) if (item.cat === 0) drawPanoEnemy(item);
  // 5) 实心/封顶/特殊实心（可选）
  if (state.panoramaSolid) {
    for (const item of lv.items) {
      if (item.cat === 2 && (item.code === 18 || item.code === 22 || item.code === 31)) drawPanoMarker(item, lv);
    }
  }
  // 6) 其余标记
  for (const item of lv.items) {
    if (item.cat !== 2) continue;
    if (item.code === 18 || item.code === 22 || item.code === 31) continue;
    drawPanoMarker(item, lv);
  }
  drawPanoAutoscroll(lv);
  // 7) 通道连接
  drawPanoPassages(lv);
  // 8) 生成器等没有专用图标的物件仍用占位图标，避免漏画
  for (const item of lv.items) {
    if (item.cat !== 6) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (!drawObjectIcon(item, ex, ey)) drawPlaceholder(item, ex, ey, 1);
  }
}

/** 收集全景图会用到的所有精灵帧（按需，避免预载整个素材库） */
function collectPanoramaImages(lv, add) {
  add('s_blocks_sheet', 0);
  add('s_block85', 0);
  for (const item of lv.items) {
    const { cat, code } = item;
    const ex = item.extra || '';
    if (cat === 1) {
      if (code === 42) add('s_blocks_sheet', 0);
      else if (code >= 44 && code <= 46) {
        const d = sceneryDisplayCode(item);
        add('s_tankwheel', (d - 44) * 3);
      } else add('s_sceneriesbank', Math.max(0, code - 1));
    } else if (cat === 3) {
      add('s_edbonusbank', Math.max(0, code - 1));
    } else if (cat === 0) {
      if (code === 49) {
        const dir = panoClamp(panoNum(ex, 0), 0, 3);
        add(panoNum(ex, 1) ? 's_flameguncycleb' : 's_flamegun', dir);
      } else if (code === 17) {
        const dir = panoClamp(panoNum(ex, 0), 0, 3);
        add(['s_groundpiranhaup', 's_groundpiranhadown', 's_groundpiranhaleft', 's_groundpiranharight'][dir], 2);
      } else if (code === 22) {
        const dir = panoClamp(panoNum(ex, 0), 0, 3);
        add(['s_spike', 's_spike2', 's_spike3', 's_spike4'][dir], 0);
      } else if (code === 37) {
        const dir = panoClamp(panoNum(ex, 0), 0, 3);
        add(['s_mfc', 's_mfc2', 's_mfc3', 's_mfc4'][dir], 0);
      } else if (code === 20) {
        add('s_enemiesbank', 19); add('s_roto', 0);
      } else if (code === 39) {
        add('s_enemiesbank', 38); add('s_troopagoldfly', 1);
      } else if (code === 40 || code === 41) {
        const type = panoClamp(panoNum(ex, 8), 0, 2);
        if (code === 40) { add('s_swimfishbegin', type); add('s_swimfishend', type); add('s_fishlabel', type); }
        else { add('s_flyfishbegin', type); add('s_flyfishend', type); add('s_fishlabel', type + 3); }
      } else if (code === 43) {
        const [bank, frame] = shellSprite(parseInt(ex, 10) || 0);
        add(bank, frame);
      } else if (code === 35) {
        add('s_enemiesbank', 34);
      } else {
        add('s_enemiesbank', Math.max(0, code - 1));
      }
      // 倒向食人花与普通敌人共用 enemiesbank 帧，已包含在上面
      if (code === 7 || code === 9 || code === 45 || code === 47) add('s_enemiesbank', Math.max(0, code - 1));
    } else if (cat === 2) {
      if (code >= 1 && code <= 16) {
        add('s_platforms', Math.floor(code / 6));
        add('s_platformlabels', code % 6);
      } else if (code === 21) {
        add('s_platforms', 2); add('s_platformlabels', 5);
      } else if (code === 17) add('s_markersbank2', 0);
      else if (code === 18) add('s_markersbank3', 0);
      else if (code === 19) add('s_markersbank4', 0);
      else if (code === 20) add('s_checkpoint', 0);
      else if (code === 22) add('s_sealroof', 0);
      else if (code === 23) { add('s_scrollcenter', 0); add('s_scrollcenter', 1); }
      else if (code === 24) add('s_onlyyou', 0);
      else if (code === 25) {
        add('s_platforms', panoClamp(panoNum(ex, 3, 3), 0, 18));
        add('s_platformlabels', panoClamp(panoNum(ex, 0, 3), 0, 5));
      } else if (code === 26) add('s_pointblock5', 0);
      else if (code === 27) add('s_pointblock6', panoClamp(panoNum(ex, 0), 0, 7));
      else if (code === 28) add('s_yinyang', 2 * panoClamp(panoNum(ex, 0), 0, 7) + 1);
      else if (code === 29) add('s_yinyang', 2 * panoClamp(panoNum(ex, 0), 0, 7));
      else if (code === 30) add('s_ice', 0);
      else if (code === 31) add('s_ledge', panoClamp(panoNum(ex, 0), 0, 2));
      else if (code === 32) {
        for (let i = 0; i < 4; i++) add('s_waterchanger', i);
        add('s_waterbegin', 0); add('s_waterend', 0);
      }
    } else if (cat === 4) {
      add('s_enemiesblock2', 0); add('s_enemiesblock3', 0); add('s_entrancedir', 0);
    } else if (cat === 6) {
      add('s_blocks_sheet', 0);
    }
  }
}

/** 渲染整关到离屏 canvas，返回 {canvas, scale, w, h}；失败时抛出 */
async function buildPanorama() {
  const lv = state.level;
  if (!lv) throw new Error('no level');
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); requestRender(); }
  const scale = panoramaScale(lv);
  const w = Math.max(1, Math.round(lv.width * scale));
  const h = Math.max(1, Math.round(lv.height * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const prevCtx = ctx;
  const prevView = state.view;
  const prevHover = state.hover;
  const prevHoverActive = state.hoverActive;
  const prevSelected = state.selected;
  const prevExport = state.exportMode;
  try {
    // 先把本关会用到的图全部等出来，避免没进入过视口的精灵/背景缺失
    const images = new Set();
    const addSprite = (bank, frame) => images.add(getImage(bank, frame));
    const rows = (MANIFEST.bgTable || {})[String(lv.header.background)] || (MANIFEST.bgTable || {})['1'] || [];
    if (state.showBackground) {
      for (const row of rows) images.add(getBackgroundImage(row.spr));
    }
    collectPanoramaImages(lv, addSprite);
    // 生成器占位图等回退绘制仍可能走 iconFor，一并预载
    for (const item of lv.items) {
      const code = sceneryDisplayCode(item);
      if (item.cat === 1 && code === 42) {
        images.add(getImage('s_blocks_sheet', 0));
      } else {
        const icon = iconFor(item.cat, code, { color: panoNum(item.extra || '', 0), assist: false });
        if (icon) images.add(getImage(icon.bank, icon.frame));
      }
    }
    await Promise.all([...images].filter(Boolean).map(waitForImage));

    ctx = out.getContext('2d');
    setCanvasOverlaysCanvasContext(ctx);
    setSelectionCanvasContext(ctx);
    setRegionToolsCanvasContext(ctx);
    setPlaceWizardCanvasContext(ctx);
    setItemDragCanvasContext(ctx);
    ctx.imageSmoothingEnabled = false;
    state.view = { x: 0, y: 0, scale };
    state.hover = { cx: -1, cy: -1 };
    state.hoverActive = false;
    state.selected = null;
    state.exportMode = true;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = PANORAMA_BG_COLOR;
    ctx.fillRect(0, 0, lv.width, lv.height);
    if (state.showBackground) drawBackground(lv, 0, 0, lv.width, lv.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, lv.width, lv.height);
    ctx.clip();
    drawPanoramaLevel(lv);
    ctx.restore();
    return { canvas: out, scale, w, h };
  } finally {
    ctx = prevCtx;
    setCanvasOverlaysCanvasContext(ctx);
    setSelectionCanvasContext(ctx);
    setRegionToolsCanvasContext(ctx);
    setPlaceWizardCanvasContext(ctx);
    setItemDragCanvasContext(ctx);
    state.view = prevView;
    state.hover = prevHover;
    state.hoverActive = prevHoverActive;
    state.selected = prevSelected;
    state.exportMode = prevExport;
    requestRender();
  }
}

async function exportPanorama(trigger) {
  if (!state.level) { toast(t('toast.noLevel'), true); return; }
  if (trigger) trigger.disabled = true;
  toast(t('toast.panoramaRendering'));
  try {
    const { canvas: out, scale, w, h } = await buildPanorama();
    const blob = await new Promise((resolve, reject) => {
      out.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
    });
    const name = `${baseName()}-panorama.png`;
    downloadBlob(name, blob);
    if (scale < 0.999) {
      toast(`${t('toast.panorama', { name, w, h })} · ${t('toast.panoramaScaled', { percent: Math.round(scale * 100) })}`);
    } else {
      toast(t('toast.panorama', { name, w, h }));
    }
  } catch (err) {
    console.error(err);
    toast(t('toast.panoramaFailed', { msg: err.message }), true);
  } finally {
    if (trigger) trigger.disabled = false;
  }
}




/* ------------------------------------------------------------------ */
/* 背景 / BGM 选择页                                                     */
/* ------------------------------------------------------------------ */

function commitHeaderValue(key, value) {
  const lv = state.level;
  if (!lv) return false;
  const old = lv.header[key];
  if (value === old) return false;
  if (!lv.setHeader(key, value)) {
    toast(t('toast.invalidNumber'), true);
    return false;
  }
  pushCommand(t('cmd.header', { label: fieldLabel(key) }),
    () => { lv.setHeader(key, old); afterMutation(); syncLevelPane(); },
    () => { lv.setHeader(key, value); afterMutation(); syncLevelPane(); });
  afterMutation();
  syncLevelPane();
  return true;
}




/* ------------------------------------------------------------------ */
/* 画布绘制                                                             */
/* ------------------------------------------------------------------ */

function resizeCanvas() {
  const dpr = canvasDpr();
  const w = Math.max(1, Math.floor(stage.clientWidth * dpr));
  const h = Math.max(1, Math.floor(stage.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    requestRender();
  }
}

function render() {
  resizeCanvas();
  const dpr = canvasDpr();
  const lv = state.level;
  const colors = canvasColors();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!lv) { updateScrollbars(); return; }

  const { x: vx, y: vy, scale } = state.view;
  const viewW = canvas.width / dpr / scale;
  const viewH = canvas.height / dpr / scale;

  // 平移量取整到设备像素，避免整幅画面落在半像素上发糊
  const tx = Math.round(-vx * scale * dpr);
  const ty = Math.round(-vy * scale * dpr);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, tx, ty);
  ctx.imageSmoothingEnabled = false;
  ctx.imageSmoothingQuality = 'low';

  // 关卡底板
  ctx.fillStyle = colors.floor;
  ctx.fillRect(0, 0, lv.width, lv.height);

  if (state.showBackground) drawBackground(lv, vx, vy, viewW, viewH);
  drawSceneryLayer(lv, vx, vy, viewW, viewH);
  drawTerrain(lv, vx, vy, viewW, viewH);
  if (state.showWater) drawWater(lv, vx, vy, viewW, viewH);
  if (state.showGrid) drawGrid(lv, vx, vy, viewW, viewH);
  drawCameraRegionLayer(lv, vx, vy, viewW, viewH);
  drawPipeOverlays(lv, vx, vy, viewW, viewH, 256);
  drawRegionOverlays(lv, vx, vy, viewW, viewH, 256);
  drawMainLayer(lv, vx, vy, viewW, viewH);
  drawParamOverlays(lv, vx, vy, viewW, viewH, 256);
  if (state.showSolid) drawSolidLayer(lv, vx, vy, viewW, viewH);
  drawSelectionHighlight(lv);
  drawAccurateHighlight();
  if (!state.selection.active) drawHover(lv);
  if (state.tool && state.tool.kind === 'pipe') drawPipeWizardPreview(lv);
  drawFlameWizardPreview(lv);
  drawPlaceWizardPreview(lv);
  drawItemDragPreview(lv);
  if (state.regionDrag) drawRegionDragPreview(lv);
  drawSelectionOverlay(lv);
  drawFillDragPreview(lv);
  drawStorageLimitWarning(lv, viewW, viewH);
  renderTouchLoupe();
  updateScrollbars();
}

function drawWater(lv, vx, vy, viewW, viewH) {
  const water = Number(lv.header.waterLevel) || 0;
  if (water >= lv.height) return;
  const lava = lv.getSetting('lava', 0) ? 1 : 0;
  const img = getImage(lava ? 's_biglava' : 's_water', 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, lv.width, lv.height);
  ctx.clip();
  if (img && img.ok && img.naturalWidth) {
    // 对齐 GM82 o_edmain.gml：按视图左缘每 640px 平铺 s_water / s_biglava 第 0 帧，y = water_level，alpha 0.4
    ctx.globalAlpha = 0.4;
    const tw = img.naturalWidth || 640;
    const th = img.naturalHeight || (lava ? 36 : 18);
    const tiles = Math.ceil(viewW / 640);
    for (let i = 0; i < tiles; i++) ctx.drawImage(img, vx + i * 640, water, tw, th);
    ctx.restore();
    return;
  }
  // 素材尚未加载/加载失败时的临时回退（旧版渐变 + 波纹）
  const top = Math.max(0, Math.min(lv.height, water));
  const grad = ctx.createLinearGradient(0, top, 0, lv.height);
  if (lava) {
    grad.addColorStop(0, 'rgba(255,96,32,0.42)');
    grad.addColorStop(1, 'rgba(160,24,8,0.55)');
  } else {
    grad.addColorStop(0, 'rgba(72,144,255,0.40)');
    grad.addColorStop(1, 'rgba(16,64,180,0.52)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, top, lv.width, lv.height - top);
  const phase = (state.bgAnim && state.bgAnim.tick ? state.bgAnim.tick : 0) * 0.08;
  ctx.strokeStyle = lava ? 'rgba(255,200,120,0.9)' : 'rgba(190,230,255,0.9)';
  ctx.lineWidth = Math.max(1 / state.view.scale, 1.2 / state.view.scale);
  ctx.beginPath();
  const x0 = Math.max(0, vx);
  const x1 = Math.min(lv.width, vx + viewW);
  let first = true;
  for (let x = x0; x <= x1; x += 4) {
    const y = top + Math.sin(x / 28 + phase) * 1.6;
    if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * 背景：按 background_table_init.gml 的图层表绘制。
 * 数据来自 MANIFEST.bgTable / MANIFEST.bgs，规则与 background_show.gml 一致：
 *   yMode 0=固定值 1=房间高-值 2=镜头y+值；xMode 0=固定 x（视差列当偏移）1=镜头x-视差项
 *   scale 0=原大 1=纵向×h/480 2=纵向×h 3=双向撑满 4=纵向×(h+480)/960
 * 编辑器里视差用 global.paralax3 ≈ 镜头x/10 的近似（o_edmain.gml 中 paralax3 累加 paralax2/10）。
 */
function drawBackground(lv, vx, vy, viewW, viewH) {
  const table = MANIFEST.bgTable || {};
  const bgId = Number(lv.header.background) || 1;
  const rows = table[String(bgId)] || table['1'];
  if (!rows || !rows.length) return;
  const fx = !state.exportMode && (bgId === 4 || bgId === 29);
  const cloudDrift = fx ? (state.bgAnim.cloudDrift || 0) : 0;
  const waterAlpha = fx ? (state.bgAnim.waterAlpha ?? 1) : 1;
  const sizes = MANIFEST.bgs || {};
  const camX = Math.max(0, Math.min(lv.width, vx));
  const camY = Math.max(0, Math.min(lv.height, vy));
  const parallax3 = camX / 10;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, lv.width, lv.height);
  ctx.clip();
  const sorted = [...rows].sort((a, b) => a.lay - b.lay);
  for (const r of sorted) {
    const size = sizes[r.spr];
    const img = getBackgroundImage(r.spr);
    if (!size || !img || !img.ok) continue;

    let xs = 1;
    let ys = 1;
    if (r.scale === 1) ys = lv.height / 480;
    else if (r.scale === 2) ys = lv.height;
    else if (r.scale === 3) { xs = lv.width; ys = lv.height; }
    else if (r.scale === 4) ys = (lv.height + 480) / 960;

    let y = r.yMode === 1 ? lv.height - r.yValue : r.yMode === 2 ? camY + r.yValue : r.yValue;
    // 背景 28 层 1 的 y 依赖自身缩放（background_show.gml 特判）
    if (r.spr === 'background_LM') y = lv.height - 320 * ys;
    const x = r.xMode === 0 ? r.k : camX - parallax3 * r.k + cloudDrift * (r.d || 0);

    const tw = size.w * xs;
    const th = size.h * ys;
    if (!(tw > 0) || !(th > 0)) continue;

    const layerAlpha = r.alpha === -1 ? waterAlpha : Math.max(0, Math.min(1, r.alpha));
    if (layerAlpha <= 0) continue;
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * layerAlpha;

    const startX = ((x % tw) + tw) % tw - tw;
    const right = vx + viewW + tw;
    if (r.vt) {
      const startY = ((y % th) + th) % th - th;
      const bottom = vy + viewH + th;
      for (let ty = startY; ty < bottom; ty += th) {
        if (ty + th < vy - th) continue;
        for (let tx = startX; tx < right; tx += tw) {
          if (tx + tw < vx - tw) continue;
          ctx.drawImage(img, tx, ty, tw, th);
        }
      }
    } else if (y + th >= vy && y <= vy + viewH) {
      for (let tx = startX; tx < right; tx += tw) {
        if (tx + tw < vx - tw) continue;
        ctx.drawImage(img, tx, y, tw, th);
      }
    }
    ctx.globalAlpha = prevAlpha;
  }
  ctx.restore();
}

/** VIEW-11：GM8 仅背景 4/29 有云漂移/随水位淡入淡出；逐帧更新，全景图导出时保持静态 */
function stepBackgroundAnimation(now) {
  const lv = state.level;
  if (!lv || state.exportMode || !state.showBackground) return false;
  const bid = Number(lv.header.background) || 1;
  const a = state.bgAnim;
  if (a.lastBid !== bid) {
    a.lastBid = bid;
    a.cloudDrift = 0;
    a.waterAlpha = 1;
    a.lastTs = now;
    return bid === 4 || bid === 29;
  }
  if (bid !== 4 && bid !== 29) return false;
  const dt = Math.min(64, Math.max(0, now - (a.lastTs || now)));
  if (dt <= 0) return false;
  a.lastTs = now;
  const frames = dt / (1000 / 60);
  a.cloudDrift += 0.2 * frames;
  const water = Number(lv.header.waterLevel) || 0;
  if (state.view.y + 100 > water) a.waterAlpha = Math.max(0, a.waterAlpha - 0.05 * frames);
  else if (state.view.y + 100 < water) a.waterAlpha = Math.min(1, a.waterAlpha + 0.05 * frames);
  a.tick += frames;
  return true;
}

/** 85 号（EDIT 界面网格砖）：在基础图块上叠画 GM82 的 s_block85（右下角 85）。 */
function drawBlock85Overlay(x, y) {
  const img = getImage('s_block85', 0);
  if (img && img.ok) ctx.drawImage(img, x, y, CELL, CELL);
}

function drawTerrain(lv, vx, vy, viewW, viewH) {
  const dim = !state.exportMode && isImitatorMode();
  if (dim) { ctx.save(); ctx.globalAlpha = 0.4; }
  const colors = canvasColors();
  const sheet = MANIFEST.blockCells;
  const sheetImg = getImage('s_blocks_sheet', 0);
  const ready = sheetImg && sheetImg.ok;
  const x0 = Math.max(0, Math.floor(vx / CELL));
  const y0 = Math.max(0, Math.floor(vy / CELL));
  const x1 = Math.min(lv.gridWidth, Math.ceil((vx + viewW) / CELL));
  const y1 = Math.min(lv.gridHeight, Math.ceil((vy + viewH) / CELL));
  for (let cy = y0; cy < y1; cy++) {
    const row = lv.grid[cy];
    if (!row) continue;
    for (let cx = x0; cx < x1; cx++) {
      const id = row[cx] | 0;
      if (!id) continue;
      const info = sheet[String(id)];
      if (ready && info) {
        ctx.drawImage(sheetImg, info.x, info.y, 32, 32, cx * CELL, cy * CELL, 32, 32);
        if (id === 85) drawBlock85Overlay(cx * CELL, cy * CELL);
      } else {
        ctx.fillStyle = info ? colors.block : colors.unmapped;
        ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
        if (state.view.scale >= 0.7) {
          ctx.fillStyle = colors.label;
          ctx.font = `10px ${UI_FONT}`;
          ctx.textAlign = 'center';
          ctx.fillText(String(id), cx * CELL + 16, cy * CELL + 20);
        }
      }
    }
  }
  if (dim) ctx.restore();
}

function drawGrid(lv, vx, vy, viewW, viewH) {
  const dim = !state.exportMode && isImitatorMode();
  if (dim) { ctx.save(); ctx.globalAlpha = 0.4; }
  const colors = canvasColors();
  // 低倍率下逐个 32px 格子画线会密到看不见；按屏幕上的单格尺寸合并成 2/4 格主网格，
  // 放大到单格 >= 8 CSS px 后恢复逐格网格。
  const cellCss = CELL * state.view.scale;
  const step = CELL * (cellCss < 4 ? 4 : cellCss < 8 ? 2 : 1);
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1 / state.view.scale;
  ctx.beginPath();
  const x0 = Math.max(0, Math.floor(vx / step) * step);
  const x1 = Math.min(lv.width, vx + viewW);
  for (let x = x0; x <= x1; x += step) {
    ctx.moveTo(x, Math.max(0, vy));
    ctx.lineTo(x, Math.min(lv.height, vy + viewH));
  }
  const y0 = Math.max(0, Math.floor(vy / step) * step);
  const y1 = Math.min(lv.height, vy + viewH);
  for (let y = y0; y <= y1; y += step) {
    ctx.moveTo(Math.max(0, vx), y);
    ctx.lineTo(Math.min(lv.width, vx + viewW), y);
  }
  ctx.stroke();

  ctx.strokeStyle = colors.room;
  ctx.lineWidth = 2 / state.view.scale;
  ctx.strokeRect(0, 0, lv.width, lv.height);
  if (dim) ctx.restore();
}

function isSolidMarker(item) {
  return item.cat === 2 && (item.code === 18 || item.code === 22 || item.code === 31);
}

function drawItemSprite(item, ex, ey) {
  if (!drawObjectIcon(item, ex, ey)) {
    drawPlaceholder(item, ex, ey, 1);
  }
}

/** GM8 层级：景物/模仿者(10) 在方块(9)与其余物件(6)之下；在绘制方块前调用 */
function drawSceneryLayer(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  for (const item of lv.items) {
    if (item.cat !== 1) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey);
  }
}

/** 主物件层：敌人(0) / 标记(2，不含动态置顶的 18/22/31) / 奖励(3) */
function drawMainLayer(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  for (const item of lv.items) {
    if (item.cat === 4 || item.cat === 1) continue;
    if (item.cat !== 0 && item.cat !== 2 && item.cat !== 3) continue;
    if (isSolidMarker(item)) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey);
  }
}

/** SOLID(18)/SEALER(22)/LEDGE(31) 动态 depth=-1000，置顶绘制 */
function drawSolidLayer(lv, vx, vy, viewW, viewH) {
  if (!state.showSolid) return;
  const margin = 256;
  for (const item of lv.items) {
    if (!isSolidMarker(item)) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey);
  }
}

/** 镜头控制元件（标记 34）的区域红框/终点图标（在物件图标下层绘制） */
function drawCameraRegionLayer(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  for (const item of lv.items) {
    const region = cameraRegion(item);
    if (!region) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    const rx1 = Math.max(ex + CELL, region.endX);
    const ry1 = Math.max(ey + CELL, region.endY);
    if (rx1 < vx - margin || ry1 < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawCameraRegion(ex, ey, region.endX, region.endY);
  }
}

function drawSelectionHighlight(lv) {
  const item = state.selected;
  if (!item) return;
  let ex, ey;
  if (item.cat === 4) { const p = pipeEditorPos(item); ex = p.x; ey = p.y; }
  else [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
  ctx.strokeStyle = canvasColors().accent;
  ctx.lineWidth = 2 / state.view.scale;
  ctx.setLineDash([6 / state.view.scale, 4 / state.view.scale]);
  ctx.strokeRect(Math.floor(ex / CELL) * CELL + 1, Math.floor(ey / CELL) * CELL + 1, CELL - 2, CELL - 2);
  ctx.setLineDash([]);
}

function drawAccurateHighlight() {
  if (!state.accurate || state.exportMode) return;
  const acc = state.accurate;
  let rect = null;
  if (acc.part === 'pipeExit') rect = { x: acc.item.exitX, y: acc.item.exitY };
  else if (acc.part === 'range') rect = regionHandleRect(acc.item);
  else if (acc.item.cat === 4) { const p = pipeEditorPos(acc.item); rect = { x: p.x, y: p.y }; }
  else { const [ex, ey] = toEditor(acc.item.cat, acc.item.code, acc.item.x, acc.item.y); rect = { x: ex, y: ey }; }
  if (!rect) return;
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 / state.view.scale;
  ctx.setLineDash([4 / state.view.scale, 3 / state.view.scale]);
  ctx.strokeRect(rect.x + 1.5, rect.y + 1.5, CELL - 3, CELL - 3);
  ctx.restore();
}

/** 鱼 / 流体控制区域的尾端手柄（编辑坐标；越界时按 GM8 o_range_end 规则夹取） */
function regionHandleRect(item) {
  if (!item) return null;
  if (item.cat === 0 && (item.code === 40 || item.code === 41)) {
    const v = readExtra(0, item.code, item.extra);
    return { x: v.tailX, y: Math.max(item.y, v.tailY), endX: v.tailX, endY: Math.max(item.y, v.tailY), kind: 'fish' };
  }
  if (item.cat === 2 && item.code === 34) {
    const v = readExtra(2, 34, item.extra);
    const endX = Math.max(item.x + 640, v.camEndX);
    const endY = Math.max(item.y + 480, v.camEndY);
    return { x: endX - CELL, y: endY - CELL, endX, endY, kind: 'camera' };
  }
  if (item.cat === 2 && item.code === 32) {
    const v = readExtra(2, 32, item.extra);
    if (v.type === 2) {
      const endX = Math.max(item.x + 32, v.areaEndX);
      const endY = Math.max(item.y + 32, v.areaEndY);
      return { x: endX - CELL, y: endY - CELL, endX, endY, kind: 'fluid' };
    }
  }
  return null;
}

function drawRegionOverlays(lv, vx, vy, viewW, viewH, margin) {
  const scale = state.view.scale;
  for (const item of lv.items) {
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    if (item.cat === 0 && (item.code === 40 || item.code === 41)) {
      const h = regionHandleRect(item);
      if (!h) continue;
      const style = readExtra(0, item.code, item.extra)[item.code === 40 ? 'swimType' : 'flyType'];
      const rx1 = Math.min(ex, h.endX);
      const rx2 = Math.max(ex, h.endX) + CELL;
      const ry1 = ey;
      const ry2 = Math.max(ey, h.endY) + CELL;
      ctx.save();
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = style < 2 ? 'rgb(173,16,0)' : item.code === 40 ? 'rgb(40,173,0)' : 'rgb(0,85,173)';
      ctx.strokeRect(rx1 + 0.5, ry1 + 0.5, rx2 - rx1 - 1, ry2 - ry1 - 1);
      ctx.restore();
      drawPanoSprite(item.code === 40 ? 's_swimfishend' : 's_flyfishend', style, h.endX, h.endY);
      drawPanoSprite('s_fishlabel', item.code === 40 ? style : style + 3, rx1, ry1 - 16);
    } else if (item.cat === 2 && item.code === 32) {
      const h = regionHandleRect(item);
      if (!h) continue;
      ctx.save();
      // GM82 o_edmarkerblock case 32：区域型先铺半透明蓝色区域
      ctx.fillStyle = 'rgba(0, 0, 255, 0.2)';
      ctx.fillRect(ex, ey, h.endX - ex, h.endY - ey);
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = 'rgb(64,64,255)';
      ctx.strokeRect(ex + 0.5, ey + 0.5, h.endX - ex - 1, h.endY - ey - 1);
      ctx.restore();
      drawPanoSprite('s_waterend', 0, h.endX - CELL, h.endY - CELL);
    }
  }
}

/** 通道连接（cat 4）：入口/出口方块 + 按 (x,y) 排序的配对编号（蓝=入口，红=出口） */
function drawPipeOverlays(lv, vx, vy, viewW, viewH, margin) {
  const pipes = sortedPassages(lv.items);
  if (!pipes.length) return;
  const enCount = new Map();
  const exCount = new Map();
  const entries = [];
  for (let i = 0; i < pipes.length; i++) {
    const it = pipes[i];
    const pos = pipeEditorPos(it);
    const exitX = Number(it.exitX) || 0;
    const exitY = Number(it.exitY) || 0;
    const ek = pos.x + ',' + pos.y;
    const en = (enCount.get(ek) || 0) + 1;
    enCount.set(ek, en);
    const xk = exitX + ',' + exitY;
    const xn = (exCount.get(xk) || 0) + 1;
    exCount.set(xk, xn);
    entries.push({ it, x: pos.x, y: pos.y, exitX, exitY, num: i, en, xn });
  }
  for (const e of entries) {
    const entIn = e.x >= vx - margin && e.x <= vx + viewW + margin && e.y >= vy - margin && e.y <= vy + viewH + margin;
    const exitIn = e.exitX >= vx - margin && e.exitX <= vx + viewW + margin && e.exitY >= vy - margin && e.exitY <= vy + viewH + margin;
    if (!entIn && !exitIn) continue;
    drawPanoSprite('s_enemiesblock2', 0, e.x, e.y, { alpha: 0.5 });
    drawPanoSprite('s_enemiesblock3', 0, e.exitX, e.exitY, { alpha: 0.5 });
    // 方向箭头：入口/出口标记的 64x64 中心为轴，按文件里的方向 0右/1上/2左/3下旋转
    drawPipeDirArrow(e.x, e.y, e.it.dirIn, 0.5);
    drawPipeDirArrow(e.exitX, e.exitY, e.it.dirOut, 0.5);
    ctx.save();
    ctx.font = `bold 14px ${UI_FONT}`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgb(0,0,255)';
    ctx.strokeText(String(e.num), e.x, e.y + 16 * e.en);
    ctx.fillText(String(e.num), e.x, e.y + 16 * e.en);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgb(255,0,0)';
    ctx.strokeText(String(e.num), e.exitX + 64, e.exitY + 80 - 16 * e.xn);
    ctx.fillText(String(e.num), e.exitX + 64, e.exitY + 80 - 16 * e.xn);
    ctx.restore();
  }
}

function pipesAtEntranceCell(lv, cx, cy) {
  return lv.items.filter((it) => {
    if (it.cat !== 4) return false;
    const p = pipeEditorPos(it);
    return Math.floor(p.x / CELL) === cx && Math.floor(p.y / CELL) === cy;
  });
}

function pipeAtCell(lv, cx, cy) {
  return sortedPassages(lv.items).find((it) => {
    const p = pipeEditorPos(it);
    const exitX = Number(it.exitX) || 0;
    const exitY = Number(it.exitY) || 0;
    return (Math.floor(p.x / CELL) === cx && Math.floor(p.y / CELL) === cy)
      || (Math.floor(exitX / CELL) === cx && Math.floor(exitY / CELL) === cy);
  }) || null;
}

function directionFromPoint(cellX, cellY, point) {
  if (!point) return 0;
  const dx = point.x - (cellX + 16);
  const dy = point.y - (cellY + 16);
  let angle = Math.atan2(-dy, dx) * 180 / Math.PI;
  if (angle < 0) angle += 360;
  return Math.round(angle / 90) % 4;
}

function drawDirArrow(x, y, dir, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x + 16, y + 16);
  ctx.rotate(-dir * Math.PI / 2);
  ctx.strokeStyle = '#4f8cff';
  ctx.fillStyle = '#4f8cff';
  ctx.lineWidth = 2.5 / state.view.scale;
  ctx.beginPath();
  ctx.moveTo(-9, 0);
  ctx.lineTo(7, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(3, -6);
  ctx.lineTo(3, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * GM82 水管入口/出口方向箭头：o_edpassage.gml 用 s_entrancedir（30x31，origin -32,15），
 * 在 64x64 标记中心（x+32,y+32）按 dir*90° 逆时针旋转绘制（alpha 0.5）。
 * 这里换算成 Canvas 的顺时针旋转角（取负）并沿用相同原点；缺图时退回手绘箭头。
 */
function drawPipeDirArrow(x, y, dir, alpha = 0.5) {
  const d = ((Math.trunc(Number(dir)) || 0) % 4 + 4) % 4;
  if (drawPanoSprite('s_entrancedir', 0, x + 32, y + 32, { angle: -d * Math.PI / 2, alpha })) return;
  drawDirArrow(x + 16, y + 16, d, alpha);
}

function drawPipeBlockGhost(x, y, bank, alpha) {
  if (!drawPanoSprite(bank, 0, x, y, { alpha })) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#6d7f52';
    ctx.fillRect(x, y, CELL, CELL);
    ctx.restore();
  }
}

function drawPipeWizardPreview(lv) {
  const wiz = state.pipeWizard;
  const { cx, cy } = state.hover;
  if (!wiz) {
    if (cx < 0 || cy < 0) return;
    drawPipeBlockGhost(cx * CELL, cy * CELL, 's_enemiesblock2', 0.5);
    return;
  }
  const ex = wiz.x;
  const ey = wiz.y;
  drawPipeBlockGhost(ex, ey, 's_enemiesblock2', 0.5);
  if (wiz.stage === 1) {
    const dir = directionFromPoint(ex, ey, state.mouseWorld);
    drawPipeDirArrow(ex, ey, dir, 1);
  } else if (wiz.stage === 2) {
    drawPipeDirArrow(ex, ey, wiz.dirIn, 0.5);
    if (cx >= 0 && cy >= 0) drawPipeBlockGhost(cx * CELL, cy * CELL, 's_enemiesblock3', 0.5);
  } else if (wiz.stage === 3) {
    drawPipeDirArrow(ex, ey, wiz.dirIn, 0.5);
    drawPipeBlockGhost(wiz.exitX, wiz.exitY, 's_enemiesblock3', 0.5);
    const dir = directionFromPoint(wiz.exitX, wiz.exitY, state.mouseWorld);
    drawPipeDirArrow(wiz.exitX, wiz.exitY, dir, 1);
  }
}

function cancelPipeWizard(showToast = true) {
  if (!state.pipeWizard) return;
  state.pipeWizard = null;
  if (showToast) toast(t('pipe.cancelled'));
  requestRender();
}

function handlePipeLeftClick(cx, cy) {
  const lv = state.level;
  const wiz = state.pipeWizard;
  if (!wiz) {
    if (pipesAtEntranceCell(lv, cx, cy).length) {
      toast(t('pipe.occupied'), true);
      return;
    }
    state.pipeWizard = { stage: 1, x: cx * CELL, y: cy * CELL, dirIn: 0, exitX: 0, exitY: 0, dirOut: 0 };
    toast(tMobile('pipe.stepDirIn'));
    requestRender();
    return;
  }
  if (wiz.stage === 1) {
    wiz.dirIn = directionFromPoint(wiz.x, wiz.y, state.mouseWorld);
    wiz.stage = 2;
    toast(t('pipe.stepExit'));
    requestRender();
    return;
  }
  if (wiz.stage === 2) {
    wiz.exitX = cx * CELL;
    wiz.exitY = cy * CELL;
    wiz.stage = 3;
    toast(tMobile('pipe.stepDirOut'));
    requestRender();
    return;
  }
  if (wiz.stage === 3) {
    wiz.dirOut = directionFromPoint(wiz.exitX, wiz.exitY, state.mouseWorld);
    completePipeWizard();
  }
}

function completePipeWizard() {
  const wiz = state.pipeWizard;
  if (!wiz) return;
  state.pipeWizard = null;
  const lv = state.level;
  const item = lv.addItem({
    cat: 4, code: null,
    x: wiz.x, y: pipeStoredY(wiz.y, wiz.dirIn),
    exitX: wiz.exitX, exitY: wiz.exitY,
    dirIn: wiz.dirIn, dirOut: wiz.dirOut,
    extra: '', raw: '', dirty: true,
  });
  pushCommand(t('cmd.placePipe'),
    () => { lv.removeItem(item); if (state.selected === item) state.selected = null; afterMutation(); },
    () => { lv.addItem(item); afterMutation(); });
  afterMutation();
  const idx = sortedPassages(lv.items).indexOf(item);
  toast(t('pipe.done', { n: idx }));
  updateStatus();
  requestRender();
}

/** 右键删除/取消（EDIT-05）：按当前工具类别执行 GM8 的删除规则与联动 */
function handleRightClick(cx, cy) {
  const lv = state.level;
  if (!lv) return;
  if (state.selection.active) {
    if (state.selection.copying || state.selection.copyDrag || state.selection.moveDrag || state.selection.rectDrag) {
      cancelSelectionDrags();
    } else {
      state.selection.items = [];
      state.selection.blocks = [];
      state.selection.lastRect = null;
      updateSelectionUI();
      requestRender();
    }
    return;
  }
  if (state.deleteMode) { deleteModeClear(cx, cy); return; }
  if (state.regionDrag && state.regionDrag.fine) { cancelRegionDrag(); return; }
  if (state.pipeWizard) { cancelPipeWizard(); return; }
  if (state.flameWizard) { cancelFlameWizard(); return; }
  if (state.placeWizard) { cancelPlaceWizard(); return; }
  if (state.accurate) endAccurateMove();
  const tool = state.tool;
  if (!tool || tool.kind === 'eraser') { eraseAt(cx, cy); return; }
  if (tool.kind === 'pipe') {
    const pipe = pipeAtCell(lv, cx, cy);
    if (pipe) deleteItem(pipe);
    return;
  }
  if (tool.kind === 'block') {
    const list = itemsInCell(cx, cy);
    const linked = list.filter((it) => it.cat === 2 && (it.code === 18 || it.code === 22));
    if (lv.cell(cx, cy) === 0 && !linked.length) return;
    removeItemsAndSetCell(linked, cx, cy, 0);
    return;
  }
  if (tool.kind === 'object') {
    const list = itemsInCell(cx, cy);
    const cat = tool.cat;
    const sel = tool.code;
    // 鱼/流体控制(type=2)/镜头控制：右键尾端手柄删除整块（GM8 的端点删除；命中可见手柄格）
    if ((cat === 0 && (sel === 40 || sel === 41)) || (cat === 2 && (sel === 32 || sel === 34))) {
      const tail = lv.items.find((it) => {
        if (it.cat !== cat || it.code !== sel) return false;
        const h = regionHandleRect(it);
        return !!h && Math.floor(h.x / CELL) === cx && Math.floor(h.y / CELL) === cy;
      });
      if (tail) { deleteItem(tail); return; }
    }
    let target = null;
    if (cat === 0) {
      const enemy = [...list].reverse().find((it) => it.cat === 0);
      if (enemy && !((enemy.code === 40 || enemy.code === 41) && enemy.code !== sel)) target = enemy;
    } else if (cat === 1) {
      target = [...list].reverse().find((it) => it.cat === 1 && canDeleteScenery(sel, it.code)) || null;
    } else if (cat === 2) {
      target = [...list].reverse().find((it) => it.cat === 2 && canDeleteMark(sel, it.code)) || null;
    } else if (cat === 3) {
      target = [...list].reverse().find((it) => it.cat === 3) || null;
    }
    if (target) deleteItem(target);
  }
}

/** EDIT-06 超级删除：清空格内方块与所有物件（含同格 SOLID/SEALER；通道编号实时重排） */
function deleteModeClear(cx, cy, label = null) {
  const lv = state.level;
  if (!lv) return;
  const list = itemsInCell(cx, cy);
  const oldCell = lv.cell(cx, cy);
  if (!list.length && oldCell === 0) return;
  removeItemsAndSetCell(list, cx, cy, 0, label || t('cmd.deleteMode'));
}

/** 镜头控制元件（标记 34）的终点坐标：extra = endX(4) + endY(4)，与起点同为存档坐标 */
function cameraRegion(item) {
  if (item.cat !== 2 || item.code !== 34) return null;
  const extra = item.extra || '';
  return { endX: decodeCoord(extra.slice(0, 4)), endY: decodeCoord(extra.slice(4, 8)) };
}

/** 复刻 o_edmarkerblock.gml case 34：s_cameraend 画在 (endX-32,endY-32)，红框 (x,y)-(endX-1,endY-1) */
function drawCameraRegion(ex, ey, endX, endY) {
  if (!(endX > ex && endY > ey)) return;
  const img = getImage('s_cameraend', 0);
  if (img && img.ok) {
    const [ox, oy] = BANK_ORIGIN('s_cameraend');
    ctx.drawImage(img, endX - CELL - ox, endY - CELL - oy);
  }
  ctx.save();
  ctx.strokeStyle = 'rgb(173,16,0)';
  const lw = 1.5 / state.view.scale;
  ctx.lineWidth = lw;
  ctx.strokeRect(ex + lw / 2, ey + lw / 2, endX - ex - lw, endY - ey - lw);
  ctx.restore();
}

/** 景物 44 是旧档「坦克轮子 + 类型」写法：载入时按第 12 位转成 44/45/46 */
function sceneryDisplayCode(item) {
  if (item.cat !== 1) return item.code;
  if (item.code === 44 && item.extra && item.extra.length) {
    return 44 + Math.max(0, Math.min(2, Number(item.extra[0]) || 0));
  }
  return item.code;
}

/** 参数类物件的编辑器画布叠加预览（编号/连线/视口框、跳跃高度线、金飞龟/探照灯轨道、场景联动线） */
function petalPreviewParams(vals) {
  let maxRadius = Math.max(0, Math.min(999, vals.maxRadius | 0));
  let radiusSpeed = Math.trunc(Number(vals.radiusSpeed) || 0);
  if (maxRadius === 0) {
    // 最大半径 0 的花瓣在 GM82 里等同不摆动；对旧数据/未填完整的情况按默认 200 处理
    maxRadius = 200;
    if (radiusSpeed === 0) radiusSpeed = 1;
  }
  return { maxRadius, radiusSpeed };
}

/** 是否存在花瓣探照灯（需要持续重绘其半径变化/旋转预览）。 */
function hasAnimatedPetalSpotlight() {
  const lv = state.level;
  if (!lv) return false;
  for (const it of lv.items) {
    if (it.cat === 0 && it.code === 20 && readExtra(0, 20, it.extra || '').isPetal) return true;
  }
  return false;
}

/** 强制卷轴 640×480 视口框（颜色沿用 GM82 预览：半开放=橙，普通=绿） */
function drawScrollViewportFrame(cx, cy, halfOpen, scale) {
  const color = halfOpen ? 'rgb(255,150,0)' : 'rgb(60,210,90)';
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 / scale;
  ctx.setLineDash([8 / scale, 4 / scale]);
  ctx.strokeRect(cx - 320, cy - 240, 640, 480);
  ctx.setLineDash([]);
  ctx.strokeRect(cx - 319, cy - 239, 638, 478);
  ctx.restore();
}

function drawParamOverlays(lv, vx, vy, viewW, viewH, margin) {
  const scale = state.view.scale;
  const cull = (ex, ey) => ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin;
  const drawLabel = (text, x, y, color = '#ffffff', size = 12) => {
    ctx.save();
    ctx.font = `bold ${size / scale}px ${UI_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(3, size * 0.34) / scale;
    ctx.strokeStyle = PROP_TEXT_OUTLINE;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color || PROP_TEXT_FILL;
    ctx.fillText(text, x, y);
    ctx.restore();
  };
  // ---- 强制卷轴 23：编号、连线、速度、悬停/选中 640x480 视口框 ----
  const scrolls = lv.items.filter((it) => it.cat === 2 && it.code === 23);
  let prev = null;
  let prevVals = null;
  for (let i = 0; i < scrolls.length; i++) {
    const it = scrolls[i];
    const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    const vals = readExtra(2, 23, it.extra || '');
    if (prev) {
      const pv = prevVals || {};
      const [pex, pey] = toEditor(prev.cat, prev.code, prev.x, prev.y);
      ctx.save();
      ctx.strokeStyle = pv.halfOpen ? 'rgb(255,150,0)' : 'rgb(60,210,90)';
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      ctx.moveTo(pex + 16, pey + 16);
      ctx.lineTo(ex + 16, ey + 16);
      ctx.stroke();
      ctx.restore();
    }
    if (!cull(ex, ey)) {
      drawLabel(String(i), ex + 3, ey + 11, PROP_TEXT_FILL, 13);
      const speedText = String(Math.round((vals.speed / 100) * 100) / 100);
      drawLabel(speedText, ex + 32, ey + 42, PROP_TEXT_FILL, 11);
      const hovered = state.hover.cx === Math.floor(ex / CELL) && state.hover.cy === Math.floor(ey / CELL);
      if (it === state.selected || hovered) {
        drawScrollViewportFrame(ex + 16, ey + 16, vals.halfOpen, scale);
      }
    }
    prev = it;
    prevVals = vals;
  }
  for (const item of lv.items) {
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (cull(ex, ey)) continue;
    // ---- 可调跳乌龟 35：高度线与落点 ----
    if (item.cat === 0 && item.code === 35) {
      const vals = readExtra(0, 35, item.extra || '');
      const jh = Math.max(0, Math.min(999, vals.jumph | 0));
      if (jh <= 0) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.85)';
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([5 / scale, 3 / scale]);
      ctx.beginPath();
      ctx.moveTo(ex + 16, ey);
      ctx.lineTo(ex + 16, ey - jh);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      // GM82 o_edenemyblock：设置高度后在目标高度画半透明蓝跳龟（本体精灵）
      drawPanoSprite('s_enemiesbank', 34, ex + 16, ey - jh + 32, { alpha: 0.5 });
      drawLabel(String(jh), ex + 20, ey - jh - 8, PROP_TEXT_FILL, 11);
      continue;
    }
    // ---- 金飞龟 39：轨道圆 + 多只飞龟预览 ----
    if (item.cat === 0 && item.code === 39) {
      const vals = readExtra(0, 39, item.extra || '');
      const rad = Math.max(0, Math.min(999, vals.radius | 0));
      const count = Math.max(1, Math.min(360, vals.count | 0));
      const cx = ex + 16;
      const cy = ey + 16;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,220,120,.75)';
      ctx.lineWidth = 1.5 / scale;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      const base = ((-vals.startAngle) / 360) * Math.PI * 2;
      const dirSign = vals.rotation ? -1 : 1;
      const shown = Math.min(count, 60);
      for (let i = 0; i < shown; i++) {
        const a = base + dirSign * ((Math.PI * 2 * i) / count);
        drawPanoSprite('s_troopagoldfly', 1, cx + rad * Math.cos(a), cy + rad * Math.sin(a));
      }
      drawLabel(t('goldfly.trackLabel', { count, radius: rad }), ex + 2, ey + 46, PROP_TEXT_FILL, 10);
      continue;
    }
    // ---- 探照灯 20：轨道圆 + 灯球；花瓣按半径变化速度往返并旋转（GM82 o_roto）----
    if (item.cat === 0 && item.code === 20) {
      const vals = readExtra(0, 20, item.extra || '');
      const rad = Math.max(0, Math.min(999, vals.radius | 0));
      const cx = ex + 16;
      const cy = ey + 16;
      const petal = !!vals.isPetal;
      const frames = (nowMs() / 1000) * 60;
      const pp = petal ? petalPreviewParams(vals) : { maxRadius: 0, radiusSpeed: 0 };
      const curRad = petal ? petalRadiusAt(rad, pp.maxRadius, pp.radiusSpeed, frames) : rad;
      const ballAngle = petal ? vals.startAngle + (Number(vals.radarSpeed) || 0) * frames : vals.startAngle;
      ctx.save();
      ctx.strokeStyle = petal ? 'rgba(255,180,80,.9)' : 'rgba(255,240,160,.8)';
      ctx.lineWidth = 1.5 / scale;
      ctx.beginPath();
      ctx.arc(cx, cy, curRad, 0, Math.PI * 2);
      ctx.stroke();
      if (petal) {
        const maxR = pp.maxRadius;
        ctx.setLineDash([6 / scale, 4 / scale]);
        ctx.strokeStyle = 'rgba(255,140,60,.7)';
        ctx.beginPath();
        ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
      const startRad = (ballAngle / 360) * Math.PI * 2;
      const ballX = cx + curRad * Math.cos(startRad);
      const ballY = cy - curRad * Math.sin(startRad);
      drawPanoSprite('s_roto', 0, ballX, ballY);
      drawLabel(petal ? t('spot.petalLabel', { radius: rad, speed: pp.radiusSpeed }) : t('spot.trackLabel', { radius: rad, speed: vals.radarSpeed }), ex + 2, ey + 46, PROP_TEXT_FILL, 10);
      continue;
    }
    // ---- 场景控制 33：联动红线 ----
    if (item.cat === 2 && item.code === 33) {
      const vals = readExtra(2, 33, item.extra || '');
      if (vals.linked) {
        ctx.save();
        ctx.strokeStyle = 'rgb(255,60,60)';
        ctx.lineWidth = 2 / scale;
        ctx.beginPath();
        ctx.moveTo(ex - 16, ey + 16);
        ctx.lineTo(ex + 16, ey + 16);
        ctx.stroke();
        ctx.restore();
      }
      continue;
    }
    // ---- 流体控制 32：三种类型都显示 目标高度 + 速度 参数标签 ----
    if (item.cat === 2 && item.code === 32) {
      const vals = readExtra(2, 32, item.extra || '');
      drawLabel(t('fluid.controlLabel', { target: vals.target, velocity: vals.velocity }), ex + 2, ey + 46, PROP_TEXT_FILL, 10);
    }
  }
}

function drawObjectIcon(item, ex, ey, alphaOverride) {
  if (!state.showIcons) return false;
  const code = sceneryDisplayCode(item);
  // 模仿者（景物 42）：按 extra 里的方块编号从大表取图，battle 里 s_sceneriesbank 该帧是全透明的
  if (item.cat === 1 && code === 42) {
    const blockId = Number((item.extra || '').slice(0, 3)) || 0;
    const info = MANIFEST.blockCells[String(blockId)];
    const sheet = getImage('s_blocks_sheet', 0);
    if (!info || !sheet || !sheet.ok) return false;
    const prev = ctx.globalAlpha;
    const defaultAlpha = isImitatorMode() ? 1 : 0.3;
    ctx.globalAlpha = prev * (alphaOverride ?? defaultAlpha);
    ctx.drawImage(sheet, info.x, info.y, 32, 32, ex, ey, 32, 32);
    ctx.globalAlpha = prev;
    return true;
  }
  // 喷火枪（49）：按方向取 s_flamegun 帧（0 上 / 1 下 / 2 左 / 3 右）
  if (item.cat === 0 && code === 49) {
    const vals = readExtra(0, 49, item.extra || '');
    const dir = Math.max(0, Math.min(3, vals.dir | 0));
    let img = getImage(vals.cycle ? 's_flameguncycleb' : 's_flamegun', dir);
    if (!img || !img.ok) img = getImage('s_flamegun', dir);
    if (!img || !img.ok) return false;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * (alphaOverride ?? 1);
    ctx.drawImage(img, ex, ey);
    ctx.globalAlpha = prev;
    return true;
  }
  // 强制卷轴（23）：halfOpen 决定 s_scrollcenter 白/橙帧
  if (item.cat === 2 && code === 23) {
    const vals = readExtra(2, 23, item.extra || '');
    const img = getImage('s_scrollcenter', vals.halfOpen ? 1 : 0);
    if (!img || !img.ok) return false;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * 0.45 * (alphaOverride ?? 1);
    ctx.drawImage(img, ex, ey);
    ctx.globalAlpha = prev;
    return true;
  }
  // 运输桥（25）：样式决定 s_platforms 帧，类型决定 s_platformlabels 箭头帧
  if (item.cat === 2 && code === 25) {
    const vals = readExtra(2, 25, item.extra || '');
    const style = Math.max(0, Math.min(18, vals.bridgeStyle | 0));
    const type = Math.max(0, Math.min(5, vals.bridgeType | 0));
    const img = getImage('s_platforms', style);
    if (!img || !img.ok) return false;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * (alphaOverride ?? 1);
    ctx.drawImage(img, ex, ey);
    const label = getImage('s_platformlabels', type);
    if (label && label.ok) ctx.drawImage(label, ex, ey);
    ctx.globalAlpha = prev;
    return true;
  }
  // 场景控制（33）：按 bgmChange/bgpChange 选 s_bgmchange 帧；无更改画深蓝方块
  if (item.cat === 2 && code === 33) {
    const vals = readExtra(2, 33, item.extra || '');
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * (alphaOverride ?? 1);
    if (vals.bgmChange || vals.bgpChange) {
      const frame = vals.bgmChange && vals.bgpChange ? 2 : (vals.bgmChange ? 0 : 1);
      const img = getImage('s_bgmchange', frame);
      if (img && img.ok) ctx.drawImage(img, ex, ey);
    } else {
      ctx.fillStyle = 'rgb(0,0,128)';
      ctx.fillRect(ex, ey, CELL, CELL);
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1;
      ctx.strokeRect(ex + 0.5, ey + 0.5, CELL - 1, CELL - 1);
    }
    if (vals.weatherChange) {
      const wi = getImage('s_weathericon', 0);
      if (wi && wi.ok) ctx.drawImage(wi, ex + 2, ey + 2, 14, 14);
    }
    ctx.globalAlpha = prev;
    return true;
  }
  const iconOpts = {
    color: (code === 27 || code === 28 || code === 29) ? (Number((item.extra || '')[0]) || 0) : 0,
    assist: state.colorAssist,
  };
  if (item.cat === 0) {
    if (code === 17 || code === 22 || code === 37) {
      iconOpts.dir = readExtra(0, code, item.extra || '').dir;
    } else if (code === 43) {
      iconOpts.shell = readExtra(0, 43, item.extra || '').shell;
    }
  }
  if (item.cat === 2 && code === 31) {
    iconOpts.solidType = readExtra(2, 31, item.extra || '').solidType;
  }
  if (item.cat === 2 && code === 32) {
    iconOpts.fluidType = readExtra(2, 32, item.extra || '').type;
    iconOpts.lava = state.level && state.level.getSetting('lava', 0) ? 1 : 0;
  }
  const icon = iconFor(item.cat, code, iconOpts);
  if (!icon) return false;
  const img = getImage(icon.bank, icon.frame);
  if (!img || !img.ok) return false;
  const [ox, oy] = BANK_ORIGIN(icon.bank);
  // ObjOffset=YES 时 GM82 画布对倒向食人花额外下移 18/19px（与放置预览、全景图一致）
  const [shiftX, shiftY] = state.objOffset ? editorWysiwygShift(item.cat, code) : [0, 0];
  const dx = ex + icon.ax - ox + shiftX;
  const dy = ey + icon.ay - oy + shiftY;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * (alphaOverride ?? icon.alpha ?? 1);
  ctx.drawImage(img, dx, dy);
  ctx.globalAlpha = prev;
  return true;
}

function drawPlaceholder(item, ex, ey, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = categoryColor(item.cat);
  ctx.fillRect(Math.floor(ex / CELL) * CELL + 2, Math.floor(ey / CELL) * CELL + 2, CELL - 4, CELL - 4);
  ctx.strokeStyle = 'rgba(0,0,0,.5)';
  ctx.lineWidth = 1 / state.view.scale;
  ctx.strokeRect(Math.floor(ex / CELL) * CELL + 2, Math.floor(ey / CELL) * CELL + 2, CELL - 4, CELL - 4);
  ctx.fillStyle = '#0d1016';
  ctx.font = `bold 10px ${UI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (state.showCode) ctx.fillText(codeLabel(item.cat, item.code), Math.floor(ex / CELL) * CELL + 16, Math.floor(ey / CELL) * CELL + 16);
  ctx.globalAlpha = 1;
}

function categoryColor(cat) {
  return { 0: '#b5563e', 1: '#3f7f6e', 2: '#4a5f9e', 3: '#9e8a3a', 4: '#5d6b3f', 6: '#7a4a8f' }[cat] || '#555';
}



function drawFillDragPreview(lv) {
  const drag = state.fillDrag;
  if (!drag || !lv) return;
  const rect = normalizeFillRect(drag.startCx, drag.startCy, drag.curCx, drag.curCy, lv.blockCols, lv.blockRows);
  if (!rect) return;
  const scale = state.view.scale;
  const accent = canvasColors().accent;
  const x = rect.x1 * CELL;
  const y = rect.y1 * CELL;
  const w = rect.width * CELL;
  const h = rect.height * CELL;
  ctx.save();
  ctx.fillStyle = 'rgba(91,212,122,.14)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5 / scale;
  ctx.setLineDash([5 / scale, 3 / scale]);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.restore();
}

function loop(now) {
  const tNow = typeof now === 'number' ? now : (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (state.accurate) updateAccurateHold(tNow);
  if (state.scrollKeys.size && !state.accurate && !state.modalOpen && !state.regionDrag && !state.panning) applyScrollStep();
  if (state.level && stepBackgroundAnimation(tNow)) requestRender();
  if (state.level && hasAnimatedPetalSpotlight()) requestRender();
  if (state.level && placeWizardAnimated(state.placeWizard)) requestRender();
  if (state.storageLimitWarn) {
    if (tNow >= state.storageLimitWarn.start + state.storageLimitWarn.duration) state.storageLimitWarn = null;
    requestRender();
  }
  if (state.viewAnim) {
    const anim = state.viewAnim;
    if (state.view.x !== anim.lastX || state.view.y !== anim.lastY || state.view.scale !== anim.lastScale) {
      // 用户或其他操作改了镜头：取消本次过渡，避免抢占新位置
      state.viewAnim = null;
    } else {
      const t = (tNow - anim.start) / anim.duration;
      if (t >= 1) {
        state.view.x = anim.toX;
        state.view.y = anim.toY;
        state.viewAnim = null;
      } else {
        const p = interpolateCubic({ x: anim.fromX, y: anim.fromY }, { x: anim.toX, y: anim.toY }, t);
        state.view.x = p.x;
        state.view.y = p.y;
        anim.lastX = p.x;
        anim.lastY = p.y;
      }
      requestRender();
    }
  }
  if (state.fitPending && stage.clientWidth > 40) fitView();
  if (state.needsRender) {
    state.needsRender = false;
    render();
  }
  requestAnimationFrame(loop);
}

/* ------------------------------------------------------------------ */
/* 交互                                                                 */
/* ------------------------------------------------------------------ */

function beginStroke(label = 'cmd.paint') {
  state.stroke = { kind: 'block', label, changes: new Map(), redo: new Map() };
}

function paintCell(cx, cy, id) {
  const lv = state.level;
  if (!lv || !lv.isBlockInside(cx, cy)) return false;
  const old = lv.cell(cx, cy);
  if (old === id) return false;
  const key = `${cx},${cy}`;
  if (!state.stroke.changes.has(key)) state.stroke.changes.set(key, old);
  state.stroke.redo.set(key, id);
  lv.setCell(cx, cy, id);
  requestRender();
  return true;
}

function endStroke() {
  const stroke = state.stroke;
  state.stroke = null;
  if (!stroke || !stroke.changes.size) return;
  const lv = state.level;
  const changes = [...stroke.changes.entries()];
  const redos = [...stroke.redo.entries()];
  const added = [];
  if (state.autosolid && state.tool && state.tool.kind === 'block' && state.tool.id > 0) {
    for (const [k, v] of redos) {
      if (!v) continue;
      const [cx, cy] = k.split(',').map(Number);
      const exists = lv.items.some((it) => {
        if (it.cat !== 2 || it.code !== 18) return false;
        const c = itemEditorCell(it);
        return c && c[0] === cx && c[1] === cy;
      });
      if (exists) continue;
      const [sx, sy] = toStored(2, 18, cx * CELL, cy * CELL);
      added.push(lv.addItem({ cat: 2, code: 18, x: sx, y: sy, extra: '', raw: '', dirty: true }));
    }
  }
  pushCommand(t(stroke.label || 'cmd.paint'),
    () => {
      for (const [k, v] of changes) { const [x, y] = k.split(',').map(Number); lv.setCell(x, y, v); }
      for (const it of added) { if (state.selected === it) state.selected = null; lv.removeItem(it); }
      afterMutation();
      if (added.length) buildItemPane();
    },
    () => {
      for (const it of added) { if (!lv.items.includes(it)) lv.addItem(it); }
      for (const [k, v] of redos) { const [x, y] = k.split(',').map(Number); lv.setCell(x, y, v); }
      afterMutation();
      if (added.length) buildItemPane();
    });
  afterMutation();
}

function placeObject(cat, code, cx, cy, opts = {}) {
  const lv = state.level;
  if (!isValidPlaceableObject(cat, code)) {
    toast(t('toast.placeInvalid'), true);
    return null;
  }
  if (cat === 2 && code === 22 && cy !== 0) {
    if (!opts.quiet) toast(t('toast.sealerTopOnly'), true);
    return null;
  }
  if (cat === 0 && code === 35 && cy === 0) {
    if (!opts.quiet) toast(t('toast.jumpturtleTopRow'), true);
    return null;
  }
  // ObjOffset=YES 时 6/7/8/9/23/44/45/46/47 按 GM82 吸附到最近的纵向网格线（由鼠标在格内的左右半决定）
  const [editorX, editorY] = placementEditorPos(cat, code, cx, cy, opts.mouseX, state.objOffset);
  const targetCx = Math.floor(editorX / CELL);
  const targetCy = Math.floor(editorY / CELL);
  const [sx, sy] = toStored(cat, code, editorX, editorY);
  if (!isValidCoordValue(sx) || !isValidCoordValue(sy)) {
    if (!opts.quiet) {
      triggerStorageLimitWarning(targetCx, targetCy, cat, code, editorX, editorY);
      toast(t('toast.placeCoordRange', { min: COORD_MIN, max: COORD_MAX }), true);
    }
    return null;
  }
  const conflict = placementConflict(lv.items, cat, code, targetCx, targetCy);
  if (conflict) {
    if (!opts.quiet) toast(t(conflict), true);
    return null;
  }
  if (cat === 2 && code === 26 && !opts.skipInfoPrompt) {
    if (!state.modalOpen) openInfoBrickDialog(cx, cy, { mouseX: opts.mouseX });
    return null;
  }
  // 强制卷轴元件 23：放置前弹出速度输入框（取消则不放置）
  if (cat === 2 && code === 23 && !opts.skipScrollPrompt) {
    if (!state.modalOpen) openAutoscrollPlaceDialog(cx, cy, opts);
    return null;
  }
  // 场景控制元件 33：放置前直接弹出参数配置表单（对应 GM8 放置时的四问向导）；取消则不放置
  if (cat === 2 && code === 33 && !opts.skipScenePrompt) {
    if (!state.modalOpen) {
      const pending = { cat, code, x: sx, y: sy, extra: opts.extra || '', raw: '', dirty: true };
      openSceneControlDialog(pending, {
        onCommit: (extra) => {
          placeObject(cat, code, cx, cy, { ...opts, extra, skipScenePrompt: true });
        },
      });
    }
    return null;
  }
  const item = lv.addItem({ cat, code, x: sx, y: sy, extra: opts.extra || '', raw: '', dirty: true });
  if (opts.batch) {
    opts.batch.items.push(item);
  } else {
    pushCommand(t('cmd.place'),
      () => { lv.removeItem(item); if (state.selected === item) state.selected = null; afterMutation(); },
      () => { lv.addItem(item); afterMutation(); });
  }
  afterMutation();
  return item;
}

/** 连续滑动放置物件：一次按下→拖动→抬起合并为一条撤销命令。 */
function beginObjectDrag(pointerId) {
  if (state.objectDrag && state.objectDrag.pointerId !== pointerId) finishObjectDrag();
  if (!state.objectDrag) state.objectDrag = { pointerId, items: [] };
  return state.objectDrag;
}

function finishObjectDrag() {
  const drag = state.objectDrag;
  state.objectDrag = null;
  if (!drag || !drag.items.length) return;
  const lv = state.level;
  if (!lv) return;
  const items = drag.items;
  pushCommand(items.length > 1 ? t('cmd.placeMany', { n: items.length }) : t('cmd.place'),
    () => {
      for (const item of items) lv.removeItem(item);
      if (state.selected && items.includes(state.selected)) state.selected = null;
      afterMutation();
    },
    () => {
      for (const item of items) if (!lv.items.includes(item)) lv.addItem(item);
      afterMutation();
    });
  afterMutation();
}

function pinchSnapshot() {
  const pts = [...state.touchPointers.values()];
  if (pts.length < 2) return null;
  const [a, b] = pts;
  const rect = canvas.getBoundingClientRect();
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  return {
    dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    cx,
    cy,
    scale: state.view.scale,
    worldX: state.view.x + (cx - rect.left) / state.view.scale,
    worldY: state.view.y + (cy - rect.top) / state.view.scale,
  };
}

/* ---------- 延迟落笔：给双击选中让路（FIX-10） ---------- */

function commitTouchIntent() {
  const intent = state.touchIntent;
  if (!intent) return false;
  state.touchIntent = null;
  if (!state.touchPointers.has(intent.pointerId) || state.touchPointers.size !== 1) return false;
  state.mouseWorld = { x: intent.world.x, y: intent.world.y };
  onCanvasPointerDown({
    pointerId: intent.pointerId,
    pointerType: 'touch',
    clientX: intent.x,
    clientY: intent.y,
    button: 0,
    altKey: intent.altKey,
    __touchReplay: true,
  });
  return true;
}

function isFineTouchModeActive(selectionMove = false) {
  return isFineTouchPlacement({
    mode: state.touchPlaceMode,
    tool: state.tool,
    panMode: state.panMode,
    selectionActive: state.selection.active,
    selectionMove,
    fillActive: !!state.fillMode,
  });
}

function loadTouchPlaceModePref() {
  // 精细摆放默认关闭：每次页面加载都从滑动摆放开始，不沿用上次会话的精细模式；
  // 同时清理旧版持久化的 key，避免旧设备继续被恢复为精细模式。
  state.touchPlaceMode = 'slide';
  try { localStorage.removeItem(TOUCH_PLACE_MODE_KEY); } catch { /* ignore */ }
  updateTouchPlaceModeUI();
}

function updateTouchPlaceModeUI() {
  const fine = state.touchPlaceMode === 'fine';
  const btn = $('#m-place-mode');
  if (btn) {
    btn.classList.toggle('active', fine);
    btn.setAttribute('aria-pressed', fine ? 'true' : 'false');
    const title = t(fine ? 'touch.mode.buttonFine' : 'touch.mode.buttonSlide');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  }
}

function setTouchPlaceMode(mode, { quiet = false } = {}) {
  const next = mode === 'fine' ? 'fine' : 'slide';
  if (state.touchPlaceMode === next) { updateTouchPlaceModeUI(); return; }
  state.touchPlaceMode = next;
  cancelFineTouchGesture({ suppress: true });
  updateTouchPlaceModeUI();
  if (!quiet) toast(t(next === 'fine' ? 'touch.mode.toastFine' : 'touch.mode.toastSlide'));
}

function toggleTouchPlaceMode() {
  setTouchPlaceMode(state.touchPlaceMode === 'fine' ? 'slide' : 'fine');
}

function clearFineTouch({ keepHover = false } = {}) {
  const had = !!state.fineTouch;
  state.fineTouch = null;
  const el = $('#touch-loupe');
  if (el) el.classList.add('hidden');
  if (had && !keepHover) {
    state.hover = { cx: -1, cy: -1 };
    state.hoverActive = false;
    state.mouseWorld = null;
    requestRender();
  }
}

function cancelFineTouchGesture({ suppress = false } = {}) {
  if (state.touchIntent && state.touchIntent.fine) {
    state.touchIntent = null;
    if (suppress) state.touchGestureSuppressed = true;
  }
  if (state.regionDrag && state.regionDrag.fine) cancelRegionDrag();
  clearFineTouch();
}

/** 精细摆放拖动时只更新目标位置与放大镜，不落子。 */
function syncFineTouchPointer(e) {
  const intent = state.touchIntent;
  if (!intent || !intent.fine) return;
  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  intent.x = e.clientX;
  intent.y = e.clientY;
  intent.cx = cx;
  intent.cy = cy;
  intent.world = { x: world.x, y: world.y };
  let hoverCx = cx;
  let hoverCy = cy;
  const region = state.regionDrag && state.regionDrag.fine ? state.regionDrag : null;
  if (region && state.level) {
    const lv = state.level;
    const tx = Math.min(Math.max(0, lv.cellsX - 1), Math.max(0, cx));
    const ty = Math.min(Math.max(0, lv.cellsY - 1), Math.max(0, cy));
    if (region.phase === 'head') {
      region.startCx = tx;
      region.startCy = ty;
      region.curCx = tx;
      region.curCy = ty;
    } else {
      region.curCx = tx;
      region.curCy = ty;
    }
    hoverCx = tx;
    hoverCy = ty;
  }
  state.mouseWorld = { x: world.x, y: world.y };
  state.hover = { cx: hoverCx, cy: hoverCy };
  state.hoverActive = true;
  if (state.fineTouch) {
    state.fineTouch.clientX = e.clientX;
    state.fineTouch.clientY = e.clientY;
  }
  requestRender();
}

/** 触摸放大镜：从主画布裁剪触点周围区域并叠加十字线与目标格。 */
function renderTouchLoupe() {
  const el = $('#touch-loupe');
  if (!el) return;
  if (!state.fineTouch || !state.level || !state.mouseWorld || !ctx) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  const cssSize = 128;
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const backing = Math.round(cssSize * dpr);
  if (el.width !== backing || el.height !== backing) {
    el.width = backing;
    el.height = backing;
  }
  const g = el.getContext('2d');
  if (!g) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#111';
  g.fillRect(0, 0, backing, backing);

  const mainDpr = canvasDpr();
  const scale = state.view.scale;
  const tx = Math.round(-state.view.x * scale * mainDpr);
  const ty = Math.round(-state.view.y * scale * mainDpr);
  const mainScale = scale * mainDpr;
  const worldSize = touchLoupeWorldSize({ scale, loupeSize: cssSize, cell: CELL });
  const srcSize = worldSize * mainScale;
  const centerX = state.mouseWorld.x * mainScale + tx;
  const centerY = state.mouseWorld.y * mainScale + ty;
  const sx = centerX - srcSize / 2;
  const sy = centerY - srcSize / 2;
  const x0 = Math.max(0, sx);
  const y0 = Math.max(0, sy);
  const x1 = Math.min(canvas.width, sx + srcSize);
  const y1 = Math.min(canvas.height, sy + srcSize);
  if (x1 > x0 && y1 > y0 && srcSize > 0) {
    const dx = ((x0 - sx) / srcSize) * backing;
    const dy = ((y0 - sy) / srcSize) * backing;
    const dw = ((x1 - x0) / srcSize) * backing;
    const dh = ((y1 - y0) / srcSize) * backing;
    g.imageSmoothingEnabled = false;
    g.imageSmoothingQuality = 'low';
    g.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, dx, dy, dw, dh);
  }

  const unit = backing / cssSize;
  const mid = backing / 2;
  g.lineCap = 'butt';
  g.strokeStyle = 'rgba(0,0,0,.85)';
  g.lineWidth = 3 * unit;
  g.beginPath();
  g.moveTo(mid, 0);
  g.lineTo(mid, backing);
  g.moveTo(0, mid);
  g.lineTo(backing, mid);
  g.stroke();
  g.strokeStyle = '#fff';
  g.lineWidth = Math.max(1, 1.25 * unit);
  g.beginPath();
  g.moveTo(mid, 0);
  g.lineTo(mid, backing);
  g.moveTo(0, mid);
  g.lineTo(backing, mid);
  g.stroke();

  if (state.hoverActive && state.hover && srcSize > 0) {
    const cellX = state.hover.cx * CELL * mainScale + tx;
    const cellY = state.hover.cy * CELL * mainScale + ty;
    const cellSide = CELL * mainScale;
    const lx = ((cellX - sx) / srcSize) * backing;
    const ly = ((cellY - sy) / srcSize) * backing;
    const ls = (cellSide / srcSize) * backing;
    g.strokeStyle = 'rgba(0,0,0,.85)';
    g.lineWidth = 3.5 * unit;
    g.strokeRect(lx, ly, ls, ls);
    g.strokeStyle = '#ffd84d';
    g.lineWidth = 2 * unit;
    g.strokeRect(lx, ly, ls, ls);
  }

  const sr = stage.getBoundingClientRect();
  const gap = 18;
  const fingerX = state.fineTouch.clientX - sr.left;
  const fingerY = state.fineTouch.clientY - sr.top;
  let left = fingerX - cssSize / 2;
  let top = fingerY - cssSize - gap;
  if (top < 8) top = fingerY + gap;
  left = Math.min(Math.max(8, left), Math.max(8, sr.width - cssSize - 8));
  top = Math.min(Math.max(8, top), Math.max(8, sr.height - cssSize - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function onCanvasPointerDown(e) {
  if (!state.level) return;
  if (e.pointerType === 'touch' && !e.__touchReplay) {
    if (state.touchPointers.size === 0) {
      state.touchGestureSuppressed = false;
      state.touchIntent = null;
    }
    state.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.touchPointers.size >= 2) {
      cancelPendingClick();
      cancelRegionDrag();
      finishObjectDrag();
      finishAutopairDrag();
      cancelFillDrag();
      cancelSelectionDrags();
      clearFineTouch();
      state.touchIntent = null;
      state.lastPointerDown = null;
      state.touchGestureSuppressed = true;
      state.pointerDown = false;
      state.pinch = pinchSnapshot();
      state.stroke = null;
      state.panning = null;
      return;
    }
    if (state.touchGestureSuppressed) return;
  }
  if (state.pinch) return;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }

  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  state.mouseWorld = { x: world.x, y: world.y };

  const panGesture = e.button === 1 || state.spaceDown || (e.button === 2 && e.altKey)
    || (state.panMode && (e.button === 0 || e.pointerType === 'touch'));
  if (panGesture) {
    if (state.panMode) {
      cancelPendingClick();
      state.lastPointerDown = null;
    }
    if (e.button === 1 && !state.spaceDown && !state.panMode) state.middleClick = { x: e.clientX, y: e.clientY, moved: false };
    if (e.button === 0 || e.pointerType === 'touch') state.pointerDown = true;
    state.panning = { x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y };
    canvas.classList.add('panning');
    return;
  }
  if (e.pointerType === 'touch' && !e.__touchReplay) {
    // 单指触碰先不落子：确认不是双指缩放后再执行
    const selectionMove = state.selection.active && hitSelectionContent(world);
    const fine = isFineTouchModeActive(selectionMove);
    state.touchIntent = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      cx,
      cy,
      world: { x: world.x, y: world.y },
      altKey: e.altKey,
      selectionMove,
      fine,
    };
    if (fine) {
      if (selectionMove) {
        // 精细模式下的选区移动/复制拖动：立即显示拖动预览与放大镜，松手才提交；第二指会取消本次拖动。
        selectionPointerDown(e, cx, cy);
        state.fineTouch = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY };
        state.hover = { cx, cy };
        state.hoverActive = true;
        requestRender();
        return;
      }
      const tool = state.tool;
      const regionKind = tool && tool.kind === 'object' ? regionKindForTool(tool.cat, tool.code) : null;
      let targetCx = cx;
      let targetCy = cy;
      if (regionKind) {
        if (state.regionDrag && state.regionDrag.fine && state.regionDrag.phase === 'tail') {
          const lv = state.level;
          targetCx = Math.min(Math.max(0, lv.cellsX - 1), Math.max(0, cx));
          targetCy = Math.min(Math.max(0, lv.cellsY - 1), Math.max(0, cy));
          state.regionDrag.curCx = targetCx;
          state.regionDrag.curCy = targetCy;
        } else {
          if (state.regionDrag) cancelRegionDrag();
          startRegionDrag(regionKind, tool.code, cx, cy);
          if (state.regionDrag) {
            state.regionDrag.fine = true;
            state.regionDrag.phase = 'head';
            targetCx = state.regionDrag.startCx;
            targetCy = state.regionDrag.startCy;
          }
        }
      }
      state.fineTouch = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY };
      state.hover = { cx: targetCx, cy: targetCy };
      state.hoverActive = true;
      requestRender();
    }
    return;
  }
  if (e.button === 0) {
    state.pointerDown = true;
    if (state.selection.active) { selectionPointerDown(e, cx, cy); return; }
    if (e.altKey) { pickAt(cx, cy); return; }
    if (state.eHeld && beginItemDrag(e, cx, cy)) return;
    const readyNow = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (state.toolReadyAt && readyNow < state.toolReadyAt) return;
    if (state.tool.kind === 'block' && state.fillMode === 'rect') { startFillRect(e, cx, cy); return; }
    if (state.tool.kind === 'block' && state.fillMode === 'bucket') { applyBucketFill(cx, cy); return; }
    if (state.tool.kind === 'block') {
      const apCheck = currentAutopairCheck();
      if (apCheck && state.autopairChoice > 0) {
        applyAutopairAt(cx, cy);
        return;
      }
    }
    if (state.tool.kind === 'pipe') {
      if (state.accurate) endAccurateMove();
      handlePipeLeftClick(cx, cy);
      return;
    }
    if (state.tool.kind === 'eraser') {
      state.eraserCell = `${cx},${cy}`;
      eraseAt(cx, cy);
      return;
    }
    if (state.tool.kind === 'object') {
      const tcat = state.tool.cat;
      const tcode = state.tool.code;
      if (tcat === 0 && tcode === 49) {
        if (state.accurate) endAccurateMove();
        handleFlameLeftClick(cx, cy);
        return;
      }
      if (tcat === 0 && isStepToolCode(tcode)) {
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const prev = state.lastPointerDown;
        const cellItems = itemsInCell(cx, cy);
        if (prev && prev.pointerId === e.pointerId && prev.cx === cx && prev.cy === cy
          && now - prev.time <= CLICK_DEFER_MS && cellItems.length) {
          // 双击已有物件时保留选中入口，同时结束分步放置
          cancelPendingClick();
          state.lastPointerDown = null;
          state.suppressClick = true;
          if (state.placeWizard) cancelPlaceWizard(false);
          selectItem(cellItems[cellItems.length - 1]);
          return;
        }
        state.lastPointerDown = { time: now, cx, cy, pointerId: e.pointerId };
        if (state.accurate) endAccurateMove();
        handleStepToolLeftClick(tcode, cx, cy);
        return;
      }
      const regionKind = regionKindForTool(tcat, tcode);
      if (regionKind) {
        if (state.accurate) endAccurateMove();
        startRegionDrag(regionKind, tcode, cx, cy);
        return;
      }
      if (tcat === 2 && tcode === 32) {
        if (state.accurate) endAccurateMove();
        placeFluidPoint(cx, cy);
        return;
      }
    }
    if (state.tool.kind === 'block' || state.tool.kind === 'object') {
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const prev = state.lastPointerDown;
      const cellItems = itemsInCell(cx, cy);
      if (prev && prev.pointerId === e.pointerId && prev.cx === cx && prev.cy === cy
        && now - prev.time <= CLICK_DEFER_MS && cellItems.length) {
        // 第二次点击：取消第一次点击的待落笔动作，进入选中
        cancelPendingClick();
        state.lastPointerDown = null;
        state.suppressClick = true;
        selectItem(cellItems[cellItems.length - 1]);
        return;
      }
      state.lastPointerDown = { time: now, cx, cy, pointerId: e.pointerId };
      if (cellItems.length) {
        if (state.tool.kind === 'block') scheduleClickEdit({ kind: 'block', id: state.tool.id }, cx, cy);
        else {
          const infoBrick = state.tool.cat === 2 && state.tool.code === 26
            ? cellItems.filter((it) => it.cat === 2 && it.code === 26).slice(-1)[0]
            : null;
          const sceneControl = state.tool.cat === 2 && state.tool.code === 33
            ? cellItems.filter((it) => it.cat === 2 && it.code === 33).slice(-1)[0]
            : null;
          if (infoBrick) {
            // 选中信息砖工具时，单击已有信息砖：延迟确认不是双击后预览文本（不触发落子/冲突）
            scheduleClickEdit({ kind: 'infoPreview', item: infoBrick }, cx, cy);
          } else if (sceneControl) {
            // 选中场景控制工具时，单击已有场景控制元件：延迟确认不是双击后预览参数（不触发落子/冲突）
            scheduleClickEdit({ kind: 'scenePreview', item: sceneControl }, cx, cy);
          } else {
            scheduleClickEdit({
              kind: 'object', cat: state.tool.cat, code: state.tool.code,
              extra: buildToolExtra(state.tool.cat, state.tool.code),
              mouseX: world.x,
            }, cx, cy);
          }
        }
        return;
      }
    }
    if (state.tool.kind === 'block') {
      if (!state.level.isBlockInside(cx, cy)) {
        toast(t('toast.blockOutOfBounds'), true);
        return;
      }
      beginStroke();
      paintCell(cx, cy, state.tool.id);
    } else if (state.tool.kind === 'object') {
      const drag = beginObjectDrag(e.pointerId);
      placeObject(state.tool.cat, state.tool.code, cx, cy, {
        batch: drag,
        extra: buildToolExtra(state.tool.cat, state.tool.code),
        mouseX: world.x,
      });
    }
  } else if (e.button === 2) {
    if (state.panMode) return;
    handleRightClick(cx, cy);
  }
}
canvas.addEventListener('pointerdown', onCanvasPointerDown);

canvas.addEventListener('pointermove', (e) => {
  if (!state.level) return;
  if (e.pointerType === 'touch' && state.touchPointers.has(e.pointerId)) {
    state.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.touchPointers.size >= 2) {
      if (!state.pinch) state.pinch = pinchSnapshot();
      const pts = [...state.touchPointers.values()];
      const [a, b] = pts;
      const rect = canvas.getBoundingClientRect();
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const next = snapZoomScale(state.view.scale, state.pinch.scale * (dist / state.pinch.dist));
      state.view.scale = next;
      state.view.x = state.pinch.worldX - (cx - rect.left) / next;
      state.view.y = state.pinch.worldY - (cy - rect.top) / next;
      updateZoomLabel();
      requestRender();
      return;
    }
  }
  if (state.pinch) return;
  if (e.pointerType === 'touch' && state.touchGestureSuppressed) return;
  if (e.pointerType === 'touch' && state.touchIntent && state.touchIntent.pointerId === e.pointerId) {
    if (state.touchIntent.fine) {
      syncFineTouchPointer(e);
      if (state.selection.moveDrag || state.selection.copyDrag) selectionPointerMove(e);
      return;
    }
    if (!shouldCommitTouchIntent(state.touchIntent, {
      pointerCount: state.touchPointers.size,
      x: e.clientX,
      y: e.clientY,
    })) return;
    if (!commitTouchIntent()) return;
  }
  if (state.selection.active) { selectionPointerMove(e); return; }
  if (state.itemDrag) { updateItemDrag(e); return; }
  if (state.panning) {
    if (state.middleClick && Math.hypot(e.clientX - state.middleClick.x, e.clientY - state.middleClick.y) > 3) {
      state.middleClick.moved = true;
    }
    const s = state.view.scale;
    state.view.x = state.panning.vx - (e.clientX - state.panning.x) / s;
    state.view.y = state.panning.vy - (e.clientY - state.panning.y) / s;
    requestRender();
    return;
  }
  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  state.mouseWorld = { x: world.x, y: world.y };
  if (state.tool && state.tool.kind === 'pipe') requestRender();
  if (state.tool && state.tool.kind === 'object' && state.tool.cat === 0 && state.tool.code === 49) requestRender();
  state.hoverActive = true;
  if (cx !== state.hover.cx || cy !== state.hover.cy) {
    state.hover = { cx, cy };
    updateStatus();
    requestRender();
  }
  updateHoverInfoPreview(e, cx, cy);
  if (!state.itemDrag) {
    const over = !state.panMode && state.eHeld && itemsInCell(cx, cy).some(isEDragItem);
    canvas.classList.toggle('grab', !!over);
  }
  if (state.autopairDrag) {
    // 自动配对连续摆放：鼠标左键或单指按住拖动，路径经过的每格都尝试落一组
    if (e.pointerType === 'touch' || (e.buttons & 1)) autopairDragTo(state.autopairDrag, cx, cy);
    return;
  }
  if (state.regionDrag) {
    const lv = state.level;
    const maxCx = Math.max(0, lv.cellsX - 1);
    const maxCy = Math.max(0, lv.cellsY - 1);
    const ncx = Math.min(maxCx, Math.max(0, cx));
    const ncy = Math.min(maxCy, Math.max(0, cy));
    if (ncx !== state.regionDrag.curCx || ncy !== state.regionDrag.curCy) {
      state.regionDrag.curCx = ncx;
      state.regionDrag.curCy = ncy;
      requestRender();
    }
    return;
  }
  if (state.fillDrag) {
    if (e.pointerId === state.fillDrag.pointerId) updateFillRectDrag(cx, cy);
    return;
  }
  if (state.suppressClick) return;
  if (state.pendingClick) {
    if (cx !== state.pendingClick.cx || cy !== state.pendingClick.cy) flushPendingClick();
    else return;
  }
  if (state.tool.kind === 'eraser' && (e.buttons & 1) && !e.altKey) {
    const key = `${cx},${cy}`;
    if (state.eraserCell !== key) {
      state.eraserCell = key;
      eraseAt(cx, cy);
    }
  } else if (state.stroke && state.tool.kind === 'block') {
    paintCell(cx, cy, state.tool.id);
  } else if (state.tool.kind === 'object' && (e.buttons & 1) && !e.altKey && !state.modalOpen
    && !(state.tool.cat === 2 && (state.tool.code === 26 || state.tool.code === 23))
    && !(state.tool.cat === 0 && (isStepToolCode(state.tool.code) || state.tool.code === 49))) {
    const drag = beginObjectDrag(e.pointerId);
    placeObject(state.tool.cat, state.tool.code, cx, cy, {
      quiet: true,
      batch: drag,
      extra: buildToolExtra(state.tool.cat, state.tool.code),
      mouseX: world.x,
    });
  }
});

function endPointer(e) {
  if (e && e.pointerType === 'touch') {
    state.touchPointers.delete(e.pointerId);
    if (state.touchPointers.size < 2) state.pinch = null;
    if (state.touchPointers.size === 0) {
      state.touchGestureSuppressed = false;
      state.pointerDown = false;
      state.touchIntent = null;
      clearFineTouch();
    }
  } else if (!e || e.pointerType !== 'touch') {
    state.pointerDown = false;
  }
  if (state.pinch) return;
  if (state.selection.active && e && (e.type === 'pointerup' || e.type === 'pointercancel')) {
    selectionPointerUp(e);
    return;
  }
  if (state.itemDrag) {
    state.middleClick = null;
    state.panning = null;
    canvas.classList.remove('panning');
    finishItemDrag(e);
    return;
  }
  const middleClick = e && e.type === 'pointerup' && state.middleClick && !state.middleClick.moved && state.panning;
  state.middleClick = null;
  if (state.panning) {
    state.panning = null;
    canvas.classList.remove('panning');
  }
  state.eraserCell = null;
  state.suppressClick = false;
  finishObjectDrag();
  finishAutopairDrag();
  finishFillRectDrag(e);
  endStroke();
  if (middleClick) performMiddleClickAction();
}

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch' && state.touchIntent && state.touchIntent.pointerId === e.pointerId) {
    if (state.touchIntent.fine) {
      syncFineTouchPointer(e);
      const region = state.regionDrag && state.regionDrag.fine ? state.regionDrag : null;
      if (region) {
        if (state.touchPointers.size === 1 && !state.touchGestureSuppressed) {
          if (region.phase === 'head') {
            region.phase = 'tail';
            region.curCx = region.startCx;
            region.curCy = region.startCy;
            state.touchIntent = null;
            toast(t('region.fineTailHint'));
            requestRender();
          } else {
            state.touchIntent = null;
            finishRegionDrag();
          }
        } else {
          state.touchIntent = null;
          cancelRegionDrag();
        }
      } else if (state.selection.moveDrag || state.selection.copyDrag) {
        // 精细选区拖动：用松手位置刷新预览，随后由 endPointer -> selectionPointerUp 提交
        state.touchIntent = null;
        if (state.touchPointers.size === 1 && !state.touchGestureSuppressed) selectionPointerMove(e);
        else cancelSelectionDrags();
      } else if (state.touchPointers.size === 1 && !state.touchGestureSuppressed) {
        commitTouchIntent();
      } else {
        state.touchIntent = null;
      }
      clearFineTouch();
    } else if (shouldCommitTouchIntent(state.touchIntent, { pointerCount: state.touchPointers.size, ended: true })) {
      commitTouchIntent();
    } else {
      state.touchIntent = null;
    }
  }
  if (state.regionDrag && !state.regionDrag.fine) {
    if (e.pointerType === 'touch') {
      state.touchPointers.delete(e.pointerId);
      if (state.touchPointers.size < 2) state.pinch = null;
      if (state.touchPointers.size === 0) {
        state.touchGestureSuppressed = false;
        state.pointerDown = false;
      }
    } else {
      state.pointerDown = false;
    }
    if (state.level && e.clientX != null) {
      const w = screenToWorld(e.clientX, e.clientY);
      const c = cellAt(w.x, w.y);
      const lv = state.level;
      state.regionDrag.curCx = Math.min(Math.max(0, lv.cellsX - 1), Math.max(0, c.cx));
      state.regionDrag.curCy = Math.min(Math.max(0, lv.cellsY - 1), Math.max(0, c.cy));
    }
    state.suppressClick = false;
    finishRegionDrag();
    return;
  }
  endPointer(e);
});
canvas.addEventListener('pointercancel', (e) => {
  if (e && e.pointerType === 'touch') cancelFineTouchGesture();
  if (e && e.pointerType === 'touch' && state.touchIntent && state.touchIntent.pointerId === e.pointerId) state.touchIntent = null;
  cancelRegionDrag();
  cancelFillDrag();
  cancelPendingClick();
  endPointer(e);
});

canvas.addEventListener('pointerleave', () => {
  if (state.infoPreview && !state.infoPreview.pinned) hideInfoPreview();
  state.hover = { cx: -1, cy: -1 };
  state.hoverActive = false;
  state.storageLimitHoverKey = '';
  state.mouseWorld = null;
  requestRender();
});

canvas.addEventListener('wheel', (e) => {
  if (!state.level) return;
  hideInfoPreview();
  if (state.placeWizard && adjustPlaceWizardWheel(e.deltaY < 0 ? 1 : -1)) { e.preventDefault(); return; }
  if (e.altKey) {
    const handled = adjustToolVariant(e.deltaY > 0 ? 1 : -1);
    if (handled) { e.preventDefault(); return; }
  }
  e.preventDefault();
  const world = screenToWorld(e.clientX, e.clientY);
  const factor = Math.exp(-e.deltaY * 0.0015);
  const next = snapZoomScale(state.view.scale, state.view.scale * factor);
  if (next === state.view.scale) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  state.view.x = world.x - sx / next;
  state.view.y = world.y - sy / next;
  state.view.scale = next;
  updateZoomLabel();
  updateStatus();
  requestRender();
}, { passive: false });

canvas.addEventListener('dblclick', (e) => {
  if (!state.level) return;
  if (state.panMode) return;
  if (state.selection.active) return;
  if (state.fillMode) return;
  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  const list = itemsInCell(cx, cy);
  if (list.length) selectItem(list[list.length - 1]);
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* 模块组合根：在事件绑定 / 初始化前，把应用级依赖注入拆分出的功能子模块。 */
configureMediaPickers({
  MANIFEST, commitHeaderValue, getBackgroundImage, openModal, state, toast,
  waitForImage,
});
configureSettingsPanels({
  $, KEYBINDINGS_KEY, afterMutation, buildItemPane, cancelPendingClick, catLabel,
  clearScenePreview, currentTheme, downloadBytes, exportPanorama, fieldLabel, fitView,
  hideInfoPreview, isMobileTouchUi, openBackgroundPicker, openBgmPicker, openModal, openWaterDialog,
  pushCommand, refreshCheck, renderPalette, renderPlaceWizardPanel, renderRecentBar, requestRender,
  resetSelectionState, saveLevel, setAutosolid, setColorAssist, setCompressSave, setDrawBackground,
  setHistoryLimit, setObjOffset, setPanoramaOption, setPixelCanvas, setShowCode, setShowGrid,
  setShowSolid, setShowWater, setTheme, state, toast, updateDeleteModeUI,
  updateFillUI, updateImitatorUI, updateStatus, updateUndoButtons,
});
configureCanvasOverlays({
  $, CELL, MANIFEST, UI_FONT, afterMutation, blockDisplayName,
  buildToolExtra, canvasColors, ctx, drawBlock85Overlay, drawObjectIcon, drawPlaceholder,
  drawScrollViewportFrame, getImage, nowMs, pushCommand, requestRender, stage,
  state, toast,
});
configureItemPane({
  $, WEATHER_RANGES, afterMutation, catLabel, clearScenePreview, escapeHtml,
  isValidImitatorBlock, itemDisplayName, openAutoscrollDialog, openJumpHeightDialog, openSceneControlDialog, paramLabel,
  pushCommand, rangeControl, rememberInfoBrickText, requestRender, restoreItemState, snapshotItemState,
  stage, state, syncLevelPane, toast, toggleScenePreview, updateStatus,
  updateZoomLabel,
});
configureSelection({
  $, CELL, afterMutation, applyPipeEditorState, buildItemPane, cancelFlameWizard,
  cancelPendingClick, cancelPipeWizard, cancelPlaceWizard, cancelRegionDrag, canvas, canvasColors,
  cellAt, closeEraserMenu, closeViewMenu, ctx, drawObjectIcon, endAccurateMove,
  pipeEditorState, pushCommand, requestRender, screenToWorld, setFillMode, setPanMode,
  state, syncAutopairUI, toast, updateDeleteModeUI, updateStatus,
});

configureDialogs({
  MANIFEST, afterMutation, buildToolExtra, finishPlaceWizard, openModal, placeObject,
  pushCommand, requestRender, state, toast,
});
configurePalette({
  $, CELL, MANIFEST, RECENT_CELL, RECENT_ITEMS_KEY, SHEET_URL,
  SPRITE_BASE, blockDisplayName, changeToolVariant, closeDrawersOnMobile, currentBridgeStyle, currentBridgeType,
  currentVariantValues, getImage, getVariantValue, itemDisplayName, markToolSelected, openFluidPlaceDialog,
  requestRender, setShowSolid, state, toast, updateEraserButtons, updateStatus,
  variantBarLabel, variantOptionLabel, variantSpecsFor,
});
configureRegionTools({
  CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT, cancelPendingClick, ctx,
  drawCameraRegion, drawPanoSprite, itemsInCell, openModal, placeObject, renderPalette,
  renderVariantBar, requestRender, state, toast,
});

configureWaterControls({
  afterMutation, commitHeaderValue, fieldLabel, openModal, pushCommand,
  requestRender, state, toast, updateStatus,
});
configureNavigation({
  requestRender, stage, state, toast, updateStatus, updateZoomLabel,
});
configurePlaceWizard({
  $, CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT, WIZARD_STEP_KEY,
  buildToolExtra, canvas, ctx, drawObjectIcon, drawPanoSprite, drawPlaceholder,
  isMobileTouchUi, itemDisplayName, placeObject, requestRender, stage, state,
  toast,
});
configureIo({
  $, cancelPendingClick, confirmModal, fitView, refreshCheck, renderPlaceWizardPanel,
  state, toast, updateDeleteModeUI, updateFillUI, updateImitatorUI, updateStatus,
  updateUndoButtons,
});
configureCheckPane({
  $, state,
});
configureItemDrag({
  CELL, afterMutation, cancelPendingClick, canvas, canvasColors, cellAt,
  ctx, drawObjectIcon, itemsInCell, pushCommand, requestRender, screenToWorld,
  state, toast,
});
configureFillInteraction({
  beginStroke, cancelPendingClick, endStroke, paintCell, requestRender, state,
  toast,
});
configureInfoPreview({
  $, CELL, INFO_BRICK_TEXT_KEY, MANIFEST, canvas, infoPreviewTimer,
  openModal, placeObject, state,
});
configureAccurateMove({
  $, CELL, afterMutation, beginStroke, endStroke, itemDisplayName,
  paintCell, placeObject, pushCommand, regionHandleRect, requestRender, showInfoPreview,
  stage, state, toast, updateStatus,
});

configureModes({
  $, AUTOSOLID_KEY, COLOR_ASSIST_KEY, PAN_MODE_KEY, afterMutation, applyVariantToSelected,
  cancelPipeWizard, canvas, closeEraserMenu, closeViewMenu, confirmModal, getVariantValue,
  itemDisplayName, markToolSelected, pushCommand, requestRender, setVariantValue, state,
  toast, updateStatus, variantBarLabel, variantOptionLabel, variantSpecsFor,
});
configureViewStatus({
  $, CELL, blockDisplayName, canvas, catLabel, changeToolVariant,
  closeEraserMenu, getVariantValue, itemDisplayName, requestRender, stage, state,
  variantBarLabel, variantOptionLabel, variantSpecsFor, zoomBy,
});
configureEraserUi({
  $, blockDisplayName, cancelPipeWizard, closeDrawersOnMobile, closeViewMenu, deleteModeClear,
  isImitatorMode, isValidImitatorBlock, itemDisplayName, markToolSelected, requestRender, setImitatorBlock,
  setShowSolid, state, toast, updateDeleteModeUI, updateStatus,
});
configureSidebar({
  $, closeEraserMenu, closeViewMenu, requestRender, stage, state,
  toast, updateDeleteModeUI, updateDocumentTitle, updateEraserButtons, updateFillUI, updateGridUI,
  updateImitatorUI, updatePanModeUI, updateStatus, updateThemeButton, updateTouchPlaceModeUI,
});


/* ------------------------------------------------------------------ */
/* 顶栏 / 拖放 / 快捷键                                                  */
/* ------------------------------------------------------------------ */

bindDomHandler('#btn-open', 'onclick', () => { requestOpenLevel(); });
bindDomHandler('#file-input', 'onchange', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file && await confirmDiscard(t('action.open'))) loadFromFile(file);
  e.target.value = '';
});
bindDomHandler('#btn-new', 'onclick', () => { requestNewLevel(); });
bindDomHandler('#btn-save', 'onclick', () => saveCurrent());
bindDomHandler('#btn-save-plain', 'onclick', () => saveLevel('smwlx'));
bindDomHandler('#btn-json', 'onclick', exportJson);
bindDomHandler('#btn-panorama', 'onclick', () => exportPanorama($('#btn-panorama')));
bindDomHandler('#btn-undo', 'onclick', undo);
bindDomHandler('#btn-redo', 'onclick', redo);
bindDomHandler('#btn-fit', 'onclick', fitView);
bindDomHandler('#chk-icons', 'onchange', (e) => { state.showIcons = e.target.checked; requestRender(); });
bindDomHandler('#chk-solid', 'onchange', (e) => setShowSolid(e.target.checked));
bindDomHandler('#btn-select', 'onclick', toggleSelectionMode);
bindDomHandler('#btn-pan-mode', 'onclick', togglePanMode);
bindDomHandler('#m-pan-mode', 'onclick', togglePanMode);
bindDomHandler('#m-select', 'onclick', toggleSelectionMode);
bindDomHandler('#m-place-mode', 'onclick', toggleTouchPlaceMode);
bindDomHandler('#btn-imitator', 'onclick', toggleImitatorMode);
bindDomHandler('#m-imitator', 'onclick', toggleImitatorMode);
bindDomHandler('#imitator-block-input', 'onchange', (e) => setImitatorBlock(e.target.value));
bindDomHandler('#sel-copy', 'onclick', () => copySelection());
bindDomHandler('#sel-paste', 'onclick', () => pasteClipboard(1, 1));
bindDomHandler('#sel-delete', 'onclick', () => deleteSelection());
bindDomHandler('#sel-mode', 'onclick', () => cycleSelectionModeType());
bindDomHandler('#sel-exit', 'onclick', () => exitSelectionMode());
bindDomHandler('#btn-eraser', 'onclick', (e) => toggleEraser(e.currentTarget));
bindDomHandler('#m-eraser', 'onclick', (e) => toggleEraser(e.currentTarget));
bindDomHandler('#eraser-menu-backdrop', 'onclick', () => closeEraserMenu());
bindDomHandler('#status-zoom', 'onclick', toggleViewMenu);
bindDomHandler('#view-menu-backdrop', 'onclick', () => closeViewMenu());
bindDomHandler('#view-menu', 'onclick', (e) => {
  const item = e.target && e.target.closest ? e.target.closest('[data-view-action]') : null;
  if (item) runViewMenuAction(item.getAttribute('data-view-action'));
});
bindDomHandler('#btn-fill-rect', 'onclick', () => toggleFillMode('rect'));
bindDomHandler('#m-fill-rect', 'onclick', () => toggleFillMode('rect'));
bindDomHandler('#btn-fill-bucket', 'onclick', () => toggleFillMode('bucket'));
bindDomHandler('#m-fill-bucket', 'onclick', () => toggleFillMode('bucket'));
bindDomHandler('#btn-palette', 'onclick', () => toggleSidebar('left'));
bindDomHandler('#btn-props', 'onclick', () => toggleSidebar('right'));
bindDomHandler('#btn-about', 'onclick', openAboutDialog);
bindDomHandler('#pin-left', 'onclick', () => toggleSidebarPin('left'));
bindDomHandler('#pin-right', 'onclick', () => toggleSidebarPin('right'));
window.addEventListener('pointermove', handleSidebarPointerMove, { passive: true });
document.documentElement.addEventListener('mouseleave', () => {
  sidebarPointer = null;
  if (sidebarWasMobile) return;
  for (const side of ['left', 'right']) if (!isSidebarPinned(side)) scheduleSidebarHide(side);
});
bindDomHandler('#backdrop', 'onclick', closeDrawers);
bindDomHandler('#info-preview-close', 'onclick', () => hideInfoPreview());
document.addEventListener('pointerdown', (e) => {
  if (!state.infoPreview) return;
  const t = e.target;
  if (t && t.closest && t.closest('#info-preview')) return;
  hideInfoPreview();
}, true);
bindDomHandler('#m-undo', 'onclick', undo);
bindDomHandler('#m-redo', 'onclick', redo);

function zoomBy(factor) {
  const rect = canvas.getBoundingClientRect();
  const sx = rect.left + rect.width / 2;
  const sy = rect.top + rect.height / 2;
  const world = screenToWorld(sx, sy);
  const next = snapZoomScale(state.view.scale, state.view.scale * factor);
  if (next === state.view.scale) return;
  state.view.x = world.x - (sx - rect.left) / next;
  state.view.y = world.y - (sy - rect.top) / next;
  state.view.scale = next;
  updateZoomLabel();
  updateStatus();
  requestRender();
}

document.addEventListener('langchange', onLangChange);

document.querySelectorAll('#palette-tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#palette-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderPalette();
  };
});
const paletteEl = $('#palette');
if (paletteEl) paletteEl.addEventListener('wheel', (e) => {
  if (state.placeWizard) {
    adjustPlaceWizardWheel(e.deltaY < 0 ? 1 : -1);
    e.preventDefault();
    return;
  }
  const handled = adjustToolVariant(e.deltaY > 0 ? 1 : -1);
  if (handled) e.preventDefault();
}, { passive: false });
document.querySelectorAll('#right-tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#right-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === `pane-${b.dataset.pane}`));
    if (b.dataset.pane === 'check') renderCheck();
    if (b.dataset.pane === 'editor') buildEditorPane();
  };
});

// 编辑器内所有拖动交互都走 pointer 事件；禁止浏览器原生拖拽（拖画布/图标/文字）
// 抢走左键拖动，否则浏览器会把画布拖动变成 HTML5 拖放并在 stage 上误显示读取关卡提示。
// 输入框/文本域里的文字拖动保留，便于编辑文本。
document.addEventListener('dragstart', (e) => {
  const target = e.target;
  const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || (target && target.isContentEditable)) return;
  e.preventDefault();
});
/** 只有从系统拖入文件才显示读取关卡提示；页面内部拖拽/文本拖拽一律忽略。 */
function dragCarriesFiles(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length) return true;
  try { return Array.from(dt.types || []).includes('Files'); } catch { return false; }
}
stage.addEventListener('dragover', (e) => {
  if (!dragCarriesFiles(e)) return;
  e.preventDefault();
  stage.classList.add('dragover');
});
stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('dragover');
  if (!dragCarriesFiles(e)) return;
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) confirmDiscard(t('action.open')).then((ok) => { if (ok) loadFromFile(file); });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (isViewMenuOpen() || isEraserMenuOpen())) {
    e.preventDefault();
    if (isViewMenuOpen()) closeViewMenu({ restoreFocus: true });
    else closeEraserMenu();
    return;
  }
  if (isViewMenuOpen() && e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') closeViewMenu();
  // 移动端移除键盘快捷键功能（软键盘/外接键盘均不触发编辑器快捷键）
  if (isMobileTouchUi()) return;
  if (state.keyCapture) { handleKeyCapture(e); return; }
  if (state.modalOpen) {
    if (matchesKey(e, 'bgmToggle') && state.bgmAudio) { e.preventDefault(); toggleBgmPreviewPause(); }
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  const inField = tag === 'input' || tag === 'textarea' || tag === 'select';
  const ctrl = e.ctrlKey || e.metaKey;
  const key = (e.key || '').toLowerCase();
  if (key === 'escape' && state.infoPreview) {
    e.preventDefault();
    hideInfoPreview();
    return;
  }

  if (matchesKey(e, 'undo')) {
    // 文本框里保留原生撤销；数字框/下拉/按钮等仍交给编辑器撤销
    if (tag === 'textarea' || (tag === 'input' && (e.target.type === 'text' || e.target.type === 'search'))) return;
    e.preventDefault();
    if (state.waterSession) finishWaterSession();
    undo();
    return;
  }
  if (matchesKey(e, 'redo')) {
    if (inField) return;
    e.preventDefault();
    redo();
    return;
  }
  if (matchesKey(e, 'save')) {
    e.preventDefault();
    if (state.waterSession) finishWaterSession();
    saveCurrent();
    return;
  }
  if (matchesKey(e, 'saveAs')) {
    e.preventDefault();
    if (state.waterSession) finishWaterSession();
    saveLevel(state.compressSave ? 'gzip' : 'smwl-plain', { saveAs: true });
    return;
  }
  if (matchesKey(e, 'open')) {
    e.preventDefault();
    requestOpenLevel();
    return;
  }
  if (matchesKey(e, 'bgmToggle') && state.bgmAudio) {
    e.preventDefault();
    toggleBgmPreviewPause();
    return;
  }
  if (inField) return;
  if (matchesKey(e, 'copy')) {
    if (state.selection.active) {
      e.preventDefault();
      copySelection();
      return;
    }
  }
  if (matchesKey(e, 'paste')) {
    if (state.selection.active && state.clipboard) {
      e.preventDefault();
      pasteClipboard(1, 1);
      return;
    }
  }
  if (matchesKey(e, 'selectMode')) {
    e.preventDefault();
    toggleSelectionMode();
    return;
  }
  if (matchesKey(e, 'cycleSelection')) {
    if (state.selection.active) {
      e.preventDefault();
      cycleSelectionModeType();
      return;
    }
  }
  if (matchesKey(e, 'deleteMode') && state.selection.active) {
    e.preventDefault();
    if (!e.repeat) deleteSelection();
    return;
  }
  if (matchesKey(e, 'waterLevel')) {
    e.preventDefault();
    openWaterDialog();
    return;
  }
  if (matchesKey(e, 'deleteMode')) {
    e.preventDefault();
    if (!e.repeat) requestToggleDeleteMode();
    return;
  }
  if (matchesKey(e, 'deleteSelected')) {
    if (state.selection.active) {
      e.preventDefault();
      if (!e.repeat) deleteSelection();
      return;
    }
    if (state.selected) {
      e.preventDefault();
      deleteItem(state.selected);
      return;
    }
  }
  if (matchesKey(e, 'accurateMove')) {
    if (!e.repeat) beginAccurateMove();
    return;
  }
  if (state.accurate) {
    const arrow = ARROW_DIRS[e.key];
    if (arrow) {
      e.preventDefault();
      if (e.repeat) return;
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      applyAccurateStep(arrow[0], arrow[1]);
      state.accurate.held.set(e.key, now);
      return;
    }
    const big = BIG_DIRS[key];
    if (big) {
      e.preventDefault();
      if (e.repeat) return;
      applyAccurateStep(big[0], big[1]);
      return;
    }
  }
  if (!ctrl && !e.altKey) {
    const wdelta = waterKeyDelta(e);
    if (wdelta) {
      e.preventDefault();
      state.waterKeys.add(e.code);
      applyWaterDelta(wdelta);
      return;
    }
  }
  const sdir = SCROLL_KEY_DIRS[e.code];
  if (sdir && !ctrl && !e.altKey && !state.accurate && !state.spaceDown) {
    if (e.shiftKey && sdir[2] === 'v') return;
    e.preventDefault();
    if (e.repeat) return;
    state.scrollKeys.add(e.code);
    applyScrollStep();
    return;
  }
  if (matchesKey(e, 'cpPrev')) {
    e.preventDefault();
    if (!e.repeat) jumpCheckpoint(-1);
    return;
  }
  if (matchesKey(e, 'cpNext')) {
    e.preventDefault();
    if (!e.repeat) jumpCheckpoint(1);
    return;
  }
  if (matchesKey(e, 'dragPick')) {
    state.eHeld = true;
    requestRender();
    return;
  }
  if (matchesKey(e, 'submenu')) {
    const sel = state.selected;
    const tool = state.tool;
    const isTool = (cat, code) => tool && tool.kind === 'object' && tool.cat === cat && tool.code === code;
    if (sel && sel.cat === 0 && sel.code === 35) { openJumpHeightDialog(); return; }
    if (sel && sel.cat === 2 && sel.code === 23) { openAutoscrollDialog(); return; }
    if (sel && sel.cat === 2 && sel.code === 33) { openSceneControlDialog(sel); return; }
    if (isTool(0, 35)) { openJumpHeightDialog(); return; }
    if (isTool(2, 23)) { openAutoscrollDialog(); return; }
    toggleAutosolid();
    return;
  }
  if (e.code === 'Space') { state.spaceDown = true; canvas.classList.add('pan'); }
  if (e.key === 'Escape') {
    if (state.fillDrag) { cancelFillDrag(); return; }
    if (state.fillMode) { setFillMode(null); return; }
    if (state.regionDrag) { cancelRegionDrag(); return; }
    if (state.flameWizard) { cancelFlameWizard(); return; }
    if (state.pipeWizard) { cancelPipeWizard(); return; }
    if (state.placeWizard) { cancelPlaceWizard(); return; }
    if (state.selection.active) {
      if (state.selection.copying || state.selection.copyDrag || state.selection.moveDrag || state.selection.rectDrag) cancelSelectionDrags();
      else exitSelectionMode();
      return;
    }
    closeDrawers(); state.selected = null; buildItemPane(); requestRender();
  }
  if (matchesKey(e, 'grid')) setShowGrid(!state.showGrid);
  if (matchesKey(e, 'toggleBackground')) { e.preventDefault(); toggleDrawBackground(); }
  if (matchesKey(e, 'resize')) { e.preventDefault(); openResizeDialog(); }
});
window.addEventListener('keyup', (e) => {
  if (isMobileTouchUi()) return;
  if (matchesKey(e, 'dragPick')) {
    state.eHeld = false;
    canvas.classList.remove('grab');
    return;
  }
  if (state.waterKeys.has(e.code)) {
    state.waterKeys.delete(e.code);
    if (state.waterKeys.size === 0) finishWaterSession();
    e.preventDefault();
    return;
  }
  if (state.scrollKeys.has(e.code)) {
    state.scrollKeys.delete(e.code);
    e.preventDefault();
    return;
  }
  if (state.accurate && matchesKey(e, 'accurateMove')) {
    endAccurateMove();
    return;
  }
  if (state.accurate) {
    if (ARROW_DIRS[e.key]) {
      state.accurate.held.delete(e.key);
      e.preventDefault();
      return;
    }
    if (BIG_DIRS[e.key.toLowerCase()]) {
      e.preventDefault();
      return;
    }
  }
  if (e.code === 'Space') { state.spaceDown = false; canvas.classList.remove('pan'); }
});
window.addEventListener('blur', () => {
  hideInfoPreview();
  if (state.accurate) endAccurateMove();
  cancelRegionDrag();
  cancelFillDrag();
  closeEraserMenu();
  closeViewMenu();
  if (state.scrollKeys) state.scrollKeys.clear();
  if (state.waterSession) finishWaterSession();
  state.waterKeys.clear();
  state.middleClick = null;
  state.eHeld = false;
  cancelItemDrag();
  finishObjectDrag();
  finishAutopairDrag();
  hideAllSidebarPeeks();
  canvas.classList.remove('grab');
  state.panning = null;
  canvas.classList.remove('panning');
  state.spaceDown = false;
  canvas.classList.remove('pan');
  cancelPendingClick();
  state.pointerDown = false;
  state.suppressClick = false;
});
window.addEventListener('beforeunload', (e) => {
  if (isDirtyLevel()) {
    e.preventDefault();
    e.returnValue = '';
    return '';
  }
});

let paletteResizeTimer = 0;
window.addEventListener('resize', () => {
  closeEraserMenu();
  closeViewMenu();
  requestRender();
  const nowMobile = isMobileLayout();
  if (nowMobile !== sidebarWasMobile) {
    sidebarWasMobile = nowMobile;
    hideAllSidebarPeeks();
    closeDrawers();
    updateSidebarPinButtons();
  }
  updateSidebarButtons();
  syncRecentBarHeight();
  clearTimeout(paletteResizeTimer);
  paletteResizeTimer = setTimeout(() => {
    const tab = document.querySelector('#palette-tabs button.active');
    if (tab && tab.dataset.cat === 'block') renderPalette();
  }, 150);
});


initImageCache();
initLang();
initTheme();
initRenderPrefs();
getImage('s_water', 0);
getImage('s_biglava', 0);
loadShowCodePref();
applyStatic(document);
loadTouchPlaceModePref();
loadRecentPrefs();
initSidebarPrefs();
updateDocumentTitle();
updateSelectionUI();
updateDeleteModeUI();
updateImitatorUI();
updateFillUI();
updateThemeButton();
buildLevelPane();
buildEditorPane();
buildItemPane();
renderCheck();
renderPalette();
updatePanModeUI();
updateUndoButtons();
loop();

// 便于本地调试：?open=相对或绝对 URL 直接载入关卡
const openParam = new URLSearchParams(location.search).get('open');
if (openParam) {
  fetch(openParam)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then((buf) => loadBytes(new Uint8Array(buf), decodeURIComponent(openParam.split('/').pop() || 'level.smwl')))
    .catch((err) => toast(t('toast.loadFailed', { url: openParam, msg: err.message }), true));
}

// 调试/自动化接口（浏览器控制台可用）
globalThis.SMWP_EDITOR = {
  state,
  undo,
  redo,
  saveLevel,
  exportPanorama,
  buildPanorama,
  fitView,
  renderPalette,
  selectItem,
  eraseAt,
  toggleEraser,
  setPanMode,
  togglePanMode,
  setDrawBackground,
  toggleDrawBackground,
  placeObject,
  deleteItem,
  setSettingValue,
  validateLevel,
  getLang,
  setLang,
  setTheme,
  toggleTheme,
  setPixelCanvas,
  setShowCode,
  toggleSidebar,
  setSidebarVisible,
  setSidebarPinned,
  toggleSidebarPin,
  serialize: () => state.level && state.level.serialize(),
  exportBytes: async (compress = true) => Array.from(await encodeLevelFile(state.level.serialize(), { compress })),
  exportBase64: async (compress = true) => {
    const bytes = await encodeLevelFile(state.level.serialize(), { compress });
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  addBlock: (cx, cy, id) => (state.level && state.level.isBlockInside(cx, cy) ? state.level.setCell(cx, cy, id) : false),
};
