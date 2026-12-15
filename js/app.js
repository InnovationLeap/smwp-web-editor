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

+/* 旧版 index.html 被缓存时可能加载到新版 app.js：关键新节点缺失会导致后续事件绑定中断。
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

function openWaterDialog() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  const cur = Number(lv.header.waterLevel) || 0;
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = tMobile('water.hint');
  body.appendChild(hint);
  const row = document.createElement('div');
  row.className = 'field';
  const label = document.createElement('label');
  label.textContent = t('water.tile');
  const input = document.createElement('input');
  input.type = 'number';
  input.id = 'water-tile-input';
  input.step = '1';
  input.min = '1';
  input.max = '31250';
  input.value = String(Math.floor((cur + 16) / 32));
  row.appendChild(label);
  row.appendChild(input);
  body.appendChild(row);
  const preview = document.createElement('div');
  preview.className = 'readout';
  body.appendChild(preview);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.id = 'water-warning';
  warning.hidden = true;
  body.appendChild(warning);
  const read = () => {
    if (input.value.trim() === '' || !Number.isFinite(Number(input.value)) || !Number.isInteger(Number(input.value))) return null;
    const tile = Number(input.value);
    const val = Math.floor(tile * 32 - 16);
    return { tile, val };
  };
  const update = () => {
    const r = read();
    if (!r) { preview.textContent = t('water.invalid'); warning.hidden = true; return; }
    preview.textContent = t('water.preview', { tile: r.tile, val: r.val, cur });
    const bad = r.val < 0 || r.val > 999999;
    warning.textContent = bad ? t('water.rangeError') : '';
    warning.hidden = !bad;
  };
  input.addEventListener('input', update);
  const actions = [
    { label: t('ui.cancel') },
    {
      label: t('water.apply'),
      kind: 'primary',
      onClick: () => {
        const r = read();
        if (!r) { toast(t('water.invalid'), true); return false; }
        if (r.val < 0 || r.val > 999999) { toast(t('water.rangeError'), true); return false; }
        commitHeaderValue('waterLevel', r.val);
        toast(t('water.saved', { v: r.val }));
        return true;
      },
    },
  ];
  openModal({ title: t('water.title'), body, actions });
  update();
}

function applyWaterDelta(delta) {
  const lv = state.level;
  if (!lv) return;
  const cur = Number(lv.header.waterLevel) || 0;
  const next = Math.max(0, Math.min(999999, cur + delta));
  if (next === cur) return;
  if (!state.waterSession) state.waterSession = { before: cur };
  lv.setHeader('waterLevel', next);
  lv.dirty = true;
  requestRender();
  updateStatus();
  clearTimeout(state.waterCommitTimer);
  state.waterCommitTimer = setTimeout(() => finishWaterSession(), 450);
}

function finishWaterSession() {
  clearTimeout(state.waterCommitTimer);
  const s = state.waterSession;
  state.waterSession = null;
  state.waterKeys.clear();
  const lv = state.level;
  if (!s || !lv) return;
  const after = Number(lv.header.waterLevel) || 0;
  if (after === s.before) return;
  pushCommand(t('cmd.header', { label: fieldLabel('waterLevel') }),
    () => { lv.setHeader('waterLevel', s.before); afterMutation(); syncLevelPane(); },
    () => { lv.setHeader('waterLevel', after); afterMutation(); syncLevelPane(); });
  afterMutation();
  syncLevelPane();
}

function waterKeyDelta(e) {
  if (e.code === 'NumpadAdd' || e.key === '+') return -4;
  if (e.code === 'NumpadSubtract' || e.key === '-') return 4;
  if (e.shiftKey && e.code === 'ArrowUp') return -4;
  if (e.shiftKey && e.code === 'ArrowDown') return 4;
  return 0;
}

const SCROLL_KEY_DIRS = {
  ArrowLeft: [-1, 0, 'h'], KeyA: [-1, 0, 'h'],
  ArrowRight: [1, 0, 'h'], KeyD: [1, 0, 'h'],
  ArrowUp: [0, -1, 'v'], KeyW: [0, -1, 'v'],
  ArrowDown: [0, 1, 'v'], KeyS: [0, 1, 'v'],
};

function applyScrollStep() {
  const lv = state.level;
  if (!lv || !state.scrollKeys.size) return;
  const scale = state.view.scale;
  const viewW = stage.clientWidth / scale;
  const viewH = stage.clientHeight / scale;
  const has = (id) => state.scrollKeys.has(id);
  const left = has('ArrowLeft') || has('KeyA');
  const right = has('ArrowRight') || has('KeyD');
  const up = has('ArrowUp') || has('KeyW');
  const down = has('ArrowDown') || has('KeyS');
  const stepH = (has('ArrowLeft') && has('KeyA')) || (has('ArrowRight') && has('KeyD')) ? 64 : 32;
  const stepV = (has('ArrowUp') && has('KeyW')) || (has('ArrowDown') && has('KeyS')) ? 64 : 32;
  let dx = 0;
  let dy = 0;
  if (left && !right) dx = -stepH / scale;
  else if (right && !left) dx = stepH / scale;
  if (up && !down) dy = -stepV / scale;
  else if (down && !up) dy = stepV / scale;
  let changed = false;
  if (dx && lv.width > viewW) {
    const nx = Math.max(0, Math.min(lv.width - viewW, state.view.x + dx));
    if (nx !== state.view.x) { state.view.x = nx; changed = true; }
  }
  if (dy && lv.height > viewH) {
    const ny = Math.max(0, Math.min(lv.height - viewH, state.view.y + dy));
    if (ny !== state.view.y) { state.view.y = ny; changed = true; }
  }
  if (changed) { updateStatus(); requestRender(); }
}

function checkpointPoints(lv) {
  const pts = [];
  for (const it of lv.items) {
    if (it.cat !== 2 || (it.code !== 19 && it.code !== 20)) continue;
    const [x, y] = toEditor(2, it.code, it.x, it.y);
    pts.push({ item: it, x, y, code: it.code });
  }
  pts.sort((a, b) => (a.code !== b.code ? a.code - b.code : (a.x !== b.x ? a.x - b.x : a.y - b.y)));
  return pts;
}

function jumpCheckpoint(step) {
  const lv = state.level;
  if (!lv) return false;
  const pts = checkpointPoints(lv);
  if (!pts.length) return false;
  let idx;
  if (state.cpIndex < 0 || state.cpIndex >= pts.length) idx = step > 0 ? 0 : pts.length - 1;
  else idx = (state.cpIndex + step + pts.length) % pts.length;
  state.cpIndex = idx;
  const p = pts[idx];
  const s = state.view.scale;
  state.view.x = p.x + 16 - stage.clientWidth / s / 2;
  state.view.y = p.y + 16 - stage.clientHeight / s / 2;
  selectItem(p.item);
  updateZoomLabel();
  requestRender();
  updateStatus();
  toast(t('view.cpJump', { i: idx + 1, n: pts.length, x: p.x, y: p.y }));
  return true;
}

function openJumpHeightDialog() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  const selected = state.selected && state.selected.cat === 0 && state.selected.code === 35 ? state.selected : null;
  const toolActive = state.tool && state.tool.kind === 'object' && state.tool.cat === 0 && state.tool.code === 35;
  const wizard = state.placeWizard && state.placeWizard.code === 35 ? state.placeWizard : null;
  if (!selected && !toolActive && !wizard) { toast(t('jump.selectFirst'), true); return; }
  const cur = wizard
    ? wizard.jumph
    : selected
    ? (Number((selected.extra || '').slice(0, 3)) || 96)
    : (state.toolVariant['0-35'] && state.toolVariant['0-35'].jumph !== undefined ? state.toolVariant['0-35'].jumph : 96);
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('jump.dialogHint');
  body.appendChild(hint);
  const row = document.createElement('div');
  row.className = 'field';
  const label = document.createElement('label');
  label.textContent = t('jump.height');
  const input = document.createElement('input');
  input.type = 'number';
  input.id = 'jump-height-input';
  input.min = '1';
  input.max = '999';
  input.step = '1';
  input.value = String(cur);
  row.appendChild(label);
  row.appendChild(input);
  body.appendChild(row);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.hidden = true;
  body.appendChild(warning);
  const actions = [
    { label: t('ui.cancel') },
    {
      label: t('ui.ok'),
      kind: 'primary',
      onClick: () => {
        const v = Number(input.value);
        if (!Number.isInteger(v) || v < 1 || v > 999) { warning.textContent = t('toast.jumpHeightRange'); warning.hidden = false; return false; }
        if (wizard) {
          wizard.jumph = v;
          finishPlaceWizard();
        } else if (selected) {
          const oldExtra = selected.extra || '';
          const nextExtra = writeExtra(0, 35, { jumph: v }, oldExtra);
          if (nextExtra !== oldExtra) {
            selected.extra = nextExtra;
            selected.dirty = true;
            pushCommand(t('cmd.field', { label: t('jump.height') }),
              () => { selected.extra = oldExtra; selected.dirty = true; afterMutation(); buildItemPane(); },
              () => { selected.extra = nextExtra; selected.dirty = true; afterMutation(); buildItemPane(); });
            afterMutation();
            buildItemPane();
          }
        } else {
          state.toolVariant['0-35'] = { ...(state.toolVariant['0-35'] || {}), jumph: v };
          toast(t('jump.setTool', { v }));
        }
        return true;
      },
    },
  ];
  openModal({ title: t('jump.title'), body, actions });
}

function openAutoscrollDialog() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  const selected = state.selected && state.selected.cat === 2 && state.selected.code === 23 ? state.selected : null;
  const toolActive = state.tool && state.tool.kind === 'object' && state.tool.cat === 2 && state.tool.code === 23;
  if (!selected && !toolActive) { toast(t('scroll.selectFirst'), true); return; }
  const curVals = selected ? readExtra(2, 23, selected.extra) : { speed: (state.toolVariant['2-23'] && state.toolVariant['2-23'].speed !== undefined) ? state.toolVariant['2-23'].speed : 100, halfOpen: (state.toolVariant['2-23'] && state.toolVariant['2-23'].halfOpen) || 0 };
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('scroll.dialogHint');
  body.appendChild(hint);
  const speedRow = document.createElement('div');
  speedRow.className = 'field';
  const speedLabel = document.createElement('label');
  speedLabel.textContent = t('scroll.speed');
  const speedInput = document.createElement('input');
  speedInput.type = 'number';
  speedInput.id = 'scroll-speed-input';
  speedInput.min = '0';
  speedInput.max = '6000';
  speedInput.step = '1';
  speedInput.value = String(curVals.speed);
  speedRow.appendChild(speedLabel);
  speedRow.appendChild(speedInput);
  body.appendChild(speedRow);
  const halfRow = document.createElement('div');
  halfRow.className = 'field';
  const halfLabel = document.createElement('label');
  halfLabel.textContent = t('xf.halfOpen');
  const halfSelect = document.createElement('select');
  halfSelect.id = 'scroll-halfopen-select';
  for (const v of [0, 1]) {
    const opt = document.createElement('option');
    opt.value = String(v);
    opt.textContent = t(v ? 'xf.halfOpen1' : 'xf.halfOpen0');
    halfSelect.appendChild(opt);
  }
  halfSelect.value = String(curVals.halfOpen ? 1 : 0);
  halfRow.appendChild(halfLabel);
  halfRow.appendChild(halfSelect);
  body.appendChild(halfRow);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.hidden = true;
  body.appendChild(warning);
  const actions = [
    { label: t('ui.cancel') },
    {
      label: t('ui.ok'),
      kind: 'primary',
      onClick: () => {
        const speed = Number(speedInput.value);
        const halfOpen = Number(halfSelect.value);
        if (!Number.isInteger(speed) || speed < 0 || speed > 6000) { warning.textContent = t('toast.scrollSpeedRange'); warning.hidden = false; return false; }
        if (halfOpen !== 0 && halfOpen !== 1) { warning.textContent = t('toast.halfOpenRange'); warning.hidden = false; return false; }
        if (selected) {
          const oldExtra = selected.extra || '';
          const nextExtra = writeExtra(2, 23, { speed, halfOpen }, oldExtra);
          if (nextExtra !== oldExtra) {
            selected.extra = nextExtra;
            selected.dirty = true;
            pushCommand(t('cmd.field', { label: t('scroll.item') }),
              () => { selected.extra = oldExtra; selected.dirty = true; afterMutation(); buildItemPane(); },
              () => { selected.extra = nextExtra; selected.dirty = true; afterMutation(); buildItemPane(); });
            afterMutation();
            buildItemPane();
          }
        } else {
          state.toolVariant['2-23'] = { ...(state.toolVariant['2-23'] || {}), speed, halfOpen };
          toast(t('scroll.setTool', { speed, halfOpen }));
        }
        return true;
      },
    },
  ];
  openModal({ title: t('scroll.title'), body, actions });
}

/** 放置强制卷轴（标记 23）前输入滚屏速度（GM82 ed_place_marker 的 get_integer 问询）；默认沿用上一次输入。 */
function openAutoscrollPlaceDialog(cx, cy, opts = {}) {
  const baseExtra = opts.extra || buildToolExtra(2, 23);
  const baseVals = readExtra(2, 23, baseExtra);
  const initialSpeed = String(baseExtra || '').length >= 3 ? baseVals.speed : 100;
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('scroll.placeHint');
  body.appendChild(hint);
  const row = document.createElement('div');
  row.className = 'field';
  const label = document.createElement('label');
  label.textContent = t('scroll.speed');
  label.htmlFor = 'scroll-place-speed-input';
  const input = document.createElement('input');
  input.type = 'number';
  input.id = 'scroll-place-speed-input';
  input.min = '0';
  input.max = '6000';
  input.step = '1';
  input.value = String(initialSpeed);
  input.setAttribute('aria-label', t('scroll.speed'));
  row.appendChild(label);
  row.appendChild(input);
  body.appendChild(row);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.id = 'scroll-place-speed-warning';
  warning.hidden = true;
  body.appendChild(warning);
  openModal({
    title: t('scroll.placeTitle'),
    body,
    actions: [
      { label: t('ui.cancel') },
      {
        label: t('ui.ok'),
        kind: 'primary',
        id: 'btn-scroll-place-ok',
        onClick: () => {
          const speed = Number(input.value);
          if (!Number.isInteger(speed) || speed < 0 || speed > 6000) {
            warning.textContent = t('toast.scrollSpeedRange');
            warning.hidden = false;
            try { input.focus(); } catch { /* ignore */ }
            return false;
          }
          state.toolVariant['2-23'] = { ...(state.toolVariant['2-23'] || {}), speed };
          const nextExtra = writeExtra(2, 23, { speed, halfOpen: baseVals.halfOpen ? 1 : 0 }, baseExtra);
          placeObject(2, 23, cx, cy, { extra: nextExtra, mouseX: opts.mouseX, skipScrollPrompt: true });
          return true;
        },
      },
    ],
  });
  requestAnimationFrame(() => { try { input.focus(); input.select(); } catch { /* ignore */ } });
}

function autoLinkedValue(lv, item) {
  if (!lv || !item) return 0;
  const c = itemEditorCell(item);
  if (!c) return 0;
  const [cx, cy] = c;
  const left = lv.items.filter((it) => {
    const p = itemEditorCell(it);
    return p && p[0] === cx - 1 && p[1] === cy;
  });
  if (left.some((it) => it.cat === 2 && it.code === 34)) return 1;
  if (left.some((it) => it.cat === 0 && it.code === 24)) return 2;
  return 0;
}

function openSceneControlDialog(item, opts = {}) {
  const lv = state.level;
  if (!lv || !item || item.cat !== 2 || item.code !== 33) { toast(t(state.showCode ? 'scene.selectFirst' : 'scene.selectFirstNoCode'), true); return; }
  const values = readExtra(2, 33, item.extra);
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('scene.dialogHint');
  body.appendChild(hint);
  const addCheck = (id, labelKey, checked) => {
    const row = document.createElement('label');
    row.className = 'chk';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = !!checked;
    row.appendChild(box);
    row.appendChild(document.createTextNode(t(labelKey)));
    body.appendChild(row);
    return box;
  };
  const addSelect = (id, labelKey, options) => {
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    label.textContent = t(labelKey);
    const select = document.createElement('select');
    select.id = id;
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = String(opt.value);
      o.textContent = opt.label;
      select.appendChild(o);
    }
    row.appendChild(label);
    row.appendChild(select);
    body.appendChild(row);
    return select;
  };
  const bgmCheck = addCheck('scene-bgm-change', 'scene.bgmChange', values.bgmChange);
  const bgmSelect = addSelect('scene-bgm-id', 'scene.bgmId', []);
  // 按 BGM 系列分类（optgroup），并补上无音乐 / 当前值等零散条目
  bgmSelect.innerHTML = '';
  const bgmSeen = new Set();
  for (const tab of (MANIFEST.bgmTabs || [])) {
    if (tab.page === 7) continue; // 自定义音乐包（ID 由本地加载决定）不写死在列表里
    const entries = ((MANIFEST.bgmPages || {})[String(tab.page)] || []);
    if (!entries.length) continue;
    const group = document.createElement('optgroup');
    group.label = tab.label;
    for (const e of entries) {
      if (bgmSeen.has(e.id)) continue;
      bgmSeen.add(e.id);
      const o = document.createElement('option');
      o.value = String(e.id);
      o.textContent = e.title + (state.showCode ? ` (#${e.id})` : '');
      group.appendChild(o);
    }
    bgmSelect.appendChild(group);
  }
  const bgmExtras = [];
  const noMusicId = Number(MANIFEST.bgmNoMusic) || 600;
  if (!bgmSeen.has(noMusicId)) bgmExtras.push({ value: noMusicId, label: t(state.showCode ? 'bgm.noMusic' : 'bgm.noMusicNoCode') });
  if (values.bgmId && !bgmSeen.has(values.bgmId)) bgmExtras.push({ value: values.bgmId, label: state.showCode ? '#' + values.bgmId : t('bgm.unknownTrack') });
  if (bgmExtras.length) {
    const group = document.createElement('optgroup');
    group.label = t('scene.bgmOther');
    for (const item of bgmExtras) {
      const o = document.createElement('option');
      o.value = String(item.value);
      o.textContent = item.label;
      group.appendChild(o);
    }
    bgmSelect.appendChild(group);
  }
  bgmSelect.value = String(values.bgmId || 1);
  const bgpCheck = addCheck('scene-bgp-change', 'scene.bgpChange', values.bgpChange);
  const bgpOptions = [];
  for (let id = 1; id <= 33; id++) {
    if (MANIFEST.bgTable && MANIFEST.bgTable[String(id)]) bgpOptions.push({ value: id, label: bgDisplayName(id) + (state.showCode ? ' (#' + id + ')' : '') });
  }
  if (values.bgpId > 0 && !bgpOptions.some((o) => o.value === values.bgpId)) bgpOptions.push({ value: values.bgpId, label: '#' + values.bgpId });
  const bgpSelect = addSelect('scene-bgp-id', 'scene.bgpId', bgpOptions);
  if (values.bgpId > 0) bgpSelect.value = String(values.bgpId);
  // BGP 预览缩略图：随下拉选择实时重绘（复用关卡背景选择页的 640×480 缩略渲染）
  const bgpPreviewWrap = document.createElement('div');
  bgpPreviewWrap.className = 'scene-bgp-preview';
  const bgpPreview = document.createElement('canvas');
  bgpPreview.className = 'bg-thumb';
  bgpPreview.id = 'scene-bgp-preview';
  bgpPreviewWrap.appendChild(bgpPreview);
  body.appendChild(bgpPreviewWrap);
  const updateBgpPreview = () => {
    const id = Math.trunc(Number(bgpSelect.value)) || 0;
    if (id > 0) drawBackgroundThumb(bgpPreview, id).catch(() => {});
  };
  bgpSelect.onchange = updateBgpPreview;
  updateBgpPreview();
  const weatherCheck = addCheck('scene-weather-change', 'scene.weatherChange', values.weatherChange);
  const weatherInputs = {};
  for (const key of WEATHER) {
    const range = WEATHER_RANGES[key];
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    label.textContent = settingLabel(key);
    const wrap = document.createElement('div');
    wrap.className = 'slider-field';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(range.min);
    input.max = String(range.max);
    input.step = '1';
    input.value = String(values[key] ?? 0);
    const num = document.createElement('span');
    num.className = 'range-value';
    num.textContent = input.value;
    input.oninput = () => { num.textContent = input.value; };
    weatherInputs[key] = input;
    wrap.appendChild(input);
    wrap.appendChild(num);
    row.appendChild(label);
    row.appendChild(wrap);
    body.appendChild(row);
  }
  const waterRow = document.createElement('div');
  waterRow.className = 'field';
  const waterLabel = document.createElement('label');
  waterLabel.textContent = t('scene.waterHeight');
  const waterInput = document.createElement('input');
  waterInput.type = 'number';
  waterInput.id = 'scene-water-height';
  waterInput.min = '-64';
  waterInput.max = '61999';
  waterInput.value = String(values.waterHeight);
  waterRow.appendChild(waterLabel);
  waterRow.appendChild(waterInput);
  body.appendChild(waterRow);
  const linkedSelect = addSelect('scene-linked', 'scene.linked', [
    { value: 0, label: t('xf.linked0') }, { value: 1, label: t('xf.linked1') }, { value: 2, label: t('xf.linked2') },
  ]);
  linkedSelect.value = String(values.linked || 0);
  const autoBtn = document.createElement('button');
  autoBtn.type = 'button';
  autoBtn.id = 'scene-auto-link';
  autoBtn.textContent = t('scene.autoLinked');
  autoBtn.onclick = () => { linkedSelect.value = String(autoLinkedValue(lv, item)); };
  body.appendChild(autoBtn);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.hidden = true;
  body.appendChild(warning);
  const actions = [
    { label: t('ui.cancel') },
    {
      label: t('ui.ok'),
      kind: 'primary',
      onClick: () => {
        const vals = {
          bgmChange: bgmCheck.checked ? 1 : 0, bgmId: Math.trunc(Number(bgmSelect.value)),
          bgpChange: bgpCheck.checked ? 1 : 0, bgpId: Math.trunc(Number(bgpSelect.value)),
          linked: Math.trunc(Number(linkedSelect.value)),
          waterHeight: Number(waterInput.value),
          weatherChange: weatherCheck.checked ? 1 : 0,
        };
        if (waterInput.value.trim() === '' || !Number.isFinite(vals.waterHeight)) { warning.textContent = t('toast.waterHeightRange'); warning.hidden = false; return false; }
        for (const key of WEATHER) vals[key] = Math.trunc(Number(weatherInputs[key].value));
        for (const f of extraFields(2, 33)) {
          const err = paramValueError(item, f, vals);
          if (err) { warning.textContent = t(err); warning.hidden = false; return false; }
        }
        const oldExtra = item.extra || '';
        const nextExtra = writeExtra(2, 33, vals, oldExtra);
        if (opts.onCommit) {
          opts.onCommit(nextExtra);
          return true;
        }
        if (nextExtra !== oldExtra) {
          item.extra = nextExtra;
          item.dirty = true;
          pushCommand(t('scene.editCmd'),
            () => { item.extra = oldExtra; item.dirty = true; afterMutation(); buildItemPane(); },
            () => { item.extra = nextExtra; item.dirty = true; afterMutation(); buildItemPane(); });
          afterMutation();
          buildItemPane();
        }
        return true;
      },
    },
  ];
  openModal({ title: t('scene.title'), body, actions, wide: true });
}

function clearScenePreview() {
  const sp = state.scenePreview;
  if (!sp) return;
  state.scenePreview = null;
  const lv = state.level;
  if (!lv) return;
  if (sp.oldHeader) {
    lv.header.background = sp.oldHeader.background;
    lv.header.bgm = sp.oldHeader.bgm;
    lv.header.waterLevel = sp.oldHeader.waterLevel;
  }
  if (sp.oldSettings && sp.oldSettings.length) {
    const curDirty = lv.dirty;
    for (const snap of sp.oldSettings) lv.restoreSetting(snap);
    lv.dirty = curDirty;
  }
}

function toggleScenePreview(item) {
  const lv = state.level;
  if (!lv || !item) return;
  if (state.scenePreview) {
    const same = state.scenePreview.item === item;
    clearScenePreview();
    syncLevelPane();
    buildItemPane();
    requestRender();
    toast(t('scene.previewOff'));
    if (same) return;
  }
  const vals = readExtra(2, 33, item.extra);
  const oldHeader = { background: lv.header.background, bgm: lv.header.bgm, waterLevel: lv.header.waterLevel };
  const wasDirty = lv.dirty;
  const oldSettings = [];
  if (vals.bgpChange) lv.header.background = vals.bgpId;
  if (vals.bgmChange) lv.header.bgm = vals.bgmId;
  if (vals.waterHeight > -64) lv.header.waterLevel = Math.max(0, Math.min(999999, vals.waterHeight));
  if (vals.weatherChange) {
    for (const key of WEATHER) {
      oldSettings.push(lv.captureSetting(key));
      lv.setSetting(key, vals[key]);
    }
    lv.dirty = wasDirty;
  }
  state.scenePreview = { item, oldHeader, oldSettings };
  syncLevelPane();
  buildItemPane();
  requestRender();
  toast(t('scene.previewOn'));
}

function flameDirFromPoint(cellX, cellY, point) {
  if (!point) return 3;
  const dx = point.x - (cellX + 16);
  const dy = point.y - (cellY + 16);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 3 : 2;
  return dy <= 0 ? 0 : 1;
}

function cancelFlameWizard(showToast = true) {
  if (!state.flameWizard) return;
  state.flameWizard = null;
  if (showToast) toast(t('flame.cancelled'));
  requestRender();
}

function handleFlameLeftClick(cx, cy) {
  const lv = state.level;
  if (!lv) return;
  if (!state.flameWizard) {
    if (!isValidObjectPlacement(0, 49, cx * CELL, cy * CELL)) {
      triggerStorageLimitWarning(cx, cy, 0, 49);
      toast(t('toast.placeCoordRange', { min: COORD_MIN, max: COORD_MAX }), true);
      return;
    }
    const conflict = placementConflict(lv.items, 0, 49, cx, cy);
    if (conflict) { toast(t(conflict), true); return; }
    state.flameWizard = { cx, cy, dir: 3 };
    toast(tMobile('flame.stepDir'));
    requestRender();
    return;
  }
  const w = state.flameWizard;
  const dir = flameDirFromPoint(w.cx * CELL, w.cy * CELL, state.mouseWorld);
  const cycle = (state.toolVariant['0-49'] && state.toolVariant['0-49'].cycle !== undefined) ? state.toolVariant['0-49'].cycle : 0;
  state.flameWizard = null;
  const extra = writeExtra(0, 49, { dir, cycle }, '');
  const item = placeObject(0, 49, w.cx, w.cy, { extra });
  if (item) toast(t('flame.placed', { dir: t('xf.fgunDir' + dir) }));
  requestRender();
}

function drawFlamePillars(cx, cy, dir, alpha) {
  const dx = dir === 2 ? -1 : dir === 3 ? 1 : 0;
  const dy = dir === 0 ? -1 : dir === 1 ? 1 : 0;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(255,120,0,.42)';
  ctx.strokeStyle = 'rgb(255,170,60)';
  ctx.lineWidth = 1.5 / state.view.scale;
  for (let i = 1; i <= 3; i++) {
    const x = (cx + dx * i) * CELL;
    const y = (cy + dy * i) * CELL;
    ctx.fillRect(x, y, CELL, CELL);
    ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
  }
  ctx.restore();
}

function drawFlameWizardPreview(lv) {
  const tool = state.tool;
  if (!tool || tool.kind !== 'object' || tool.cat !== 0 || tool.code !== 49) return;
  const w = state.flameWizard;
  const cxCell = w ? w.cx : state.hover.cx;
  const cyCell = w ? w.cy : state.hover.cy;
  if (cxCell < 0 || cyCell < 0) return;
  const dir = flameDirFromPoint(cxCell * CELL, cyCell * CELL, state.mouseWorld);
  if (w) {
    drawObjectIcon({ cat: 0, code: 49, x: 0, y: 0, extra: dir + '0' }, cxCell * CELL, cyCell * CELL);
    drawFlamePillars(cxCell, cyCell, dir, 0.9);
  } else {
    drawFlamePillars(cxCell, cyCell, dir, 0.45);
  }
}

/* ------------------------------------------------------------------ */
/* 分步放置：探照灯 20 / 跳乌龟 35 / 金飞龟 39                          */
/* GM82 的分步流程作为参考；Web 另外提供悬浮参数面板，触屏也能设定全部参数。 */
/* ------------------------------------------------------------------ */

function isStepToolCode(code) {
  return code === 20 || code === 35 || code === 39;
}

function stepWizardHintKey(w) {
  if (!w) return '';
  if (w.code === 20) {
    if (w.stage === 'radius') return 'spot.stepRadius';
    if (w.stage === 'speed') return 'spot.stepSpeed';
    if (w.stage === 'petalRadius') return 'spot.stepPetalRadius';
    return 'spot.stepPetalSpeed';
  }
  if (w.code === 39) return w.stage === 'radius' ? 'goldfly.stepRadius' : 'goldfly.stepCount';
  if (w.code === 35) return 'jump.stepHeight';
  return '';
}

function stepWizardHintParams(w) {
  if (!w) return {};
  if (w.code === 20) {
    if (w.stage === 'speed') return { speed: w.speed };
    if (w.stage === 'petalSpeed') return { speed: w.radiusSpeed };
    return {};
  }
  if (w.code === 39) return { count: w.count };
  if (w.code === 35) return { height: w.jumph };
  return {};
}

function stepWizardHint(w) {
  const key = stepWizardHintKey(w);
  return key ? tMobile(key, stepWizardHintParams(w)) : '';
}

function persistPlaceWizardDefaults(w) {
  if (!w) return;
  if (w.code === 20) {
    state.toolVariant['0-20'] = {
      ...(state.toolVariant['0-20'] || {}),
      isPetal: w.isPetal ? 1 : 0,
      radarSpeed: w.speed,
      maxRadius: w.maxRadius,
      radiusSpeed: w.radiusSpeed,
    };
  } else if (w.code === 35) {
    state.toolVariant['0-35'] = { ...(state.toolVariant['0-35'] || {}), jumph: w.jumph };
  }
}

function nowMs() {
  return (typeof performance !== 'undefined' ? performance.now() : Date.now());
}

function placeWizardAnimated(w) {
  if (!w) return false;
  if (w.code === 20) return w.stage === 'speed' || w.stage === 'petalSpeed';
  if (w.code === 39) return w.stage === 'count';
  return false;
}

const VIEW_PAN_MS = 320;

/** 用三次缓动把镜头从当前位置平滑移到目标位置；手动改镜头会自动取消。 */
function startViewPan(toX, toY) {
  if (!Number.isFinite(toX) || !Number.isFinite(toY)) return;
  const fromX = state.view.x;
  const fromY = state.view.y;
  if (Math.abs(fromX - toX) < 0.01 && Math.abs(fromY - toY) < 0.01) {
    state.viewAnim = null;
    return;
  }
  state.viewAnim = {
    fromX, fromY, toX, toY,
    start: nowMs(), duration: VIEW_PAN_MS,
    lastX: fromX, lastY: fromY, lastScale: state.view.scale,
  };
  requestRender();
}

/** 分步放置时把物件中心移到面板未覆盖的区域，方便观察轨道/运动预览。 */
function panWizardIntoFreeArea() {
  // 自动移动镜头只为移动端把预览/参数面板腾到可见区域；桌面端不移动镜头
  if (!isMobileTouchUi()) return;
  const w = state.placeWizard;
  if (!w) return;
  const panel = $('#wizard-panel');
  const stageRect = stage.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  if (!stageRect || stageRect.width < 40 || stageRect.height < 40) return;
  const panelRect = panel && !panel.classList.contains('hidden') ? panel.getBoundingClientRect() : null;
  const width = canvasRect.width || stageRect.width;
  const height = canvasRect.height || stageRect.height;
  let targetX = canvasRect.left + width * 0.5;
  let targetY = canvasRect.top + height * 0.4;
  if (panelRect) {
    const freeAbove = panelRect.top - canvasRect.top;
    const freeLeft = panelRect.left - canvasRect.left;
    if (freeAbove >= height * 0.32) {
      targetX = canvasRect.left + width * 0.5;
      targetY = canvasRect.top + freeAbove * 0.5;
    } else if (freeLeft >= width * 0.32) {
      targetX = canvasRect.left + freeLeft * 0.5;
      targetY = canvasRect.top + height * 0.35;
    } else {
      targetX = canvasRect.left + width * 0.28;
      targetY = canvasRect.top + height * 0.25;
    }
  }
  targetX = Math.max(canvasRect.left + 24, Math.min(canvasRect.left + width - 24, targetX));
  targetY = Math.max(canvasRect.top + 24, Math.min(canvasRect.top + height - 24, targetY));
  const worldX = w.cx * CELL + CELL / 2;
  const worldY = w.cy * CELL + CELL / 2;
  const scale = state.view.scale;
  startViewPan(
    worldX - (targetX - canvasRect.left) / scale,
    worldY - (targetY - canvasRect.top) / scale,
  );
}


function cancelPlaceWizard(showToast = true) {
  const w = state.placeWizard;
  if (!w) return false;
  state.placeWizard = null;
  if (showToast) {
    const key = w.code === 20 ? 'spot.cancelled' : w.code === 39 ? 'goldfly.cancelled' : 'jump.cancelled';
    toast(t(key));
  }
  renderPlaceWizardPanel();
  requestRender();
  return true;
}

function startPlaceWizard(code, cx, cy) {
  const lv = state.level;
  if (!lv) return false;
  if (!isValidObjectPlacement(0, code, cx * CELL, cy * CELL)) {
    triggerStorageLimitWarning(cx, cy, 0, code);
    toast(t('toast.placeCoordRange', { min: COORD_MIN, max: COORD_MAX }), true);
    return false;
  }
  if (code === 35 && cy === 0) {
    toast(t('toast.jumpturtleTopRow'), true);
    return false;
  }
  const conflict = placementConflict(lv.items, 0, code, cx, cy);
  if (conflict) {
    toast(t(conflict), true);
    return false;
  }
  if (code === 20) {
    const store = state.toolVariant['0-20'] || {};
    const v = readExtra(0, 20, buildToolExtra(0, 20));
    const isPetal = !!v.isPetal;
    const storedMax = store.maxRadius;
    const storedSpeed = store.radiusSpeed;
    state.placeWizard = {
      cat: 0, code: 20, cx, cy, stage: 'radius', isPetal,
      radius: clampStepValue(v.radius, 0, 999),
      angle: clampStepValue(v.startAngle, 0, 359),
      speed: clampStepValue(store.radarSpeed !== undefined ? store.radarSpeed : (v.radarSpeed || 1), 1, 360),
      // 花瓣默认值：GM82 o_edenemyblock 的 rotomr[1]=200 / rotors[1]=1；避免继承 0/0 导致预览无半径变化
      maxRadius: clampStepValue(storedMax !== undefined && storedMax > 0 ? storedMax : (v.maxRadius || 200), 0, 999),
      radiusSpeed: clampStepValue(isPetal
        ? (storedSpeed !== undefined && storedSpeed !== 0 ? storedSpeed : (v.radiusSpeed || 1))
        : 1, -99, 99),
    };
  } else if (code === 39) {
    const v = readExtra(0, 39, buildToolExtra(0, 39));
    state.placeWizard = {
      cat: 0, code: 39, cx, cy, stage: 'radius',
      radius: clampStepValue(v.radius, 0, 999),
      angle: clampStepValue(v.startAngle, 0, 359),
      count: 1,
      rotation: clampStepValue(v.rotation, 0, 1),
    };
  } else if (code === 35) {
    const v = readExtra(0, 35, buildToolExtra(0, 35));
    state.placeWizard = {
      cat: 0, code: 35, cx, cy, stage: 'height',
      jumph: clampStepValue(v.jumph > 0 ? v.jumph : 96, 1, 999),
    };
  } else {
    return false;
  }
  renderPlaceWizardPanel();
  panWizardIntoFreeArea();
  requestRender();
  return true;
}

function finishPlaceWizard() {
  const w = state.placeWizard;
  if (!w) return false;
  let extra = '';
  if (w.code === 20) {
    if (w.isPetal && !(w.maxRadius > 0)) { w.maxRadius = 200; if (!w.radiusSpeed) w.radiusSpeed = 1; }
    extra = writeExtra(0, 20, {
      radius: w.radius,
      startAngle: w.angle,
      radarSpeed: w.speed,
      isPetal: w.isPetal ? 1 : 0,
      maxRadius: w.maxRadius,
      radiusSpeed: w.radiusSpeed,
    }, '');
  } else if (w.code === 39) {
    extra = writeExtra(0, 39, {
      radius: w.radius,
      startAngle: w.angle,
      count: w.count,
      rotation: w.rotation,
    }, '');
  } else if (w.code === 35) {
    extra = writeExtra(0, 35, { jumph: w.jumph }, '');
  }
  persistPlaceWizardDefaults(w);
  state.placeWizard = null;
  renderPlaceWizardPanel();
  const item = placeObject(0, w.code, w.cx, w.cy, { extra });
  if (item) {
    if (w.code === 20) {
      toast(t('spot.placed', { radius: w.radius, angle: w.angle, speed: w.speed }));
    } else if (w.code === 39) {
      toast(t('goldfly.placed', { radius: w.radius, angle: w.angle, count: w.count }));
    } else {
      toast(t('jump.placed', { height: w.jumph }));
    }
  }
  requestRender();
  return !!item;
}

function handleStepToolLeftClick(code, cx, cy) {
  const lv = state.level;
  if (!lv) return;
  const w = state.placeWizard;
  if (!w || w.code !== code) {
    startPlaceWizard(code, cx, cy);
    return;
  }
  const sameCell = cx === w.cx && cy === w.cy;
  if (w.code === 20) {
    if (w.stage === 'radius') {
      if (sameCell) { toast(t('wizard.otherCell')); return; }
      const o = orbitFromCells(w.cx, w.cy, cx, cy);
      w.radius = o.radius;
      w.angle = o.angle;
      w.stage = 'speed';
      w.animStart = nowMs();
    } else if (w.stage === 'speed') {
      if (w.isPetal) {
        w.stage = 'petalRadius';
      } else {
        finishPlaceWizard();
      }
    } else if (w.stage === 'petalRadius') {
      const o = orbitFromCells(w.cx, w.cy, cx, cy);
      w.maxRadius = o.radius;
      w.stage = 'petalSpeed';
      w.animStart = nowMs();
    } else if (w.stage === 'petalSpeed') {
      finishPlaceWizard();
    }
  } else if (w.code === 39) {
    if (w.stage === 'radius') {
      if (sameCell) { toast(t('wizard.otherCell')); return; }
      const o = orbitFromCells(w.cx, w.cy, cx, cy);
      w.radius = o.radius;
      w.angle = o.angle;
      w.stage = 'count';
      w.animStart = nowMs();
    } else {
      finishPlaceWizard();
    }
  } else if (w.code === 35) {
    const height = jumpHeightFromCells(w.cy, cy);
    if (height === null) {
      toast(t('jump.stepHeight', { height: w.jumph }));
      return;
    }
    w.jumph = height;
    finishPlaceWizard();
  }
  renderPlaceWizardPanel();
  requestRender();
}

function setPlaceWizardStep(step) {
  const v = normalizeWizardStep(step);
  if (state.placeWizardStep === v) return;
  state.placeWizardStep = v;
  try { localStorage.setItem(WIZARD_STEP_KEY, String(v)); } catch { /* ignore */ }
  const el = $('#wizard-panel');
  if (!el) return;
  for (const btn of el.querySelectorAll('.wizard-step-btn')) {
    const on = Number(btn.dataset.step) === v;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const num of el.querySelectorAll('input.wizard-number')) {
    const trueMin = Number(num.dataset.trueMin);
    num.min = String(firstStepMultiple(Number.isFinite(trueMin) ? trueMin : 0, v));
    num.step = String(v);
  }
}

function adjustPlaceWizardWheel(dir) {
  const w = state.placeWizard;
  if (!w) return false;
  const step = normalizeWizardStep(state.placeWizardStep);
  const delta = dir * step;
  if (w.code === 20 && w.stage === 'speed') {
    w.speed = wrapSpinSpeed(w.speed, delta);
  } else if (w.code === 20 && w.stage === 'petalSpeed') {
    w.radiusSpeed = clampStepValue(w.radiusSpeed + delta, -99, 99);
    w.animStart = nowMs();
  } else if (w.code === 39 && w.stage === 'count') {
    w.count = clampStepValue(w.count + delta, 1, 360);
  } else {
    return false;
  }
  renderPlaceWizardPanel();
  requestRender();
  return true;
}

function addWizardCheck(root, label, checked, onChange) {
  const row = document.createElement('label');
  row.className = 'wizard-check';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = !!checked;
  box.onchange = () => onChange(box.checked);
  row.appendChild(box);
  row.appendChild(document.createTextNode(label));
  root.appendChild(row);
}

function renderPlaceWizardPanel() {
  const el = $('#wizard-panel');
  if (!el) return;
  const w = state.placeWizard;
  if (!w) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = '';
  const label = itemDisplayName(0, w.code) || codeLabel(0, w.code);
  el.setAttribute('aria-label', t('wizard.title', { label }));

  const head = document.createElement('div');
  head.className = 'wizard-head';
  const title = document.createElement('strong');
  title.textContent = t('wizard.title', { label });
  head.appendChild(title);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'wizard-close';
  close.textContent = '×';
  close.title = t('ui.cancel');
  close.setAttribute('aria-label', t('ui.cancel'));
  close.onclick = () => cancelPlaceWizard();
  head.appendChild(close);
  el.appendChild(head);

  const hint = document.createElement('div');
  hint.className = 'wizard-hint';
  hint.textContent = stepWizardHint(w);
  el.appendChild(hint);

  const refreshHint = () => { hint.textContent = stepWizardHint(w); };

  const stepRow = document.createElement('div');
  stepRow.className = 'wizard-step-row';
  stepRow.setAttribute('role', 'group');
  stepRow.setAttribute('aria-label', t('wizard.stepTitle'));
  const stepLabel = document.createElement('span');
  stepLabel.className = 'wizard-step-label';
  stepLabel.textContent = t('wizard.step');
  stepLabel.title = t('wizard.stepTitle');
  stepRow.appendChild(stepLabel);
  for (const step of WIZARD_STEP_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wizard-step-btn' + (state.placeWizardStep === step ? ' active' : '');
    btn.textContent = String(step);
    btn.dataset.step = String(step);
    btn.title = `${step}px`;
    btn.setAttribute('aria-pressed', state.placeWizardStep === step ? 'true' : 'false');
    btn.setAttribute('aria-label', `${t('wizard.step')} ${step}px`);
    btn.onclick = () => setPlaceWizardStep(step);
    stepRow.appendChild(btn);
  }
  el.appendChild(stepRow);

  if (w.code === 20) {
    addWizardCheck(el, t('spot.petal'), w.isPetal, (checked) => {
      w.isPetal = checked;
      if (!checked && (w.stage === 'petalRadius' || w.stage === 'petalSpeed')) w.stage = 'speed';
      if (checked && w.maxRadius < 1) w.maxRadius = 200;
      if (checked && !w.radiusSpeed) w.radiusSpeed = 1;
      renderPlaceWizardPanel();
      requestRender();
    });
  } else if (w.code === 39) {
    addWizardCheck(el, t('wizard.clockwise'), !!w.rotation, (checked) => {
      w.rotation = checked ? 1 : 0;
      refreshHint();
      requestRender();
    });
  }

  const fields = [];
  if (w.code === 20) {
    const resetPetalAnim = () => { if (w.stage === 'petalSpeed') w.animStart = nowMs(); };
    fields.push(
      { labelKey: 'xf.radius', min: 0, max: 999, get: () => w.radius, set: (v) => { w.radius = v; resetPetalAnim(); } },
      { labelKey: 'xf.startAngle', min: 0, max: 359, get: () => w.angle, set: (v) => { w.angle = v; } },
      { labelKey: 'xf.radarSpeed', min: 1, max: 360, get: () => w.speed, set: (v) => { w.speed = v; resetPetalAnim(); } },
    );
    if (w.isPetal) {
      fields.push(
        { labelKey: 'xf.maxRadius', min: 0, max: 999, get: () => w.maxRadius, set: (v) => { w.maxRadius = v; resetPetalAnim(); } },
        { labelKey: 'xf.radiusSpeed', min: -99, max: 99, get: () => w.radiusSpeed, set: (v) => { w.radiusSpeed = v; resetPetalAnim(); } },
      );
    }
  } else if (w.code === 39) {
    fields.push(
      { labelKey: 'xf.radius', min: 0, max: 999, get: () => w.radius, set: (v) => { w.radius = v; } },
      { labelKey: 'xf.startAngle', min: 0, max: 359, get: () => w.angle, set: (v) => { w.angle = v; } },
      { labelKey: 'xf.count', min: 1, max: 360, get: () => w.count, set: (v) => { w.count = v; } },
    );
  } else if (w.code === 35) {
    fields.push({ labelKey: 'xf.jumph', min: 1, max: 999, get: () => w.jumph, set: (v) => { w.jumph = v; } });
  }

  for (const f of fields) {
    const row = document.createElement('div');
    row.className = 'wizard-row';
    const headRow = document.createElement('div');
    headRow.className = 'wizard-row-head';
    const labelEl = document.createElement('span');
    labelEl.textContent = t(f.labelKey);
    headRow.appendChild(labelEl);
    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'wizard-number';
    num.dataset.trueMin = String(f.min);
    num.min = String(firstStepMultiple(f.min, state.placeWizardStep));
    num.max = String(f.max);
    num.step = String(state.placeWizardStep);
    num.value = String(f.get());
    num.setAttribute('aria-label', t(f.labelKey));
    headRow.appendChild(num);
    row.appendChild(headRow);
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(f.min);
    range.max = String(f.max);
    range.step = '1';
    range.value = String(f.get());
    range.setAttribute('aria-label', t(f.labelKey));
    row.appendChild(range);
    range.addEventListener('input', () => {
      const raw = clampStepValue(range.value, f.min, f.max);
      const v = clampStepValue(quantizeStepValue(raw, f.min, f.max, state.placeWizardStep), f.min, f.max);
      f.set(v);
      num.value = String(v);
      range.value = String(v);
      refreshHint();
      requestRender();
    });
    range.addEventListener('keydown', (e) => {
      let direction = 0;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') direction = -1;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') direction = 1;
      if (!direction) return;
      e.preventDefault();
      const v = stepRangeValue(range.value, f.min, f.max, state.placeWizardStep, direction);
      f.set(v);
      num.value = String(v);
      range.value = String(v);
      refreshHint();
      requestRender();
    });
    num.addEventListener('input', () => {
      if (num.value === '' || !Number.isFinite(Number(num.value))) return;
      const v = clampStepValue(num.value, f.min, f.max);
      f.set(v);
      range.value = String(v);
      refreshHint();
      requestRender();
    });
    num.addEventListener('change', () => {
      const v = clampStepValue(num.value, f.min, f.max);
      f.set(v);
      num.value = String(v);
      range.value = String(v);
      refreshHint();
      requestRender();
    });
    el.appendChild(row);
  }

  const actions = document.createElement('div');
  actions.className = 'wizard-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = t('ui.cancel');
  cancel.onclick = () => cancelPlaceWizard();
  actions.appendChild(cancel);
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'primary';
  done.textContent = t('wizard.finish');
  done.onclick = () => finishPlaceWizard();
  actions.appendChild(done);
  el.appendChild(actions);
}

function drawWizardLabel(text, x, y) {
  const scale = state.view.scale;
  ctx.save();
  ctx.font = `bold ${11 / scale}px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(3, 11 * 0.34) / scale;
  ctx.strokeStyle = PROP_TEXT_OUTLINE;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = PROP_TEXT_FILL;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawPlaceWizardPreview(lv) {
  const w = state.placeWizard;
  if (!w) return;
  const scale = state.view.scale;
  const ex = w.cx * CELL;
  const ey = w.cy * CELL;
  const ccx = ex + 16;
  const ccy = ey + 16;
  const pseudo = { cat: 0, code: w.code, x: 0, y: 0, extra: '' };
  const drawCenter = () => {
    if (!drawObjectIcon(pseudo, ex, ey, 0.95)) drawPlaceholder(pseudo, ex, ey, 0.95);
  };
  const drawCircle = (radius, color, dash = false) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 / scale;
    if (dash) ctx.setLineDash([6 / scale, 4 / scale]);
    ctx.beginPath();
    ctx.arc(ccx, ccy, Math.max(0, radius), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };
  const drawLine = (tx, ty, color) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 / scale;
    ctx.beginPath();
    ctx.moveTo(ccx, ccy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.restore();
  };
  const hoverValid = state.hover && state.hover.cx >= 0 && state.hover.cy >= 0;
  const hover = hoverValid ? orbitFromCells(w.cx, w.cy, state.hover.cx, state.hover.cy) : null;
  const hoverX = hoverValid ? state.hover.cx * CELL + 16 : ccx;
  const hoverY = hoverValid ? state.hover.cy * CELL + 16 : ccy;
  const animSec = w.animStart ? Math.max(0, (nowMs() - w.animStart) / 1000) : 0;

  if (w.code === 20) {
    drawCenter();
    if (w.stage === 'radius' && hover && !(state.hover.cx === w.cx && state.hover.cy === w.cy)) {
      drawLine(hoverX, hoverY, 'rgba(255,200,100,.85)');
      drawCircle(hover.radius, 'rgba(255,240,160,.85)');
      const a = (hover.angle * Math.PI) / 180;
      drawPanoSprite('s_roto', 0, ccx + hover.radius * Math.cos(a), ccy - hover.radius * Math.sin(a));
      drawWizardLabel(t('wizard.orbit', { radius: hover.radius, angle: hover.angle }), ex + 2, ey + 46);
    } else if (w.stage === 'petalRadius' && hover) {
      drawCircle(w.radius, 'rgba(255,240,160,.85)');
      drawLine(hoverX, hoverY, 'rgba(255,140,60,.9)');
      drawCircle(hover.radius, 'rgba(255,140,60,.85)', true);
      drawWizardLabel(t('wizard.orbit', { radius: hover.radius, angle: hover.angle }), ex + 2, ey + 46);
    } else {
      let curRadius = w.radius;
      let spinDeg = 0;
      if (w.isPetal && w.stage === 'petalSpeed') {
        // GM82 花瓣预览：从初始半径起按 |radiusSpeed| px/帧在 0..maxRadius 往返，同时按 speed 旋转
        const frames = animSec * 60;
        curRadius = petalRadiusAt(w.radius, w.maxRadius, w.radiusSpeed, frames);
        spinDeg = frames * w.speed;
        drawCircle(w.maxRadius, 'rgba(255,140,60,.65)', true);
        drawCircle(curRadius, 'rgba(255,180,80,.95)');
      } else {
        drawCircle(w.radius, 'rgba(255,240,160,.85)');
        if (w.isPetal) drawCircle(w.maxRadius, 'rgba(255,140,60,.75)', true);
        spinDeg = (w.stage === 'speed' || w.stage === 'petalSpeed') ? animSec * 60 * w.speed : 0;
      }
      const a = (((w.angle + spinDeg) % 360) * Math.PI) / 180;
      drawPanoSprite('s_roto', 0, ccx + curRadius * Math.cos(a), ccy - curRadius * Math.sin(a));
      drawWizardLabel(w.isPetal
        ? t('spot.petalLabel', { radius: w.radius, speed: w.radiusSpeed })
        : t('spot.trackLabel', { radius: w.radius, speed: w.speed }), ex + 2, ey + 46);
    }
  } else if (w.code === 39) {
    drawCenter();
    const radius = w.stage === 'radius' && hover && !(state.hover.cx === w.cx && state.hover.cy === w.cy) ? hover.radius : w.radius;
    const angle = w.stage === 'radius' && hover && !(state.hover.cx === w.cx && state.hover.cy === w.cy) ? hover.angle : w.angle;
    if (w.stage === 'radius' && hover) drawLine(hoverX, hoverY, 'rgba(255,220,120,.85)');
    drawCircle(radius, 'rgba(255,220,120,.8)');
    if (w.stage === 'radius') {
      const a = (angle * Math.PI) / 180;
      drawPanoSprite('s_troopagoldfly', 1, ccx + radius * Math.cos(a), ccy - radius * Math.sin(a));
      drawWizardLabel(t('wizard.orbit', { radius, angle }), ex + 2, ey + 46);
    } else {
      const count = Math.max(1, Math.min(60, w.count));
      const dirSign = w.rotation ? -1 : 1;
      const start = (angle * Math.PI) / 180 + dirSign * animSec * (Math.PI / 3);
      for (let i = 0; i < count; i++) {
        const a = start + (Math.PI * 2 * i) / Math.max(1, w.count);
        drawPanoSprite('s_troopagoldfly', 1, ccx + radius * Math.cos(a), ccy - radius * Math.sin(a));
      }
      drawWizardLabel(t('goldfly.trackLabel', { count: w.count, radius }), ex + 2, ey + 46);
    }
  } else if (w.code === 35) {
    drawCenter();
    let jumph = w.jumph;
    if (hoverValid) {
      const h = jumpHeightFromCells(w.cy, state.hover.cy);
      if (h !== null) jumph = h;
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.85)';
    ctx.lineWidth = 2 / scale;
    ctx.setLineDash([5 / scale, 3 / scale]);
    ctx.beginPath();
    ctx.moveTo(ex + 16, ey);
    ctx.lineTo(ex + 16, ey - jumph);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    // GM82 o_edenemyblock：目标高度处画半透明的本体精灵（s_enemiesbank 帧 34），不画椭圆
    drawPanoSprite('s_enemiesbank', 34, ex + 16, ey - jumph + 32, { alpha: 0.5 });
    drawWizardLabel(String(jumph), ex + 20, ey - jumph - 8);
  }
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

function isDirtyLevel() {
  return !!(state.level && state.level.dirty);
}

async function confirmDiscard(actionLabel) {
  if (!isDirtyLevel()) return true;
  return confirmModal(t('confirm.discard', { action: actionLabel }), {
    okLabel: t('confirm.discardOk'),
    danger: true,
  });
}

/* ------------------------------------------------------------------ */
/* 关卡装载 / 新建                                                      */
/* ------------------------------------------------------------------ */

async function loadFromFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await loadBytes(bytes, file.name);
  } catch (err) {
    console.error(err);
    toast(t('toast.openFailed', { msg: err.message }), true);
  }
}

async function loadBytes(bytes, name, { fileHandle = null } = {}) {
  try {
    const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    const { text, encoding, gzipped } = await decodeLevelFile(copy, name);
    const level = Level.parse(text, name);
    cancelPendingClick();
    clearScenePreview();
    state.level = level;
    state.level.encoding = encoding;
    state.fileName = name;
    state.encoding = encoding;
    state.gzipped = gzipped;
    state.fileHandle = fileHandle || null;
    state.savedToFile = null;
    state.originalBytes = copy;
    state.originalName = name;
    const ver = level.settings.has('version') ? Number(level.settings.get('version').value) : null;
    state.originalIsOld = ver == null || !Number.isFinite(ver) || ver <= 1712;
    state.backupDone = false;
    state.selected = null;
    state.undo = [];
    state.redo = [];
    state.tool = { kind: 'block', id: 1 };
    state.hover = { cx: -1, cy: -1 };
    state.hoverActive = false;
    state.lastPointerDown = null;
    state.suppressClick = false;
    state.pipeWizard = null;
    state.accurate = null;
    state.regionDrag = null;
    state.flameWizard = null;
    state.placeWizard = null;
    state.objectDrag = null;
    renderPlaceWizardPanel();
    state.scenePreview = null;
    state.itemDrag = null;
    state.eHeld = false;
    resetSelectionState();
    state.scrollKeys.clear();
    state.waterKeys.clear();
    clearTimeout(state.waterCommitTimer);
    state.waterSession = null;
    state.deleteMode = false;
    state.fillMode = null;
    state.fillDrag = null;
    updateFillUI();
    state.toolReadyAt = 0;
    state.toolVariant = {};
    state.cpIndex = -1;
    state.middleClick = null;
    state.bgAnim = { cloudDrift: 0, waterAlpha: 1, tick: 0, lastTs: 0, lastBid: -1 };
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    updateDeleteModeUI();
    updateImitatorUI();
    toast(t('toast.opened', {
      name,
      fmt: t(gzipped ? 'fmt.gzip' : 'fmt.plain'),
      enc: encoding === 'gb18030' ? t('enc.gb18030') : t('enc.utf8'),
    }));
    return true;
  } catch (err) {
    console.error(err);
    toast(t('toast.openFailed', { msg: err.message }), true);
    return false;
  }
}

function newLevel() {
  try {
    cancelPendingClick();
    const level = Level.parse(blankLevelText(), 'New Level.smwl');
    clearScenePreview();
    state.level = level;
    state.fileName = 'New Level.smwl';
    state.encoding = 'utf-8';
    state.gzipped = true;
    state.fileHandle = null;
    state.savedToFile = null;
    state.originalBytes = null;
    state.originalName = '';
    state.originalIsOld = false;
    state.backupDone = false;
    state.selected = null;
    state.undo = [];
    state.redo = [];
    state.tool = { kind: 'block', id: 1 };
    state.lastPointerDown = null;
    state.suppressClick = false;
    state.pipeWizard = null;
    state.accurate = null;
    state.regionDrag = null;
    state.flameWizard = null;
    state.placeWizard = null;
    state.objectDrag = null;
    renderPlaceWizardPanel();
    state.scenePreview = null;
    state.itemDrag = null;
    state.eHeld = false;
    resetSelectionState();
    state.scrollKeys.clear();
    state.waterKeys.clear();
    clearTimeout(state.waterCommitTimer);
    state.waterSession = null;
    state.deleteMode = false;
    state.fillMode = null;
    state.fillDrag = null;
    updateFillUI();
    state.toolReadyAt = 0;
    state.toolVariant = {};
    state.cpIndex = -1;
    state.middleClick = null;
    state.bgAnim = { cloudDrift: 0, waterAlpha: 1, tick: 0, lastTs: 0, lastBid: -1 };
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    updateDeleteModeUI();
    updateImitatorUI();
    toast(t('toast.newLevel', { w: 3200, h: 480 }));
  } catch (err) {
    toast(t('toast.openFailed', { msg: err.message }), true);
  }
}

async function requestNewLevel() {
  if (!(await confirmDiscard(t('action.new')))) return;
  newLevel();
}

function loadFromHandle(handle) {
  return handle.getFile().then((file) => file.arrayBuffer()).then((buf) => loadBytes(new Uint8Array(buf), handle.name, { fileHandle: handle }));
}

/** 打开按钮：优先 File System Access API（保留可写句柄），否则回退隐藏 file input */
async function requestOpenLevel() {
  if (!(await confirmDiscard(t('action.open')))) return;
  if (typeof window.showOpenFilePicker === 'function') {
    try {
      const handles = await window.showOpenFilePicker({
        multiple: false,
        types: [{
          description: t('open.fileType'),
          accept: { 'application/octet-stream': ['.smwl', '.mfl', '.smwlx'] },
        }],
      });
      if (handles && handles[0]) await loadFromHandle(handles[0]);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('showOpenFilePicker failed; falling back to file input', err);
    }
  }
  $('#file-input').click();
}

/* ------------------------------------------------------------------ */
/* 保存                                                                 */
/* ------------------------------------------------------------------ */

function baseName() {
  return (state.fileName || 'untitled.smwl').replace(/\.(smwl|mfl|smwlx|txt)$/i, '');
}

function downloadBytes(name, bytes, mime = 'application/octet-stream') {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function normalizeSaveMode(mode) {
  if (mode === false) return 'smwlx';
  if (mode === true || mode == null) return 'gzip';
  if (mode === 'gzip' || mode === 'smwl-plain' || mode === 'smwlx') return mode;
  return 'gzip';
}

function saveModeExtension(mode) {
  return mode === 'smwlx' ? '.smwlx' : '.smwl';
}

function shouldBackupOld() {
  return !!(state.level && state.originalIsOld && !state.backupDone && state.originalBytes && state.originalBytes.length);
}

function backupOriginalIfNeeded() {
  if (!shouldBackupOld()) return null;
  const base = state.originalName || state.fileName || 'untitled.smwl';
  const backupName = base + '.bak.smwl';
  downloadBytes(backupName, state.originalBytes);
  state.backupDone = true;
  return backupName;
}

function recordSaveHistory(name, bytes, format) {
  if (state.historyLimit <= 0) return;
  addHistoryEntry({ name, format, bytes, limit: state.historyLimit })
    .then(() => { if (typeof renderHistoryList === 'function') renderHistoryList(); })
    .catch((err) => console.warn('save history unavailable:', err));
}

/** 保存/导出关卡。
 * mode: 'gzip'（压缩 .smwl）| 'smwl-plain'（明文 .smwl，压缩关闭时）| 'smwlx'（明文 .smwlx）
 * 兼容旧调用：true= gzip，false= smwlx。
 * 优先 File System Access API 写回已选文件；不可用时回退浏览器下载。
 */
async function saveLevel(mode = 'gzip', { saveAs = false } = {}) {
  if (!state.level) { toast(t('toast.noLevel'), true); return false; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  mode = normalizeSaveMode(mode);
  if (state.saving) return false;
  state.saving = true;
  try {
    const text = state.level.serialize();
    const bytes = await encodeLevelFile(text, { compress: mode === 'gzip' });
    const ext = saveModeExtension(mode);
    const kind = t(mode === 'gzip' ? 'fmt.gzip' : 'fmt.plain');
    let wrote = false;
    let name = '';
    let backupName = null;
    let handle = state.fileHandle;
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        if (saveAs || !handle) {
          handle = await window.showSaveFilePicker({
            suggestedName: baseName() + ext,
            types: [{
              description: t('save.fileType'),
              accept: { 'application/octet-stream': [ext] },
            }],
          });
        }
        if (handle) {
          if (typeof handle.queryPermission === 'function') {
            let perm = await handle.queryPermission({ mode: 'readwrite' });
            if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
              perm = await handle.requestPermission({ mode: 'readwrite' });
            }
            if (perm !== 'granted') throw new DOMException('write permission denied', 'NotAllowedError');
          }
          backupName = backupOriginalIfNeeded();
          const writable = await handle.createWritable();
          await writable.write(bytes);
          await writable.close();
          state.fileHandle = handle;
          wrote = true;
          name = handle.name || (baseName() + ext);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
        console.warn('File System Access save failed; falling back to download', err);
        if (wrote) throw err;
        handle = null;
      }
    }
    if (!wrote) {
      state.fileHandle = null;
      name = baseName() + ext;
      backupName = backupOriginalIfNeeded();
      downloadBytes(name, bytes);
    }
    state.fileName = name;
    state.gzipped = mode === 'gzip';
    state.encoding = 'utf-8';
    state.level.encoding = 'utf-8';
    state.savedToFile = wrote;
    state.level.dirty = false;
    updateLevelInfo();
    updateStatus();
    recordSaveHistory(name, bytes, mode);
    const backupNote = backupName ? ' · ' + t('toast.backup', { name: backupName }) : '';
    if (wrote) {
      toast(t('toast.savedFile', { name, bytes: bytes.length, kind }) + backupNote);
    } else {
      toast(t('toast.saved', { name, bytes: bytes.length, kind }) + backupNote);
    }
    return true;
  } catch (err) {
    console.error(err);
    toast(t('toast.saveFailed', { msg: err.message }), true);
    return false;
  } finally {
    state.saving = false;
  }
}

function saveCurrent() {
  return saveLevel(state.compressSave ? 'gzip' : 'smwl-plain');
}

function exportJson() {
  if (!state.level) { toast(t('toast.noLevel'), true); return; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  const json = JSON.stringify(state.level.toJSON(), null, 2);
  downloadBytes(`${baseName()}.json`, new TextEncoder().encode(json), 'application/json');
  toast(t('toast.json'));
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
/* 调色板                                                               */
/* ------------------------------------------------------------------ */

/** 以 bank 帧内容包围盒生成调色板图标层（bg-image / size / position） */
function paletteIconLayer(bank, frame, boxSize, inner) {
  const size = (MANIFEST.bankSizes || {})[bank];
  const box = ((MANIFEST.bankFrames || {})[bank] || [])[frame];
  if (!size || !box) return null;
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  if (bw <= 0 || bh <= 0) return null;
  const scale = Math.min(boxSize / bw, boxSize / bh);
  return {
    image: `url("${SPRITE_BASE}${bank}/${frame}.png")`,
    size: `${size[0] * scale}px ${size[1] * scale}px`,
    pos: `${(inner - bw * scale) / 2 - box[0] * scale}px ${(inner - bh * scale) / 2 - box[1] * scale}px`,
  };
}

/** 运输桥调色板格：桥条（样式）+ 方向标记（类型）叠放，对应 GM82 标记页末行 6 格 */
function applyBridgePaletteIcon(cell, style, type, cellSize) {
  const inner = cellSize - 2;
  const boxSize = Math.max(16, cellSize - 6);
  const layers = [
    paletteIconLayer('s_platformlabels', type, boxSize, inner),
    paletteIconLayer('s_platforms', style, boxSize, inner),
  ].filter(Boolean);
  if (!layers.length) {
    cell.innerHTML = '<span class="empty">25</span>';
    return;
  }
  cell.style.backgroundImage = layers.map((l) => l.image).join(', ');
  cell.style.backgroundSize = layers.map((l) => l.size).join(', ');
  cell.style.backgroundPosition = layers.map((l) => l.pos).join(', ');
  cell.style.imageRendering = 'pixelated';
}

/** 游鱼 40 / 飞鱼 41 区域：复刻 GM82 ed_enemy_draw 的水面渐变 + 三条鱼残影。 */
function applyFishAreaPaletteIcon(cell, code, cellSize) {
  const wrap = document.createElement('div');
  wrap.className = 'palette-fisharea';
  wrap.style.left = '1px';
  wrap.style.top = '1px';
  wrap.style.transform = `scale(${(cellSize - 2) / 64})`;
  const addBox = (left, top, width, height, background) => {
    const el = document.createElement('div');
    el.className = 'palette-fisharea-box';
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.width = width + 'px';
    el.style.height = height + 'px';
    el.style.background = background;
    wrap.appendChild(el);
  };
  const addImg = (name, left, top, width, height, opacity) => {
    const img = document.createElement('img');
    img.src = SPRITE_BASE + name;
    img.alt = '';
    img.draggable = false;
    img.style.left = left + 'px';
    img.style.top = top + 'px';
    img.style.width = width + 'px';
    img.style.height = height + 'px';
    img.style.opacity = String(opacity);
    wrap.appendChild(img);
  };
  const addFish = (x, y, scale, opacity) => {
    // s_fish1 帧尺寸 33x34，原点 (16,17)：GM82 draw_sprite_ext 的落点是原点位置
    addImg('s_fish1/0.png', x - 16 * scale, y - 17 * scale, 33 * scale, 34 * scale, opacity);
  };
  if (code === 40) {
    addBox(10, 16, 44, 40, 'linear-gradient(to bottom, rgb(120,145,180), rgb(85,105,140))');
    addBox(14, 15, 39, 4, 'rgb(120,145,180)');
    addImg('s_waterlittle/0.png', 10, -16, 32 * 1.4, 32, 1);
    addFish(28, 31, 0.9, 0.25);
    addFish(34, 34, 0.9, 0.5);
    addFish(40, 37, 0.9, 0.8);
  } else {
    addBox(12, 42, 41, 16, 'linear-gradient(to bottom, rgb(105,160,220), rgb(55,105,175))');
    addBox(12, 41, 43, 4, 'rgb(105,160,220)');
    addImg('s_waterlittle/0.png', 12, 10, 32 * 1.28, 32, 1);
    addFish(24, 25, 0.9, 0.25);
    addFish(29, 21, 0.9, 0.5);
    addFish(32, 19, 0.95, 1);
  }
  cell.appendChild(wrap);
}

/** 通道（PASSAGE）调色板格：用方块 5/6/7/8 拼 2×2 水管，对应 GM82 标记页首格 */
function applyPipePaletteIcon(cell, cellSize) {
  const infos = [5, 6, 7, 8].map((id) => MANIFEST.blockCells[String(id)]);
  const inner = cellSize - 2;
  if (infos.some((x) => !x)) {
    cell.style.backgroundImage = `url("${SPRITE_BASE}s_enemiesblock2/0.png")`;
    cell.style.backgroundSize = '32px 32px';
    cell.style.backgroundPosition = 'center';
    cell.style.imageRendering = 'pixelated';
    return;
  }
  const gap = 2;
  const tile = Math.max(8, Math.floor((inner - gap) / 2));
  const total = tile * 2 + gap;
  const x0 = Math.floor((inner - total) / 2);
  const y0 = Math.floor((inner - total) / 2);
  const scale = tile / CELL;
  const quads = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const images = [];
  const sizes = [];
  const positions = [];
  infos.forEach((info, i) => {
    const [qx, qy] = quads[i];
    images.push(`url("${SHEET_URL}")`);
    sizes.push(`${384 * scale}px ${1312 * scale}px`);
    positions.push(`${x0 + qx * (tile + gap) - info.x * scale}px ${y0 + qy * (tile + gap) - info.y * scale}px`);
  });
  cell.style.backgroundImage = images.join(', ');
  cell.style.backgroundSize = sizes.join(', ');
  cell.style.backgroundPosition = positions.join(', ');
  cell.style.imageRendering = 'pixelated';
}

/** 方块图标：调色板与最近使用共用（不处理角标/灯泡）。 */
function applyBlockPaletteIcon(cell, id, cellSize, { showCode = false } = {}) {
  const info = MANIFEST.blockCells[String(id)];
  if (!info) {
    cell.innerHTML = `<span class="empty">${showCode ? id : ''}</span>`;
    return;
  }
  const scale = cellSize / CELL;
  if (id === 85) {
    cell.style.backgroundImage = `url("${SPRITE_BASE}s_block85/0.png"), url("${SHEET_URL}")`;
    cell.style.backgroundSize = `${CELL * scale}px ${CELL * scale}px, ${384 * scale}px ${1312 * scale}px`;
    cell.style.backgroundPosition = `0 0, ${-info.x * scale}px ${-info.y * scale}px`;
  } else {
    cell.style.backgroundImage = `url("${SHEET_URL}")`;
    cell.style.backgroundSize = `${384 * scale}px ${1312 * scale}px`;
    cell.style.backgroundPosition = `${-info.x * scale}px ${-info.y * scale}px`;
  }
  cell.style.imageRendering = 'pixelated';
}

/** 物件图标：调色板与最近使用共用（不处理角标/灯泡/选中态）。 */
function applyObjectPaletteIcon(cell, cat, code, cellSize, {
  bridgeType = undefined,
  bridgeStyle = currentBridgeStyle(),
  showCode = false,
} = {}) {
  if (bridgeType !== undefined) {
    applyBridgePaletteIcon(cell, bridgeStyle, bridgeType, cellSize);
    return;
  }
  if (cat === 1 && code === 42) {
    // 模仿者：面板里画默认方块 1
    const info = MANIFEST.blockCells['1'];
    if (info) {
      const scale = (cellSize - 4) / CELL;
      const inner = cellSize - 2;
      cell.style.backgroundImage = `url("${SHEET_URL}")`;
      cell.style.backgroundSize = `${384 * scale}px ${1312 * scale}px`;
      cell.style.backgroundPosition = `${(inner - 32 * scale) / 2 - info.x * scale}px ${(inner - 32 * scale) / 2 - info.y * scale}px`;
      cell.style.imageRendering = 'pixelated';
    }
    return;
  }
  if (cat === 0 && (code === 40 || code === 41)) {
    applyFishAreaPaletteIcon(cell, code, cellSize);
    return;
  }
  const icon = iconFor(cat, code, {
    palette: true,
    assist: state.colorAssist,
    lava: state.level && state.level.getSetting('lava', 0) ? 1 : 0,
    ...currentVariantValues(cat, code),
  });
  if (!icon) {
    cell.innerHTML = `<span class="empty">${showCode ? code : ''}</span>`;
    return;
  }
  const sizes = MANIFEST.bankSizes || {};
  const boxes = MANIFEST.bankFrames || {};
  const box = (boxes[icon.bank] || [])[icon.frame];
  const size = sizes[icon.bank];
  if (box && size) {
    // 按内容包围盒裁剪：景物库里 320x372 的画布只有 32x32 是图标，直接缩会看不见
    // manifest 里的 box 是 PIL getbbox 的 [left, top, right, bottom]，要换算成宽高再居中
    const bw = box[2] - box[0];
    const bh = box[3] - box[1];
    const inner = cellSize - 2;
    const iconBox = Math.max(14, Math.min(44, cellSize - 4));
    const scale = paletteIconScale(bw, bh, iconBox);
    cell.style.backgroundImage = `url("${SPRITE_BASE}${icon.bank}/${icon.frame}.png")`;
    cell.style.backgroundSize = `${size[0] * scale}px ${size[1] * scale}px`;
    cell.style.backgroundPosition =
      `${(inner - bw * scale) / 2 - box[0] * scale}px ${(inner - bh * scale) / 2 - box[1] * scale}px`;
    cell.style.imageRendering = 'pixelated';
  } else {
    const img = getImage(icon.bank, icon.frame);
    if (img) {
      img.alt = '';
      img.style.imageRendering = 'pixelated';
      cell.appendChild(img);
    }
  }
}

function selectPipeTool() {
  state.tool = { kind: 'pipe' };
  state.pipeWizard = null;
  state.accurate = null;
  markToolSelected();
  state.selected = null;
  buildItemPane();
  renderPaletteKeepScroll();
  updateStatus(t('pipe.stepStart'));
  toast(t('pipe.stepStart'));
  closeDrawersOnMobile();
}

function selectBridgeTool(type) {
  const bridgeType = Math.max(0, Math.min(5, Number(type) || 0));
  state.tool = { kind: 'object', cat: 2, code: 25 };
  state.pipeWizard = null;
  state.accurate = null;
  state.toolVariant['2-25'] = { ...(state.toolVariant['2-25'] || {}), bridgeType };
  markToolSelected();
  state.selected = null;
  buildItemPane();
  renderPaletteKeepScroll();
  updateStatus(t('toast.pickObj', { label: `${itemDisplayName(2, 25)} · ${t('xf.bridgeType' + bridgeType)}` }));
  if (!keepPaletteOpenForVariants(2, 25)) closeDrawersOnMobile();
}

/** 当前工具对应的最近使用条目；橡皮擦等非物品工具返回 null。 */
function recentEntryFromTool(tool = state.tool) {
  if (!tool) return null;
  if (tool.kind === 'block') {
    const id = Math.trunc(Number(tool.id));
    return Number.isInteger(id) && id > 0 ? { kind: 'block', id } : null;
  }
  if (tool.kind === 'pipe') return { kind: 'pipe' };
  if (tool.kind === 'object') {
    const cat = Math.trunc(Number(tool.cat));
    const code = Math.trunc(Number(tool.code));
    if (!isValidPlaceableObject(cat, code)) return null;
    const entry = { kind: 'object', cat, code };
    if (cat === 2 && code === 25) entry.bridgeType = currentBridgeType();
    return entry;
  }
  return null;
}

function recentEntryName(entry) {
  if (!entry) return '';
  if (entry.kind === 'block') return blockDisplayName(entry.id);
  if (entry.kind === 'pipe') return t('recent.pipeName');
  if (entry.kind === 'object') {
    const name = itemDisplayName(entry.cat, entry.code);
    if (entry.cat === 2 && entry.code === 25 && entry.bridgeType != null) {
      return `${name} · ${t('xf.bridgeType' + entry.bridgeType)}`;
    }
    return name;
  }
  return '';
}

function loadRecentPrefs() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(RECENT_ITEMS_KEY) || 'null'); } catch { data = null; }
  const normalized = normalizeRecentState(data, { isValidObject: isValidPlaceableObject, limit: RECENT_LIMIT });
  state.pinnedItems = normalized.pinned;
  state.recentItems = normalized.recent;
  renderRecentBar();
}

function saveRecentPrefs() {
  try {
    localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify({ pinned: state.pinnedItems, recent: state.recentItems }));
  } catch { /* ignore */ }
}

function recordRecentTool(tool = state.tool) {
  const entry = recentEntryFromTool(tool);
  if (!entry) return;
  const result = recordRecentUsage({
    recent: state.recentItems,
    pinned: state.pinnedItems,
    entry,
    limit: RECENT_LIMIT,
  });
  if (!result.changed) return;
  state.recentItems = result.recent;
  state.pinnedItems = result.pinned;
  saveRecentPrefs();
}

/** 长按固定/取消固定时，吞掉本次抬手可能补发的 click，避免误选。 */
function swallowNextRecentClick() {
  const swallow = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    document.removeEventListener('click', swallow, true);
  };
  document.addEventListener('click', swallow, true);
  setTimeout(() => document.removeEventListener('click', swallow, true), 600);
}

function toggleRecentPinEntry(entry) {
  const result = toggleRecentPin({
    recent: state.recentItems,
    pinned: state.pinnedItems,
    entry,
    limit: RECENT_LIMIT,
  });
  if (!result.changed) return;
  state.recentItems = result.recent;
  state.pinnedItems = result.pinned;
  saveRecentPrefs();
  renderRecentBar();
  toast(t(result.pinnedNow ? 'recent.pinnedToast' : 'recent.unpinnedToast', {
    name: recentEntryName(entry),
  }));
}

function applyRecentEntryIcon(cell, entry) {
  if (entry.kind === 'block') {
    applyBlockPaletteIcon(cell, entry.id, RECENT_CELL, { showCode: false });
  } else if (entry.kind === 'object') {
    applyObjectPaletteIcon(cell, entry.cat, entry.code, RECENT_CELL, {
      bridgeType: entry.cat === 2 && entry.code === 25 ? entry.bridgeType : undefined,
      bridgeStyle: currentBridgeStyle(),
      showCode: false,
    });
  } else if (entry.kind === 'pipe') {
    applyPipePaletteIcon(cell, RECENT_CELL);
  }
}

function bindRecentItemPress(btn, entry) {
  let timer = 0;
  let active = null;
  let suppressClick = false;
  const clear = () => {
    if (timer) { clearTimeout(timer); timer = 0; }
    if (active) {
      window.removeEventListener('pointermove', active.onMove);
      window.removeEventListener('pointerup', active.onUp);
      window.removeEventListener('pointercancel', active.onCancel);
      active = null;
    }
  };
  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clear();
    suppressClick = false;
    const id = e.pointerId;
    const sx = e.clientX;
    const sy = e.clientY;
    const onMove = (ev) => {
      if (ev.pointerId !== id) return;
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) clear();
    };
    const onUp = (ev) => { if (ev.pointerId === id) clear(); };
    const onCancel = (ev) => { if (ev.pointerId === id) clear(); };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
    active = { onMove, onUp, onCancel };
    timer = setTimeout(() => {
      timer = 0;
      if (!active) return;
      suppressClick = true;
      clear();
      swallowNextRecentClick();
      toggleRecentPinEntry(entry);
    }, 520);
  });
  btn.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    selectRecentTool(entry);
  });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

function selectRecentTool(entry) {
  if (!entry) return;
  if (entry.kind === 'pipe') {
    selectPipeTool();
    return;
  }
  if (entry.kind === 'block') {
    state.tool = { kind: 'block', id: entry.id };
    state.pipeWizard = null;
    state.accurate = null;
    markToolSelected();
    renderPaletteKeepScroll();
    updateStatus(t('toast.pickBlock', { label: blockDisplayName(entry.id) }));
    return;
  }
  if (entry.kind === 'object') {
    if (entry.cat === 2 && entry.code === 25) {
      selectBridgeTool(entry.bridgeType != null ? entry.bridgeType : currentBridgeType());
      return;
    }
    const { cat, code } = entry;
    state.tool = { kind: 'object', cat, code };
    state.pipeWizard = null;
    state.accurate = null;
    markToolSelected();
    state.selected = null;
    if (cat === 2 && (code === 18 || code === 22 || code === 31) && !state.showSolid) setShowSolid(true);
    buildItemPane();
    renderPaletteKeepScroll();
    updateStatus(t('toast.pickObj', { label: itemDisplayName(cat, code) }));
    if (cat === 2 && code === 32) openFluidPlaceDialog();
  }
}

/** 最近使用栏在移动端会换行；把实际栏高同步给布局变量，保证画布/抽屉不被遮挡。 */
function syncRecentBarHeight() {
  const bar = $('#recent-bar');
  if (!bar) return;
  const height = bar.classList.contains('hidden') ? 0 : Math.ceil(bar.getBoundingClientRect().height);
  document.body.style.setProperty('--recent-h', `${height}px`);
}

function renderRecentBar() {
  const bar = $('#recent-bar');
  const list = $('#recent-items');
  if (!bar || !list) return;
  const groups = [];
  if (state.pinnedItems.length) groups.push({ entries: state.pinnedItems, pinned: true });
  if (state.recentItems.length) groups.push({ entries: state.recentItems, pinned: false });
  const visible = groups.length > 0;
  const wasVisible = document.body.classList.contains('has-recent');
  const prevScroll = list.scrollLeft;
  list.innerHTML = '';
  let firstGroup = true;
  for (const group of groups) {
    if (!firstGroup) {
      const sep = document.createElement('span');
      sep.className = 'recent-sep';
      sep.setAttribute('aria-hidden', 'true');
      list.appendChild(sep);
    }
    firstGroup = false;
    for (const entry of group.entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = recentEntryMatchesTool(entry, state.tool, currentBridgeType());
      btn.className = 'recent-item' + (group.pinned ? ' pinned' : '') + (active ? ' active' : '');
      btn.dataset.key = recentEntryKey(entry);
      applyRecentEntryIcon(btn, entry);
      if (group.pinned) {
        const pin = document.createElement('span');
        pin.className = 'recent-pin';
        pin.setAttribute('aria-hidden', 'true');
        pin.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8"/><path d="M9 4l1 6-2 2v2h8v-2l-2-2 1-6"/><path d="M12 14v6"/></svg>';
        btn.appendChild(pin);
      }
      const name = recentEntryName(entry);
      const hint = t(group.pinned ? 'recent.unpinHint' : 'recent.pinHint');
      btn.title = `${name} · ${hint}`;
      btn.setAttribute('aria-label', `${name} · ${hint}`);
      bindRecentItemPress(btn, entry);
      list.appendChild(btn);
    }
  }
  bar.classList.toggle('hidden', !visible);
  document.body.classList.toggle('has-recent', visible);
  syncRecentBarHeight();
  list.scrollLeft = prevScroll;
  if (wasVisible !== visible) requestRender();
}

/** 移动端选中带类型选择的工具时，先保留物品库抽屉让用户设置类型。 */
function keepPaletteOpenForVariants(cat, code) {
  if (cat === 2 && code === 32) return false;
  return variantSpecsFor(cat, code).length > 0;
}

/** 物品库上方的当前工具类型选择器（龟壳类型、地刺方向、颜色等）。 */
function renderVariantBar() {
  const bar = $('#variant-bar');
  if (!bar) return;
  bar.innerHTML = '';
  const tool = state.tool;
  const specs = tool && tool.kind === 'object' ? variantSpecsFor(tool.cat, tool.code) : [];
  if (!specs.length) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  for (const spec of specs) {
    const row = document.createElement('div');
    row.className = 'variant-row';
    const label = document.createElement('label');
    label.textContent = variantBarLabel(spec);
    row.appendChild(label);
    const select = document.createElement('select');
    select.dataset.variantKey = spec.key;
    select.setAttribute('aria-label', variantBarLabel(spec));
    for (let value = spec.min; value <= spec.max; value++) {
      const opt = document.createElement('option');
      opt.value = String(value);
      opt.textContent = variantOptionLabel(spec, value);
      select.appendChild(opt);
    }
    select.value = String(getVariantValue(tool.cat, tool.code, spec));
    select.onchange = () => {
      const keepFocus = document.activeElement === select;
      changeToolVariant(spec, Number(select.value), {
        restoreFocus: keepFocus
          ? () => {
            const again = document.querySelector(`#variant-bar select[data-variant-key="${spec.key}"]`);
            if (again) again.focus();
          }
          : null,
      });
    };
    row.appendChild(select);
    bar.appendChild(row);
  }
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'variant-done';
  done.textContent = t('variant.done');
  done.onclick = () => closeDrawersOnMobile();
  bar.appendChild(done);
}

/** 修改当前工具变体后刷新物品库，但保持左侧列表滚动位置与输入焦点。 */
function renderPaletteKeepScroll() {
  const pal = $('#palette');
  const top = pal ? pal.scrollTop : 0;
  renderPalette();
  if (pal) pal.scrollTop = top;
}

function renderPalette() {
  updateEraserButtons();
  renderVariantBar();
  const palette = $('#palette');
  palette.innerHTML = '';
  const activeTab = document.querySelector('#palette-tabs button.active');
  const catKey = activeTab ? activeTab.dataset.cat : 'block';

  if (catKey === 'block') {
    // 保持 12 列与 GM82 分页顺序；Web 版不再分页，原分页之间用分隔线隔开。
    palette.classList.remove('gm-grid');
    palette.style.removeProperty('--gm-cell');
    palette.classList.add('blocks-grid');
    const gap = 2;
    const avail = (palette.clientWidth || 290) - 16 - gap * 11;
    const cellSize = Math.max(16, Math.floor(avail / 12));
    palette.style.setProperty('--block-cell', `${cellSize}px`);
    const slots = paletteBlockSlots(MANIFEST.blockPages);
    for (const slot of slots) {
      if (slot && slot.kind === 'separator') {
        const sep = document.createElement('div');
        sep.className = 'palette-separator';
        sep.setAttribute('role', 'separator');
        sep.setAttribute('aria-hidden', 'true');
        palette.appendChild(sep);
        continue;
      }
      const id = slot;
      if (!id) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        palette.appendChild(slot);
        continue;
      }
      const cell = document.createElement('button');
      cell.className = 'cell' + (state.tool.kind === 'block' && state.tool.id === id ? ' active' : '');
      applyBlockPaletteIcon(cell, id, cellSize, { showCode: state.showCode });
      if (state.showCode) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = String(id);
        cell.appendChild(tag);
      }
      cell.title = blockDisplayName(id);
      cell.onclick = () => {
        state.tool = { kind: 'block', id };
        state.pipeWizard = null;
        state.accurate = null;
        markToolSelected();
        renderPaletteKeepScroll();
        updateStatus(t('toast.pickBlock', { label: blockDisplayName(id) }));
        closeDrawersOnMobile();
      };
      palette.appendChild(cell);
    }
    return;
  }

  palette.classList.remove('blocks-grid');
  palette.style.removeProperty('--block-cell');
  palette.classList.add('gm-grid');
  const gmGap = 4;
  const gmAvail = (palette.clientWidth || 290) - 16 - gmGap * 5;
  const cellSize = Math.max(28, Math.floor(gmAvail / 6));
  palette.style.setProperty('--gm-cell', cellSize + 'px');

  const cat = Number(catKey);
  // Web 版物品分类不再分页：全部分类内物品显示在同一页，原分页之间用分隔线隔开。
  const lightStr = getLightString();
  const bridgeStyle = currentBridgeStyle();
  const slots = paletteSlots(cat);
  for (const slot of slots) {
    if (!slot) {
      const spare = document.createElement('div');
      spare.className = 'slot';
      palette.appendChild(spare);
      continue;
    }
    if (slot.kind === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'palette-separator';
      sep.setAttribute('role', 'separator');
      sep.setAttribute('aria-hidden', 'true');
      palette.appendChild(sep);
      continue;
    }
    if (slot.kind === 'pipe') {
      const cell = document.createElement('button');
      cell.className = 'cell' + (state.tool.kind === 'pipe' ? ' active' : '');
      cell.title = t('pipe.toolHint');
      applyPipePaletteIcon(cell, cellSize);
      if (state.showCode) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = '4';
        cell.appendChild(tag);
      }
      cell.onclick = selectPipeTool;
      palette.appendChild(cell);
      continue;
    }
    const code = slot.code;
    const isBridge = cat === 2 && code === 25 && slot.bridgeType !== undefined;
    let active = state.tool.kind === 'object' && state.tool.cat === cat && state.tool.code === code;
    if (active && isBridge) active = currentBridgeType() === slot.bridgeType;
    const cell = document.createElement('button');
    cell.className = 'cell' + (active ? ' active' : '');
    applyObjectPaletteIcon(cell, cat, code, cellSize, {
      bridgeType: isBridge ? slot.bridgeType : undefined,
      bridgeStyle,
      showCode: state.showCode,
    });
    if (state.showCode) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = String(code);
      cell.appendChild(tag);
    }
    const lightBit = lightBitForItem(cat, code);
    if (lightBit) {
      const on = lightStr.charAt(lightBit - 1) === '1';
      const bulb = document.createElement('span');
      bulb.className = 'light-bulb' + (on ? ' on' : '');
      bulb.dataset.bit = String(lightBit);
      bulb.title = tMobile(state.showCode ? 'light.bulbTitle' : 'light.bulbTitleNoCode', { bit: lightBit, state: on ? t('light.on') : t('light.off') });
      bulb.setAttribute('role', 'button');
      bulb.onclick = (e) => { e.preventDefault(); e.stopPropagation(); toggleLightBit(lightBit); };
      bulb.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); toggleLightBit(lightBit); };
      cell.appendChild(bulb);
      cell.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); toggleLightBit(lightBit); };
    }
    cell.title = isBridge
      ? itemDisplayName(2, 25) + ' · ' + t('xf.bridgeType' + slot.bridgeType) + ' · ' + t('xf.bridgeStyle' + bridgeStyle)
      : itemDisplayName(cat, code);
    cell.onclick = () => {
      if (isBridge) { selectBridgeTool(slot.bridgeType); return; }
      state.tool = { kind: 'object', cat, code };
      state.pipeWizard = null;
      state.accurate = null;
      markToolSelected();
      state.selected = null;
      if (cat === 2 && (code === 18 || code === 22 || code === 31) && !state.showSolid) setShowSolid(true);
      buildItemPane();
      renderPaletteKeepScroll();
      updateStatus(t('toast.pickObj', { label: itemDisplayName(cat, code) }));
      if (!keepPaletteOpenForVariants(cat, code)) closeDrawersOnMobile();
      if (cat === 2 && code === 32) openFluidPlaceDialog();
    };
    palette.appendChild(cell);
  }
}

/* ------------------------------------------------------------------ */
/* 关卡设置面板                                                         */
/* ------------------------------------------------------------------ */

const FLAGS = [
  'modifiedmov', 'rotodisclay', 'lava', 'auto', 'advswitch', 'fastretry',
  'MFbeet', 'celeste', 'pipeout', 'fastpass', 'huddisplay', 'topdeath', 'stunblock',
];
const WEATHER = ['rainy', 'fallingstars', 'snowy', 'thunder', 'windy', 'darkness', 'brightness'];
/** 天气等级档位范围（对照 wiki 附加设置项：0 为无效果，上限即最高档） */
const WEATHER_RANGES = {
  rainy: { min: 0, max: 5 },
  fallingstars: { min: 0, max: 3 },
  snowy: { min: 0, max: 5 },
  thunder: { min: 0, max: 1 },
  windy: { min: 0, max: 3 },
  darkness: { min: 0, max: 9 },
  brightness: { min: 0, max: 5 },
};
const FLUID = ['T1', 'T2', 'velocity', 'delay'];

/** 滑条控件：拖动时只刷新数值显示，松手（change）才提交并进入撤销栈 */
function rangeControl(value, range, onCommit) {
  const wrap = document.createElement('div');
  wrap.className = 'slider-field';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(range.min);
  input.max = String(range.max);
  input.step = '1';
  const v = Number(value) || 0;
  input.value = String(Math.max(range.min, Math.min(range.max, v)));
  const out = document.createElement('output');
  out.className = 'range-value';
  out.textContent = input.value;
  input.addEventListener('input', () => { out.textContent = input.value; });
  input.addEventListener('change', () => onCommit(Number(input.value)));
  wrap.appendChild(input);
  wrap.appendChild(out);
  return wrap;
}

/* ---- PARAM-13 光照系统：lightobject 71 位、面板灯泡（右击翻转）与额外照明 59–68 ---- */
function getLightString() {
  const lv = state.level;
  if (!lv) return normalizeLightString('');
  const e = lv.settings.get('lightobject');
  return normalizeLightString(e ? e.value : '');
}

function toggleLightBit(bit) {
  const lv = state.level;
  if (!lv) return;
  const n = Number(bit);
  if (!Number.isInteger(n) || n < 1 || n > 71) return;
  const cur = getLightString();
  const next = toggleLightBitInString(cur, n);
  if (next === cur) return;
  const oldSnap = lv.captureSetting('lightobject');
  const newSnap = {
    key: 'lightobject',
    exists: true,
    index: oldSnap.exists ? oldSnap.index : lv.tail.length,
    entry: { key: 'lightobject', value: next, raw: `lightobject=${next}`, dirty: true },
  };
  const apply = (snap) => {
    lv.restoreSetting(snap);
    afterMutation();
    requestRender();
    renderPalette();
    buildLevelPane();
  };
  pushCommand(t(state.showCode ? 'cmd.light' : 'cmd.lightNoCode', { bit: n }), () => apply(oldSnap), () => apply(newSnap));
  apply(newSnap);
  const on = next[n - 1] === '1';
  toast(t(state.showCode ? 'light.toggled' : 'light.toggledNoCode', { bit: n, state: on ? t('light.on') : t('light.off') }));
}

/** 用编辑后的关卡文本解析结果替换当前关卡并刷新界面（同重新读档；保留文件名与编码设置）。 */
function applyLevelFromEditedText(level) {
  cancelPendingClick();
  clearScenePreview();
  state.level = level;
  level.encoding = state.encoding;
  level.dirty = true;
  state.selected = null;
  state.undo = [];
  state.redo = [];
  state.tool = { kind: 'block', id: 1 };
  state.hover = { cx: -1, cy: -1 };
  state.hoverActive = false;
  state.lastPointerDown = null;
  state.suppressClick = false;
  state.pipeWizard = null;
  state.accurate = null;
  state.regionDrag = null;
  state.flameWizard = null;
  state.placeWizard = null;
  state.objectDrag = null;
  renderPlaceWizardPanel();
  state.scenePreview = null;
  state.itemDrag = null;
  state.eHeld = false;
  resetSelectionState();
  state.scrollKeys.clear();
  state.waterKeys.clear();
  clearTimeout(state.waterCommitTimer);
  state.waterSession = null;
  state.deleteMode = false;
  state.fillMode = null;
  state.fillDrag = null;
  updateFillUI();
  state.toolReadyAt = 0;
  state.toolVariant = {};
  state.cpIndex = -1;
  state.middleClick = null;
  state.bgAnim = { cloudDrift: 0, waterAlpha: 1, tick: 0, lastTs: 0, lastBid: -1 };
  if ($('#hint')) $('#hint').classList.add('hidden');
  fitView();
  buildLevelPane();
  buildItemPane();
  renderPalette();
  refreshCheck();
  updateUndoButtons();
  updateStatus();
  updateDeleteModeUI();
  updateImitatorUI();
  requestRender();
  toast(t('level.codeApplied'));
}

/** 关卡面板「编辑关卡代码」：查看/直接编辑关卡文本，确定后重新解析并读取。 */
function openLevelCodeDialog() {
  const prev = state.level;
  if (!prev) return;
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('level.codeHint');
  body.appendChild(hint);
  const ta = document.createElement('textarea');
  ta.id = 'level-code-editor';
  ta.className = 'raw-level-editor';
  ta.spellcheck = false;
  ta.wrap = 'off';
  ta.setAttribute('aria-label', t('level.editCode'));
  ta.value = prev.serialize();
  body.appendChild(ta);
  const err = document.createElement('p');
  err.id = 'level-code-error';
  err.className = 'warn-text';
  err.setAttribute('role', 'alert');
  err.hidden = true;
  body.appendChild(err);
  const modal = openModal({
    title: t('level.editCode'),
    body,
    wide: true,
    actions: [
      { label: t('ui.cancel') },
      {
        label: t('ui.ok'),
        kind: 'primary',
        id: 'btn-level-code-ok',
        onClick: () => {
          const current = state.level;
          if (!current) return true;
          // DOM textarea 会把换行规范成 LF；若当前关卡原本是 CRLF，写入时还原，避免保存时改掉换行风格
          let text = ta.value.replace(/\r\n/g, '\n');
          if (current.newline === '\r\n') text = text.replace(/\n/g, '\r\n');
          let parsed;
          try {
            parsed = Level.parse(text, state.fileName || current.fileName || '');
          } catch (e) {
            err.hidden = false;
            err.textContent = t('level.codeParseFailed', { msg: e.message });
            toast(err.textContent, true);
            try { ta.focus(); } catch { /* ignore */ }
            return false;
          }
          if (text === current.serialize()) return true;
          applyLevelFromEditedText(parsed);
          return true;
        },
      },
    ],
  });
  try { modal.root.querySelector('.modal-card').classList.add('raw-level-card'); } catch { /* ignore */ }
}

/** 关卡面板中的可折叠小节（默认折叠；同一会话内记住展开状态）。 */
function levelFoldSection(key, title) {
  const details = document.createElement('details');
  details.className = 'section fold-section';
  details.open = !!state.levelFoldOpen[key];
  const summary = document.createElement('summary');
  summary.textContent = title;
  details.appendChild(summary);
  const body = document.createElement('div');
  body.className = 'fold-body';
  details.appendChild(body);
  details.addEventListener('toggle', () => { state.levelFoldOpen[key] = details.open; });
  return { details, body };
}

function buildLevelPane() {
  const pane = $('#pane-level');
  pane.innerHTML = '';
  if (!state.level) {
    pane.innerHTML = `<p class="readout">${t('level.noLevel')}</p>`;
    return;
  }
  const lv = state.level;

  const info = document.createElement('div');
  info.className = 'section';
  info.innerHTML = `<h3>${t('level.file')}</h3><div class="readout" id="level-info"></div>`;
  pane.appendChild(info);
  updateLevelInfo();
  const fileBtnRow = document.createElement('div');
  fileBtnRow.className = 'btn-row';
  const saveAsBtn = document.createElement('button');
  saveAsBtn.id = 'btn-save-as';
  saveAsBtn.textContent = t('save.saveAs');
  saveAsBtn.title = tMobile('save.saveAsHint');
  saveAsBtn.onclick = () => saveLevel(state.compressSave ? 'gzip' : 'smwl-plain', { saveAs: true });
  fileBtnRow.appendChild(saveAsBtn);
  info.appendChild(fileBtnRow);

  const head = document.createElement('div');
  head.className = 'section';
  head.innerHTML = `<h3>${t('level.basic')}</h3>`;
  for (const f of HEADER_FIELDS) {
    const value = lv.header[f.key];
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${fieldLabel(f.key)}</label>`;
    const input = document.createElement('input');
    input.type = f.type === 'text' ? 'text' : 'number';
    input.value = value;
    if (f.type === 'number') input.step = 'any';
    if (f.key === 'width' || f.key === 'height') {
      input.readOnly = true;
      input.classList.add('readonly');
      input.title = tMobile('resize.readonlyHint');
      row.appendChild(input);
      head.appendChild(row);
      continue;
    }
    input.onchange = () => {
      const old = lv.header[f.key];
      let next = f.type === 'text' ? input.value : Number(input.value);
      if (f.type !== 'text' && !Number.isFinite(next)) {
        toast(t('toast.invalidNumber'), true);
        input.value = old;
        return;
      }
      if (f.key === 'waterLevel' && (!Number.isInteger(next) || next < 0 || next > 999999)) {
        toast(t('water.rangeError'), true);
        input.value = old;
        return;
      }
      if (next === old) return;
      if (!lv.setHeader(f.key, next)) {
        toast(t('toast.invalidNumber'), true);
        input.value = old;
        return;
      }
      pushCommand(t('cmd.header', { label: fieldLabel(f.key) }),
        () => { lv.setHeader(f.key, old); input.value = old; afterMutation(); updateLevelInfo(); },
        () => { lv.setHeader(f.key, next); input.value = next; afterMutation(); updateLevelInfo(); });
      afterMutation();
      updateLevelInfo();
    };
    row.appendChild(input);
    head.appendChild(row);
  }
  const resizeRow = document.createElement('div');
  resizeRow.className = 'btn-row';
  const resizeBtn = document.createElement('button');
  resizeBtn.id = 'btn-resize';
  resizeBtn.textContent = t('resize.open');
  resizeBtn.title = tMobile('resize.openHint');
  resizeBtn.onclick = openResizeDialog;
  resizeRow.appendChild(resizeBtn);
  const bgPickBtn = document.createElement('button');
  bgPickBtn.id = 'btn-pick-bg';
  bgPickBtn.textContent = t('bgPicker.open');
  bgPickBtn.title = t('bgPicker.openHint');
  bgPickBtn.onclick = openBackgroundPicker;
  resizeRow.appendChild(bgPickBtn);
  const bgmPickBtn = document.createElement('button');
  bgmPickBtn.id = 'btn-pick-bgm';
  bgmPickBtn.textContent = t('bgm.open');
  bgmPickBtn.title = t('bgm.openHint');
  bgmPickBtn.onclick = () => { openBgmPicker(); };
  resizeRow.appendChild(bgmPickBtn);
  const waterBtn = document.createElement('button');
  waterBtn.id = 'btn-water-level';
  waterBtn.textContent = t('water.open');
  waterBtn.title = tMobile('water.openHint');
  waterBtn.onclick = openWaterDialog;
  resizeRow.appendChild(waterBtn);
  resizeRow.classList.add('wrap');
  head.appendChild(resizeRow);
  pane.appendChild(head);

  const flags = document.createElement('div');
  flags.className = 'section';
  flags.innerHTML = `<h3>${t('level.flags')}</h3>`;
  let autoFlagInput = null;
  const box = document.createElement('div');
  box.className = 'flags';
  for (const key of FLAGS) {
    const wrap = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    if (key === 'auto') autoFlagInput = input;
    // HUD显示：0=开启、1=关闭（wiki 附加设置项），界面勾选表示“显示”
    const inverted = key === 'huddisplay';
    input.checked = inverted ? !lv.getSetting(key, 0) : !!lv.getSetting(key, 0);
    input.onchange = () => setSettingChecked(key, inverted ? !input.checked : input.checked);
    wrap.appendChild(input);
    wrap.appendChild(document.createTextNode(t(`flag.${key}`)));
    box.appendChild(wrap);
  }
  flags.appendChild(box);
  pane.appendChild(flags);

  const layer = document.createElement('div');
  layer.className = 'section';
  layer.innerHTML = `<h3>${t('level.layer')}</h3>`;
  const layerRow = document.createElement('div');
  layerRow.className = 'field';
  layerRow.innerHTML = `<label>${t('field.layerord')}</label>`;
  const select = document.createElement('select');
  for (const v of [0, 1, 2]) {
    const opt = document.createElement('option');
    opt.value = String(v);
    opt.textContent = t(`level.layer${v}`);
    select.appendChild(opt);
  }
  select.value = String(lv.getSetting('layerord', 2));
  select.onchange = () => setSettingValue('layerord', Number(select.value));
  layerRow.appendChild(select);
  layer.appendChild(layerRow);

  const verRow = document.createElement('div');
  verRow.className = 'field';
  verRow.innerHTML = `<label>${t('field.version')}</label>`;
  const verInput = document.createElement('input');
  verInput.type = 'number';
  verInput.value = lv.settings.has('version') ? lv.settings.get('version').value : '';
  verInput.placeholder = t('level.versionPlaceholder');
  verInput.onchange = () => setSettingValue('version', Number(verInput.value) || 0);
  verRow.appendChild(verInput);
  layer.appendChild(verRow);
  const verBtn = document.createElement('div');
  verBtn.className = 'btn-row';
  const b = document.createElement('button');
  b.textContent = t('level.writeVersion', { v: CURRENT_VERSION });
  b.onclick = () => { setSettingValue('version', CURRENT_VERSION); verInput.value = CURRENT_VERSION; };
  verBtn.appendChild(b);
  layer.appendChild(verBtn);
  pane.appendChild(layer);

  const fluid = document.createElement('div');
  fluid.className = 'section';
  fluid.innerHTML = `<h3>${t('level.fluid')}</h3>`;
  const autoFluidFields = document.createElement('div');
  autoFluidFields.className = 'auto-fluid-fields';
  for (const key of FLUID) {
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${t(`fluid.${key}`)}</label>`;
    const input = document.createElement('input');
    input.type = 'number';
    input.value = lv.getSetting(key, 0);
    input.onchange = () => setSettingValue(key, Number(input.value));
    row.appendChild(input);
    autoFluidFields.appendChild(row);
  }
  fluid.appendChild(autoFluidFields);
  if (autoFlagInput) {
    const syncAutoFluidSection = () => { fluid.hidden = !autoFlagInput.checked; };
    autoFlagInput.addEventListener('change', syncAutoFluidSection);
    syncAutoFluidSection();
  }
  pane.appendChild(fluid);

  const weatherFold = levelFoldSection('weather', t('level.weather'));
  for (const key of WEATHER) {
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${t(`weather.${key}`)}</label>`;
    row.appendChild(rangeControl(lv.getSetting(key, 0), WEATHER_RANGES[key], (v) => setSettingValue(key, v)));
    weatherFold.body.appendChild(row);
  }
  pane.appendChild(weatherFold.details);

  const lightFold = levelFoldSection('light', t(state.showCode ? 'light.title' : 'light.titleNoCode'));
  const lightHint = document.createElement('div');
  lightHint.className = 'readout';
  lightHint.textContent = tMobile(state.showCode ? 'light.hint' : 'light.hintNoCode');
  lightFold.body.appendChild(lightHint);
  const lightStr = getLightString();
  const lightSummary = document.createElement('div');
  lightSummary.className = 'readout';
  lightSummary.id = 'light-summary';
  lightSummary.textContent = t(state.showCode ? 'light.summary' : 'light.summaryNoCode', { on: countLitBits(lightStr) });
  lightFold.body.appendChild(lightSummary);
  if (state.showCode) {
    const lightRaw = document.createElement('input');
    lightRaw.type = 'text';
    lightRaw.readOnly = true;
    lightRaw.className = 'mono light-object-string';
    lightRaw.id = 'light-object-string';
    lightRaw.value = lightStr;
    lightRaw.title = t('light.object');
    lightFold.body.appendChild(lightRaw);
  }
  for (const { bit, labelKey } of EXTRA_LIGHT_BITS) {
    const row = document.createElement('label');
    row.className = 'chk';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'light-bit-' + bit;
    box.checked = lightStr.charAt(bit - 1) === '1';
    box.onchange = () => toggleLightBit(bit);
    row.appendChild(box);
    row.appendChild(document.createTextNode(t(labelKey) + (state.showCode ? ' (' + bit + ')' : '')));
    lightFold.body.appendChild(row);
  }
  pane.appendChild(lightFold.details);

  const codeSec = document.createElement('div');
  codeSec.className = 'section';
  const codeBtn = document.createElement('button');
  codeBtn.id = 'btn-edit-level-code';
  codeBtn.type = 'button';
  codeBtn.textContent = t('level.editCode');
  codeBtn.title = t('level.codeHint');
  codeBtn.style.width = '100%';
  codeBtn.onclick = openLevelCodeDialog;
  codeSec.appendChild(codeBtn);
  pane.appendChild(codeSec);

  const exportSec = document.createElement('div');
  exportSec.className = 'section';
  exportSec.innerHTML = `<h3>${t('level.export')}</h3>`;
  const panoBtn = document.createElement('button');
  panoBtn.textContent = t('level.panorama');
  panoBtn.title = t('level.panoramaHint');
  panoBtn.style.width = '100%';
  panoBtn.onclick = () => exportPanorama(panoBtn);
  exportSec.appendChild(panoBtn);
  pane.appendChild(exportSec);
}

/** 编辑器设置：夜间模式、语言、显示（像素画布 / 代码显示） */
function buildEditorPane() {
  const pane = $('#pane-editor');
  if (!pane) return;
  pane.innerHTML = '';

  const look = document.createElement('div');
  look.className = 'section';
  look.innerHTML = `<h3>${t('editor.appearance')}</h3>`;

  const darkRow = document.createElement('label');
  darkRow.className = 'chk';
  darkRow.style.marginBottom = '8px';
  const darkBox = document.createElement('input');
  darkBox.type = 'checkbox';
  darkBox.id = 'ed-dark';
  darkBox.checked = currentTheme() === 'dark';
  darkBox.onchange = () => setTheme(darkBox.checked ? 'dark' : 'light');
  darkRow.appendChild(darkBox);
  darkRow.appendChild(document.createTextNode(t('editor.darkMode')));
  look.appendChild(darkRow);

  const langRow = document.createElement('div');
  langRow.className = 'field';
  langRow.innerHTML = `<label>${t('editor.language')}</label>`;
  const langSelect = document.createElement('select');
  for (const [code, label] of [['zh', '简体中文'], ['en', 'English']]) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = label;
    langSelect.appendChild(opt);
  }
  langSelect.value = getLang();
  langSelect.onchange = () => {
    hideInfoPreview();
    setLang(langSelect.value);
    buildLevelPane();
    buildItemPane();
    renderPalette();
    renderRecentBar();
    refreshCheck();
    updateImitatorUI();
    updateStatus();
  };
  langRow.appendChild(langSelect);
  look.appendChild(langRow);
  pane.appendChild(look);

  const display = document.createElement('div');
  display.className = 'section';
  display.innerHTML = `<h3>${t('level.display')}</h3>`;
  const gridRow = document.createElement('label');
  gridRow.className = 'chk';
  gridRow.title = t('btn.gridToggle');
  const gridBox = document.createElement('input');
  gridBox.type = 'checkbox';
  gridBox.id = 'ed-grid';
  gridBox.checked = state.showGrid;
  gridBox.onchange = () => setShowGrid(gridBox.checked);
  gridRow.appendChild(gridBox);
  gridRow.appendChild(document.createTextNode(t('btn.grid')));
  display.appendChild(gridRow);
  const bgRow = document.createElement('label');
  bgRow.className = 'chk';
  bgRow.title = tMobile('editor.drawBackgroundHint');
  const bgBox = document.createElement('input');
  bgBox.type = 'checkbox';
  bgBox.id = 'ed-bg';
  bgBox.checked = state.showBackground;
  bgBox.onchange = () => setDrawBackground(bgBox.checked);
  bgRow.appendChild(bgBox);
  bgRow.appendChild(document.createTextNode(t('editor.drawBackground')));
  display.appendChild(bgRow);
  const pixelRow = document.createElement('label');
  pixelRow.className = 'chk';
  pixelRow.title = t('level.pixelCanvasHint');
  const pixelBox = document.createElement('input');
  pixelBox.type = 'checkbox';
  pixelBox.checked = state.pixelCanvas;
  pixelBox.onchange = () => setPixelCanvas(pixelBox.checked);
  pixelRow.appendChild(pixelBox);
  pixelRow.appendChild(document.createTextNode(t('level.pixelCanvas')));
  display.appendChild(pixelRow);
  const codeRow = document.createElement('label');
  codeRow.className = 'chk';
  codeRow.title = t('level.showCodeHint');
  const codeBox = document.createElement('input');
  codeBox.type = 'checkbox';
  codeBox.checked = state.showCode;
  codeBox.onchange = () => setShowCode(codeBox.checked);
  codeRow.appendChild(codeBox);
  codeRow.appendChild(document.createTextNode(t('level.showCode')));
  display.appendChild(codeRow);
  const solidRow = document.createElement('label');
  solidRow.className = 'chk';
  solidRow.title = t(state.showCode ? 'editor.showSolidHint' : 'editor.showSolidHintNoCode');
  const solidBox = document.createElement('input');
  solidBox.type = 'checkbox';
  solidBox.id = 'ed-solid';
  solidBox.checked = state.showSolid;
  solidBox.onchange = () => setShowSolid(solidBox.checked);
  solidRow.appendChild(solidBox);
  solidRow.appendChild(document.createTextNode(t('editor.showSolid')));
  display.appendChild(solidRow);
  const assistRow = document.createElement('label');
  assistRow.className = 'chk';
  assistRow.title = t('editor.colorAssistHint');
  const assistBox = document.createElement('input');
  assistBox.type = 'checkbox';
  assistBox.id = 'ed-assist';
  assistBox.checked = state.colorAssist;
  assistBox.onchange = () => setColorAssist(assistBox.checked);
  assistRow.appendChild(assistBox);
  assistRow.appendChild(document.createTextNode(t('editor.colorAssist')));
  display.appendChild(assistRow);
  const waterRow = document.createElement('label');
  waterRow.className = 'chk';
  const waterBox = document.createElement('input');
  waterBox.type = 'checkbox';
  waterBox.id = 'ed-water';
  waterBox.checked = state.showWater;
  waterBox.onchange = () => setShowWater(waterBox.checked);
  waterRow.appendChild(waterBox);
  waterRow.appendChild(document.createTextNode(t('editor.showWater')));
  display.appendChild(waterRow);
  const autoSolidRow = document.createElement('label');
  autoSolidRow.className = 'chk';
  autoSolidRow.title = t('editor.autosolidHint');
  const autoSolidBox = document.createElement('input');
  autoSolidBox.type = 'checkbox';
  autoSolidBox.id = 'ed-autosolid';
  autoSolidBox.checked = state.autosolid;
  autoSolidBox.onchange = () => setAutosolid(autoSolidBox.checked, { quiet: true });
  autoSolidRow.appendChild(autoSolidBox);
  autoSolidRow.appendChild(document.createTextNode(t('editor.autosolid')));
  display.appendChild(autoSolidRow);
  const objOffsetRow = document.createElement('label');
  objOffsetRow.className = 'chk';
  objOffsetRow.title = t('editor.objOffsetHint');
  const objOffsetBox = document.createElement('input');
  objOffsetBox.type = 'checkbox';
  objOffsetBox.id = 'ed-objoffset';
  objOffsetBox.checked = state.objOffset;
  objOffsetBox.onchange = () => setObjOffset(objOffsetBox.checked);
  objOffsetRow.appendChild(objOffsetBox);
  objOffsetRow.appendChild(document.createTextNode(t('editor.objOffset')));
  display.appendChild(objOffsetRow);
  pane.appendChild(display);

  const panoSec = document.createElement('div');
  panoSec.className = 'section';
  panoSec.innerHTML = `<h3>${t('editor.panoramaOptions')}</h3>`;
  const panoHint = document.createElement('div');
  panoHint.className = 'readout';
  panoHint.style.marginBottom = '6px';
  panoHint.textContent = t('editor.panoramaOptionsHint');
  panoSec.appendChild(panoHint);
  for (const [key, labelKey, id] of [
    ['solid', 'editor.drawSolid', 'ed-pano-solid'],
    ['autoscroll', 'editor.drawAutoscroll', 'ed-pano-autoscroll'],
  ]) {
    const row = document.createElement('label');
    row.className = 'chk';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = key === 'solid' ? state.panoramaSolid : state.panoramaAutoscroll;
    box.onchange = () => setPanoramaOption(key, box.checked);
    row.appendChild(box);
    row.appendChild(document.createTextNode(t(labelKey)));
    panoSec.appendChild(row);
  }
  pane.appendChild(panoSec);

  const saveSec = document.createElement('div');
  saveSec.className = 'section';
  saveSec.innerHTML = `<h3>${t('editor.saveOptions')}</h3>`;
  const compressRow = document.createElement('label');
  compressRow.className = 'chk';
  compressRow.title = t('editor.compressHint');
  const compressBox = document.createElement('input');
  compressBox.type = 'checkbox';
  compressBox.id = 'ed-compress';
  compressBox.checked = state.compressSave;
  compressBox.onchange = () => setCompressSave(compressBox.checked);
  compressRow.appendChild(compressBox);
  compressRow.appendChild(document.createTextNode(t('editor.compress')));
  saveSec.appendChild(compressRow);

  const histRow = document.createElement('div');
  histRow.className = 'field';
  histRow.innerHTML = `<label>${t('history.limit')}</label>`;
  const histInput = document.createElement('input');
  histInput.type = 'number';
  histInput.id = 'ed-history-limit';
  histInput.min = '0';
  histInput.max = String(MAX_HISTORY_LIMIT);
  histInput.step = '1';
  histInput.value = String(state.historyLimit);
  histInput.title = t('history.limitHint');
  histInput.onchange = () => setHistoryLimit(histInput.value);
  histRow.appendChild(histInput);
  saveSec.appendChild(histRow);
  const histStatus = document.createElement('div');
  histStatus.className = 'readout';
  histStatus.id = 'history-status';
  histStatus.textContent = t('history.loading');
  saveSec.appendChild(histStatus);
  const histList = document.createElement('div');
  histList.className = 'history-list';
  histList.id = 'history-list';
  saveSec.appendChild(histList);
  const histBtns = document.createElement('div');
  histBtns.className = 'btn-row';
  const refreshHist = document.createElement('button');
  refreshHist.textContent = t('history.refresh');
  refreshHist.onclick = () => renderHistoryList();
  const clearHist = document.createElement('button');
  clearHist.textContent = t('history.clear');
  clearHist.onclick = async () => {
    try {
      const n = await clearHistory();
      renderHistoryList();
      toast(t('toast.historyCleared', { n }));
    } catch (err) {
      toast(t('toast.historyUnavailable'), true);
    }
  };
  histBtns.appendChild(refreshHist);
  histBtns.appendChild(clearHist);
  saveSec.appendChild(histBtns);
  pane.appendChild(saveSec);
  // 移动端不提供键盘快捷键功能：不渲染键位设置区（事件处理同样在移动端禁用）
  if (!isMobileTouchUi()) pane.appendChild(buildKeySection());
  renderHistoryList();
}

/* ---- SET-07 快捷键重绑定：监听/冲突提示/恢复默认/localStorage 持久化 ---- */
function loadKeyBindings() {
  try {
    const raw = localStorage.getItem(KEYBINDINGS_KEY);
    state.keyBindings = normalizeBindings(raw ? JSON.parse(raw) : null);
  } catch {
    state.keyBindings = makeDefaultBindings();
  }
}

function saveKeyBindings() {
  try { localStorage.setItem(KEYBINDINGS_KEY, JSON.stringify(state.keyBindings)); } catch { /* ignore */ }
}

function actionLabel(id) {
  const a = KEY_ACTIONS.find((x) => x.id === id);
  return a ? t(a.labelKey) : id;
}

function setKeyStatus(key, vars = null) {
  state.keyStatus = key ? { key, vars: vars || {} } : null;
}

function matchesKey(e, id) {
  const b = state.keyBindings[id];
  if (!b) return false;
  const ctrl = !!(e.ctrlKey || e.metaKey);
  return !!b.ctrl === ctrl && !!b.alt === !!e.altKey && !!b.shift === !!e.shiftKey && b.code === e.code;
}

function handleKeyCapture(e) {
  e.preventDefault();
  e.stopPropagation();
  const actionId = state.keyCapture;
  if (!actionId) return;
  if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    state.keyCapture = null;
    setKeyStatus('key.cancel');
    buildEditorPane();
    return;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  const binding = eventToBinding(e);
  const reserved = reservedReason(binding);
  if (reserved) {
    state.keyCapture = null;
    setKeyStatus(reserved);
    buildEditorPane();
    toast(t(reserved), true);
    return;
  }
  const conflict = findBindingConflict(state.keyBindings, actionId, binding);
  if (conflict) {
    state.keyCapture = null;
    setKeyStatus('key.conflict', { key: bindingLabel(binding), other: actionLabel(conflict) });
    buildEditorPane();
    toast(t('key.conflict', { key: bindingLabel(binding), other: actionLabel(conflict) }), true);
    return;
  }
  state.keyBindings[actionId] = binding;
  saveKeyBindings();
  state.keyCapture = null;
  setKeyStatus('key.assigned', { action: actionLabel(actionId), key: bindingLabel(binding) });
  buildEditorPane();
  toast(t('key.assigned', { action: actionLabel(actionId), key: bindingLabel(binding) }));
}

function resetKeyBindings() {
  state.keyBindings = makeDefaultBindings();
  state.keyCapture = null;
  saveKeyBindings();
  setKeyStatus('key.reset');
  buildEditorPane();
  toast(t('key.reset'));
}

function buildKeySection() {
  const sec = document.createElement('div');
  sec.className = 'section';
  const h = document.createElement('h3');
  h.textContent = t('editor.keys');
  sec.appendChild(h);
  const hint = document.createElement('div');
  hint.className = 'readout';
  hint.textContent = t('editor.keysHint');
  sec.appendChild(hint);
  const conflicts = listBindingConflicts(state.keyBindings);
  if (conflicts.length) {
    const warn = document.createElement('div');
    warn.className = 'warn-text';
    warn.id = 'key-conflict-warning';
    warn.textContent = t('key.conflicts', { list: conflicts.map((c) => c.label + ' → ' + c.actions.map(actionLabel).join(' / ')).join('；') });
    sec.appendChild(warn);
  }
  if (state.keyStatus) {
    const status = document.createElement('div');
    status.className = 'readout';
    status.id = 'key-status';
    status.textContent = t(state.keyStatus.key, state.keyStatus.vars);
    sec.appendChild(status);
  }
  for (const action of KEY_ACTIONS) {
    const row = document.createElement('div');
    row.className = 'field key-row';
    const label = document.createElement('label');
    label.textContent = actionLabel(action.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'key-btn-' + action.id;
    btn.className = 'key-binding' + (state.keyCapture === action.id ? ' listening' : '');
    btn.textContent = state.keyCapture === action.id ? t('key.listening') : bindingLabel(state.keyBindings[action.id]);
    btn.onclick = () => {
      state.keyCapture = action.id;
      setKeyStatus('key.pressKey', { action: actionLabel(action.id) });
      buildEditorPane();
      toast(t('key.pressKey', { action: actionLabel(action.id) }));
    };
    row.appendChild(label);
    row.appendChild(btn);
    sec.appendChild(row);
  }
  const btns = document.createElement('div');
  btns.className = 'btn-row';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.id = 'key-reset';
  reset.textContent = t('key.resetBtn');
  reset.onclick = resetKeyBindings;
  btns.appendChild(reset);
  sec.appendChild(btns);
  return sec;
}

function updateLevelInfo() {
  const el = $('#level-info');
  if (!el || !state.level) return;
  const lv = state.level;
  const counts = {};
  for (const it of lv.items) counts[it.cat] = (counts[it.cat] || 0) + 1;
  const objects = Object.entries(counts)
    .map(([cat, n]) => `${catLabel(cat)} ${n}`).join(' / ') || t('level.none');
  const enc = state.encoding === 'gb18030' ? t('enc.gb18030') : t('enc.utf8');
  let saveState = t('level.saveNone');
  if (state.savedToFile === true) saveState = t('level.saveWritten');
  else if (state.savedToFile === false) saveState = t('level.saveExported');
  el.innerHTML = [
    t('level.fileLine', { name: escapeHtml(state.fileName || 'untitled') }),
    t('level.formatLine', { fmt: t(state.gzipped ? 'fmt.gzip' : 'fmt.plain'), enc }),
    t('level.sizeLine', { w: lv.width, h: lv.height, cw: lv.gridWidth, ch: lv.gridHeight }),
    t('level.objectsLine', { list: objects }),
    t('level.modifiedLine', { state: t(lv.dirty ? 'level.yes' : 'level.no') }),
    t('level.saveStateLine', { state: saveState }),
  ].join('<br>');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function settingLabel(key) {
  for (const prefix of ['flag', 'fluid', 'weather', 'field']) {
    const k = `${prefix}.${key}`;
    const v = t(k);
    if (v !== k) return v;
  }
  return key;
}

function setSettingChecked(key, on) {
  const lv = state.level;
  if (!lv) return;
  const old = lv.getSetting(key, 0);
  const next = on ? 1 : 0;
  if (old === next) return;
  const before = lv.captureSetting(key);
  lv.setSetting(key, next);
  const after = lv.captureSetting(key);
  pushCommand(t('cmd.flag', { key: settingLabel(key) }),
    () => { lv.restoreSetting(before); afterMutation(); syncLevelPane(); },
    () => { lv.restoreSetting(after); afterMutation(); syncLevelPane(); });
  afterMutation();
}

function setSettingValue(key, value) {
  const lv = state.level;
  if (!lv) return;
  const before = lv.captureSetting(key);
  if (before.exists && String(before.entry.value) === String(value)) return;
  lv.setSetting(key, value);
  const after = lv.captureSetting(key);
  pushCommand(t('cmd.setting', { key: settingLabel(key) }),
    () => {
      lv.restoreSetting(before);
      afterMutation();
      syncLevelPane();
    },
    () => {
      lv.restoreSetting(after);
      afterMutation();
      syncLevelPane();
    });
  afterMutation();
}

function syncLevelPane() {
  // 撤销/重做后重建设置面板，让滑条、输入框与关卡数据重新对齐
  updateLevelInfo();
  buildLevelPane();
  requestRender();
}

/* ---------- 保存历史面板 ---------- */

let historyRenderSeq = 0;
async function renderHistoryList() {
  const statusEl = $('#history-status');
  const listEl = $('#history-list');
  if (!statusEl || !listEl) return;
  const seq = ++historyRenderSeq;
  try {
    const all = await listHistory(1000);
    if (seq !== historyRenderSeq) return;
    const count = all.length;
    statusEl.textContent = count
      ? t('history.status', { n: count, limit: state.historyLimit })
      : t('history.empty');
    listEl.innerHTML = '';
    for (const e of all.slice(0, 10)) {
      const row = document.createElement('div');
      row.className = 'history-item';
      const label = document.createElement('span');
      label.className = 'mono';
      label.textContent = new Date(e.time).toLocaleString() + ' · ' + e.name + ' · ' + e.size + ' B';
      const btn = document.createElement('button');
      btn.textContent = t('history.download');
      btn.onclick = async () => {
        try {
          const full = await getHistoryEntry(e.id);
          if (full) downloadBytes(full.name, new Uint8Array(full.bytes));
        } catch (err) {
          toast(t('toast.historyUnavailable'), true);
        }
      };
      row.appendChild(label);
      row.appendChild(btn);
      listEl.appendChild(row);
    }
  } catch (err) {
    if (seq !== historyRenderSeq) return;
    statusEl.textContent = t('history.unavailable');
    listEl.innerHTML = '';
  }
}

/* ---------- F7 关卡尺寸调整向导 ---------- */

function rebuildAfterGeometry() {
  cancelPendingClick();
  state.selected = null;
  fitView();
  buildLevelPane();
  buildItemPane();
  refreshCheck();
  updateLevelInfo();
  updateStatus();
  updateUndoButtons();
  requestRender();
}

function openResizeDialog() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  const oldTileW = Math.round(lv.width / 32);
  const oldTileH = Math.round(lv.height / 32);
  const oldWidth = lv.width;
  const oldHeight = lv.height;
  const body = document.createElement('div');
  body.className = 'resize-form';
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('resize.hint');
  body.appendChild(hint);

  const makeField = (labelKey, id, value, min, max) => {
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    label.textContent = t(labelKey);
    const input = document.createElement('input');
    input.type = 'number';
    input.id = id;
    input.step = '1';
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    row.appendChild(label);
    row.appendChild(input);
    body.appendChild(row);
    return input;
  };
  const wInput = makeField('resize.width', 'resize-width', oldTileW, 20, 1920);
  const hInput = makeField('resize.height', 'resize-height', oldTileH, 15, 1920);
  const xInput = makeField('resize.shiftX', 'resize-shift-x', 0, -100000, 100000);
  const yInput = makeField('resize.shiftY', 'resize-shift-y', 0, -100000, 100000);

  const preview = document.createElement('div');
  preview.className = 'readout';
  preview.id = 'resize-preview';
  body.appendChild(preview);
  const warning = document.createElement('div');
  warning.className = 'warn-text';
  warning.id = 'resize-warning';
  warning.hidden = true;
  body.appendChild(warning);

  let modal = null;
  let armed = false;
  const cancelBtn = document.createElement('button');
  cancelBtn.id = 'resize-cancel';
  cancelBtn.textContent = t('ui.cancel');
  const applyBtn = document.createElement('button');
  applyBtn.id = 'resize-apply';
  applyBtn.className = 'primary';
  applyBtn.textContent = t('resize.apply');

  const readState = () => {
    const vals = [wInput.value, hInput.value, xInput.value, yInput.value];
    const valid = vals.every((v) => String(v).trim() !== '' && Number.isFinite(Number(v)));
    if (!valid) return { valid: false };
    const rawW = Math.trunc(Number(wInput.value));
    const rawH = Math.trunc(Number(hInput.value));
    const rawX = Math.trunc(Number(xInput.value));
    const rawY = Math.trunc(Number(yInput.value));
    const w = Math.min(1920, Math.max(20, rawW));
    const h = Math.min(1920, Math.max(15, rawH));
    const dx = rawX * 32;
    const dy = rawY * 32;
    const risk = rawX < 0 || rawY < 0 || oldWidth + dx > w * 32 || oldHeight + dy > h * 32;
    return { valid: true, rawW, rawH, rawX, rawY, w, h, risk };
  };

  const updatePreview = () => {
    armed = false;
    applyBtn.textContent = t('resize.apply');
    const s = readState();
    if (!s.valid) {
      preview.textContent = t('resize.previewInvalid');
      warning.hidden = true;
      warning.textContent = '';
      return;
    }
    preview.textContent = t('resize.preview', {
      oldW: oldTileW, oldH: oldTileH, newW: s.w, newH: s.h, sx: s.rawX, sy: s.rawY,
    });
    const messages = [];
    if (s.rawW !== s.w || s.rawH !== s.h) messages.push(t('resize.warnClamped'));
    if (s.risk) messages.push(t('resize.warnOutside'));
    warning.textContent = messages.join(' ');
    warning.hidden = messages.length === 0;
  };
  for (const inp of [wInput, hInput, xInput, yInput]) inp.addEventListener('input', updatePreview);

  cancelBtn.onclick = () => { if (modal) modal.close(); };
  applyBtn.onclick = () => {
    const s = readState();
    if (!s.valid) {
      toast(t('resize.invalid'), true);
      return false;
    }
    if (s.risk && !armed) {
      armed = true;
      applyBtn.textContent = t('resize.confirmApply');
      warning.hidden = false;
      warning.textContent = t('resize.confirmWarn');
      return false;
    }
    const before = lv.snapshot();
    const result = resizeLevel(lv, {
      widthTiles: s.rawW, heightTiles: s.rawH, shiftX: s.rawX, shiftY: s.rawY,
    });
    const after = lv.snapshot();
    cancelPendingClick();
    state.selected = null;
    pushCommand(t('cmd.resize'),
      () => { lv.restore(before); rebuildAfterGeometry(); },
      () => { lv.restore(after); rebuildAfterGeometry(); });
    modal.close();
    rebuildAfterGeometry();
    toast(t('toast.resized', {
      w: result.widthTiles, h: result.heightTiles,
      oldW: oldTileW, oldH: oldTileH, sx: result.shiftX, sy: result.shiftY,
    }));
    return false;
  };

  modal = openModal({
    title: t('resize.title'),
    body,
    actions: [],
    wide: false,
  });
  modal.actions.appendChild(cancelBtn);
  modal.actions.appendChild(applyBtn);
  updatePreview();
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

/* ---------- PAL-04 背景选择页 ---------- */

function bgDisplayName(id) {
  const n = MANIFEST.bgNames && MANIFEST.bgNames[String(id)];
  if (!n) return '#' + id;
  return getLang() === 'zh' ? n.zh : n.en;
}

async function drawBackgroundThumb(canvas, id) {
  const rows = (MANIFEST.bgTable || {})[String(id)] || [];
  const sizes = MANIFEST.bgs || {};
  const preview = MANIFEST.bgPreview || {};
  const c2 = canvas.getContext('2d');
  if (!c2) return;
  const W = 138;
  const H = 103;
  const DPR = 2;
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  c2.setTransform(DPR, 0, 0, DPR, 0, 0);
  c2.imageSmoothingEnabled = false;
  c2.fillStyle = '#000';
  c2.fillRect(0, 0, W, H);
  const vw = 640;
  const vh = 480;
  const s = Math.min(W / vw, H / vh);
  const ox = (W - vw * s) / 2;
  const oy = (H - vh * s) / 2;
  c2.save();
  c2.translate(ox, oy);
  c2.scale(s, s);
  c2.beginPath();
  c2.rect(0, 0, vw, vh);
  c2.clip();
  const camX = 0;
  const camY = Number((preview.camy || {})[String(id)] || 0);
  const parallax3 = camX / 10;
  const sorted = [...rows].sort((a, b) => a.lay - b.lay);
  for (const r of sorted) {
    const size = sizes[r.spr];
    if (!size) continue;
    const img = getBackgroundImage(r.spr);
    await waitForImage(img);
    if (!img || !img.ok) continue;
    let xs = 1;
    let ys = 1;
    if (r.scale === 1) ys = vh / 480;
    else if (r.scale === 2) ys = vh;
    else if (r.scale === 3) { xs = vw; ys = vh; }
    else if (r.scale === 4) ys = (vh + 480) / 960;
    let y = r.yMode === 1 ? vh - r.yValue : r.yMode === 2 ? camY + r.yValue : r.yValue;
    if (r.spr === 'background_LM') y = vh - 320 * ys;
    const x = r.xMode === 0 ? r.k : camX - parallax3 * r.k;
    const tw = size.w * xs;
    const th = size.h * ys;
    if (!(tw > 0) || !(th > 0)) continue;
    c2.globalAlpha = r.alpha === -1 ? 1 : Math.max(0, Math.min(1, r.alpha));
    const startX = ((x % tw) + tw) % tw - tw;
    const right = vw + tw;
    if (r.vt) {
      const startY = ((y % th) + th) % th - th;
      const bottom = vh + th;
      let guard = 0;
      for (let ty = startY; ty < bottom && guard < 200; ty += th) {
        guard++;
        if (ty + th < 0) continue;
        for (let tx = startX; tx < right && guard < 400; tx += tw) {
          guard++;
          if (tx + tw < 0) continue;
          c2.drawImage(img, tx, ty, tw, th);
        }
      }
    } else if (y + th >= 0 && y <= vh) {
      for (let tx = startX; tx < right; tx += tw) {
        if (tx + tw < 0) continue;
        c2.drawImage(img, tx, y, tw, th);
      }
    }
  }
  c2.restore();
  c2.globalAlpha = 1;
}

function openBackgroundPicker() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  const pages = Array.isArray(MANIFEST.bgPalettePages) ? MANIFEST.bgPalettePages : [];
  if (!pages.length) { toast(t('bgPicker.empty'), true); return; }
  const current = Number(lv.header.background) || 0;
  let page = pages.findIndex((p) => p.includes(current));
  if (page < 0) page = 0;
  const body = document.createElement('div');
  body.className = 'bg-picker';
  const top = document.createElement('div');
  top.className = 'bg-picker-top';
  const prev = document.createElement('button');
  prev.textContent = t('bgPicker.prev');
  const pageLabel = document.createElement('span');
  pageLabel.className = 'readout';
  const next = document.createElement('button');
  next.textContent = t('bgPicker.next');
  top.appendChild(prev);
  top.appendChild(pageLabel);
  top.appendChild(next);
  const hint = document.createElement('div');
  hint.className = 'readout';
  hint.textContent = t('bgPicker.hint');
  const grid = document.createElement('div');
  grid.className = 'bg-grid';
  body.appendChild(hint);
  body.appendChild(top);
  body.appendChild(grid);
  let modal = null;
  const parallaxIds = (MANIFEST.bgPreview && MANIFEST.bgPreview.parallax) || [];
  const render = () => {
    pageLabel.textContent = t('bgPicker.page', { page: page + 1, total: pages.length });
    prev.disabled = page <= 0;
    next.disabled = page >= pages.length - 1;
    grid.innerHTML = '';
    const ids = pages[page] || [];
    for (const id of ids) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bg-card' + (id === current ? ' active' : '');
      if (id > 0) {
        const canvas = document.createElement('canvas');
        canvas.className = 'bg-thumb';
        card.appendChild(canvas);
        if (parallaxIds.includes(id)) {
          const badge = document.createElement('span');
          badge.className = 'bg-badge';
          badge.textContent = t('bgPicker.parallax');
          card.appendChild(badge);
        }
        const label = document.createElement('span');
        label.className = 'bg-card-label';
        label.textContent = bgDisplayName(id) + (state.showCode ? ' (#' + id + ')' : '');
        card.appendChild(label);
        card.title = bgDisplayName(id) + (state.showCode ? ' #' + id : '');
        drawBackgroundThumb(canvas, id).catch(() => {});
        card.onclick = () => {
          modal.close();
          commitHeaderValue('background', id);
        };
      } else {
        card.disabled = true;
        const soon = document.createElement('span');
        soon.className = 'bg-soon';
        soon.textContent = t('bgPicker.coming');
        card.appendChild(soon);
      }
      grid.appendChild(card);
    }
  };
  prev.onclick = () => { if (page > 0) { page--; render(); } };
  next.onclick = () => { if (page < pages.length - 1) { page++; render(); } };
  modal = openModal({ title: t('bgPicker.title'), body, actions: [{ label: t('ui.cancel') }], wide: true });
  render();
}

/* ---------- PAL-05 BGM 选择 / 试听 / 自定义音乐包 ---------- */

function guessAudioMime(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  return { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac' }[ext] || '';
}

async function refreshCustomMusic() {
  try {
    const rec = await loadCustomMusicPack();
    if (rec && Array.isArray(rec.tracks)) state.customMusic = { pack: rec.pack || 'Custom', tracks: rec.tracks };
    else state.customMusic = { pack: '', tracks: [] };
  } catch (err) {
    state.customMusic = { pack: '', tracks: [] };
  }
}

function refreshBgmStatusText() {
  const el = state.bgmStatusEl;
  if (!el) return;
  if (state.bgmAudio) {
    el.textContent = tMobile(state.bgmAudio.paused ? 'bgm.statusPaused' : 'bgm.statusPlaying', { name: state.bgmPreviewName });
  } else {
    el.textContent = state.bgmIdleText || '';
  }
}

function stopBgmPreview() {
  if (state.bgmAudio) {
    try { state.bgmAudio.pause(); } catch { /* ignore */ }
    state.bgmAudio = null;
  }
  if (state.bgmUrl) {
    try { URL.revokeObjectURL(state.bgmUrl); } catch { /* ignore */ }
    state.bgmUrl = '';
  }
  state.bgmPreviewId = null;
  state.bgmPreviewName = '';
  refreshBgmStatusText();
}

function playCustomBgm(track) {
  stopBgmPreview();
  if (!track || !track.data) return;
  try {
    const blob = new Blob([track.data], { type: track.type || guessAudioMime(track.name) || 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    state.bgmAudio = audio;
    state.bgmUrl = url;
    state.bgmPreviewId = track.id;
    state.bgmPreviewName = track.name;
    state.bgmIdleText = '';
    audio.onended = () => {
      if (state.bgmAudio === audio) {
        state.bgmAudio = null;
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        state.bgmUrl = '';
        state.bgmPreviewId = null;
        refreshBgmStatusText();
      }
    };
    audio.onerror = () => {
      if (state.bgmAudio === audio) {
        state.bgmIdleText = t('bgm.playFailed', { name: track.name });
        refreshBgmStatusText();
      }
    };
    const p = audio.play();
    if (p && p.catch) {
      p.catch(() => {
        if (state.bgmAudio === audio) {
          state.bgmIdleText = t('bgm.playFailed', { name: track.name });
          refreshBgmStatusText();
        }
      });
    }
    refreshBgmStatusText();
  } catch (err) {
    state.bgmIdleText = t('bgm.playFailed', { name: track.name });
    refreshBgmStatusText();
  }
}

function toggleBgmPreviewPause() {
  if (!state.bgmAudio) return;
  if (state.bgmAudio.paused) {
    const p = state.bgmAudio.play();
    if (p && p.catch) p.catch(() => {});
  } else {
    state.bgmAudio.pause();
  }
  refreshBgmStatusText();
}

async function openBgmPicker() {
  const lv = state.level;
  if (!lv) { toast(t('toast.noLevel'), true); return; }
  await refreshCustomMusic();
  stopBgmPreview();
  const tabs = Array.isArray(MANIFEST.bgmTabs) ? MANIFEST.bgmTabs : [];
  const pages = MANIFEST.bgmPages || {};
  const cur = Number(lv.header.bgm) || 0;
  const customStart = Number(MANIFEST.bgmCustomStart) || 627;
  const noMusicId = Number(MANIFEST.bgmNoMusic) || 600;
  const builtinPages = tabs.filter((tb) => tb.page !== 7).map((tb) => tb.page);
  let page = builtinPages[0] ?? 0;
  if (cur === noMusicId) page = builtinPages[0] ?? 0;
  else if (cur >= customStart) page = 7;
  else {
    const hit = tabs.find((tb) => (pages[String(tb.page)] || []).some((e) => e.id === cur));
    if (hit) page = hit.page;
  }
  let customPage = 0;
  const CUSTOM_PAGE_SIZE = 10;
  let modal = null;
  const cleanup = () => {
    stopBgmPreview();
    state.bgmStatusEl = null;
    state.bgmIdleText = '';
  };
  const body = document.createElement('div');
  body.className = 'bgm-picker';
  const left = document.createElement('div');
  left.className = 'bgm-main';
  const statusRow = document.createElement('div');
  statusRow.className = 'bgm-status-row';
  const statusEl = document.createElement('div');
  statusEl.className = 'readout bgm-status';
  statusEl.id = 'bgm-status';
  state.bgmStatusEl = statusEl;
  const pauseBtn = document.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.className = 'bgm-stop';
  pauseBtn.textContent = tMobile('bgm.stopToggle');
  pauseBtn.title = tMobile('bgm.stopToggleHint');
  pauseBtn.onclick = () => toggleBgmPreviewPause();
  statusRow.appendChild(statusEl);
  statusRow.appendChild(pauseBtn);
  left.appendChild(statusRow);
  const listEl = document.createElement('div');
  listEl.className = 'bgm-list';
  left.appendChild(listEl);
  const customCtrl = document.createElement('div');
  customCtrl.className = 'bgm-custom-controls';
  left.appendChild(customCtrl);
  const right = document.createElement('div');
  right.className = 'bgm-tabs';
  const tabHead = document.createElement('div');
  tabHead.className = 'readout bgm-tabs-head';
  tabHead.textContent = t('bgm.seriesHead');
  right.appendChild(tabHead);
  body.appendChild(left);
  body.appendChild(right);

  const dirInput = document.createElement('input');
  dirInput.type = 'file';
  dirInput.multiple = true;
  dirInput.hidden = true;
  dirInput.webkitdirectory = true;
  dirInput.setAttribute('webkitdirectory', '');
  const filesInput = document.createElement('input');
  filesInput.type = 'file';
  filesInput.multiple = true;
  filesInput.hidden = true;
  filesInput.accept = '.mp3,.ogg,.wav,.mod,.it,.xm,.s3m,.flac,.m4a,.aac,audio/*';

  const importFiles = async (fileList, useDir) => {
    try {
      const all = Array.from(fileList || []);
      const configFile = all.find((f) => String(f.name).toLowerCase() === 'listconfig.ini');
      const audioFiles = all.filter((f) => isAudioFileName(f.name)).map((f) => ({
        name: f.name, type: f.type || guessAudioMime(f.name), file: f,
      }));
      if (!audioFiles.length) { toast(t('bgm.noAudioFiles'), true); return; }
      let configText = '';
      if (configFile) {
        try { configText = await configFile.text(); } catch { configText = ''; }
      }
      const configObj = { name: 'ListConfig.ini', text: configText };
      const ordered = orderCustomMusicFiles([...audioFiles, configObj]);
      const tracks = [];
      for (const f of ordered) {
        if (!f || !f.file) continue;
        const data = await f.file.arrayBuffer();
        tracks.push({ name: f.name, type: f.type || guessAudioMime(f.name), data });
      }
      let pack = state.customMusic.pack || 'Custom';
      const firstRel = (all.find((f) => f.webkitRelativePath) || {}).webkitRelativePath || '';
      if (useDir && firstRel) pack = firstRel.split('/')[0] || pack;
      await saveCustomMusicPack(pack, tracks);
      state.customMusic = { pack, tracks };
      customPage = 0;
      render();
      toast(t(state.showCode ? 'bgm.loaded' : 'bgm.loadedNoCode', { n: tracks.length, pack }));
    } catch (err) {
      console.error(err);
      toast(t('bgm.loadFailed', { msg: err.message }), true);
    }
  };
  dirInput.onchange = async () => {
    const files = dirInput.files;
    const arr = files ? Array.from(files) : [];
    dirInput.value = '';
    if (arr.length) await importFiles(arr, true);
  };
  filesInput.onchange = async () => {
    const files = filesInput.files;
    const arr = files ? Array.from(files) : [];
    filesInput.value = '';
    if (arr.length) await importFiles(arr, false);
  };

  const selectBgm = (id) => {
    cleanup();
    modal.close();
    commitHeaderValue('bgm', id);
  };

  const makeTrackButton = (label, id, track, title, isCustom) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bgm-item' + (cur === id ? ' active' : '');
    btn.textContent = label;
    btn.dataset.id = String(id);
    const preview = () => {
      if (isCustom && track) {
        playCustomBgm(track);
      } else {
        stopBgmPreview();
        state.bgmIdleText = t('bgm.noBuiltinTitle', { title });
        refreshBgmStatusText();
      }
    };
    btn.onmouseenter = preview;
    btn.onfocus = preview;
    btn.onclick = () => selectBgm(id);
    return btn;
  };

  const tabButtons = [];
  for (const tb of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bgm-tab' + (tb.page === page ? ' active' : '');
    btn.textContent = tb.label;
    btn.dataset.page = String(tb.page);
    btn.onclick = () => {
      page = tb.page;
      customPage = 0;
      stopBgmPreview();
      render();
    };
    tabButtons.push(btn);
    right.appendChild(btn);
  }

  const render = () => {
    for (const btn of tabButtons) btn.classList.toggle('active', Number(btn.dataset.page) === page);
    listEl.innerHTML = '';
    customCtrl.innerHTML = '';
    if (page === 7) {
      const tracks = state.customMusic.tracks || [];
      const totalPages = Math.max(1, Math.ceil(tracks.length / CUSTOM_PAGE_SIZE));
      if (customPage >= totalPages) customPage = totalPages - 1;
      if (customPage < 0) customPage = 0;
      const info = document.createElement('div');
      info.className = 'readout';
      info.textContent = state.customMusic.pack
        ? t('bgm.packInfo', { pack: state.customMusic.pack, n: tracks.length })
        : t('bgm.customEmpty');
      customCtrl.appendChild(info);
      const row = document.createElement('div');
      row.className = 'btn-row bgm-custom-buttons';
      const loadDirBtn = document.createElement('button');
      loadDirBtn.type = 'button';
      loadDirBtn.textContent = t('bgm.loadDir');
      loadDirBtn.onclick = () => dirInput.click();
      const loadFilesBtn = document.createElement('button');
      loadFilesBtn.type = 'button';
      loadFilesBtn.textContent = t('bgm.loadFiles');
      loadFilesBtn.onclick = () => filesInput.click();
      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.textContent = t('bgm.refresh');
      refreshBtn.onclick = async () => { await refreshCustomMusic(); customPage = 0; render(); };
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = t('bgm.clear');
      clearBtn.onclick = async () => {
        try {
          await clearCustomMusicPack();
          state.customMusic = { pack: '', tracks: [] };
          customPage = 0;
          stopBgmPreview();
          render();
        } catch (err) { toast(t('bgm.loadFailed', { msg: err.message }), true); }
      };
      row.append(loadDirBtn, loadFilesBtn, refreshBtn, clearBtn);
      customCtrl.appendChild(row);
      const pageRow = document.createElement('div');
      pageRow.className = 'bgm-custom-pager';
      const cPrev = document.createElement('button');
      cPrev.type = 'button';
      cPrev.textContent = t('bgPicker.prev');
      cPrev.disabled = customPage <= 0;
      cPrev.onclick = () => { if (customPage > 0) { customPage--; render(); } };
      const pageInfo = document.createElement('span');
      pageInfo.className = 'readout';
      pageInfo.textContent = t('bgPicker.page', { page: customPage + 1, total: totalPages });
      const cNext = document.createElement('button');
      cNext.type = 'button';
      cNext.textContent = t('bgPicker.next');
      cNext.disabled = customPage >= totalPages - 1;
      cNext.onclick = () => { if (customPage < totalPages - 1) { customPage++; render(); } };
      pageRow.append(cPrev, pageInfo, cNext);
      customCtrl.appendChild(pageRow);
      customCtrl.appendChild(dirInput);
      customCtrl.appendChild(filesInput);
      state.bgmIdleText = tMobile('bgm.customHint');
      const start = customPage * CUSTOM_PAGE_SIZE;
      for (let i = start; i < Math.min(tracks.length, start + CUSTOM_PAGE_SIZE); i++) {
        const id = customStart + i;
        const track = { id, name: tracks[i].name, type: tracks[i].type, data: tracks[i].data };
        const label = t('bgm.customItem', { n: id - customStart + 1, name: track.name });
        listEl.appendChild(makeTrackButton(label, id, track, track.name, true));
      }
      if (!tracks.length) {
        const empty = document.createElement('div');
        empty.className = 'readout bgm-empty';
        empty.textContent = t('bgm.customEmpty');
        listEl.appendChild(empty);
      }
    } else {
      state.bgmIdleText = t('bgm.noBuiltin');
      const entries = pages[String(page)] || [];
      for (const e of entries) {
        const label = e.title + (state.showCode ? '  #' + e.id : '');
        listEl.appendChild(makeTrackButton(label, e.id, null, e.title, false));
      }
    }
    refreshBgmStatusText();
  };

  const actions = [
    {
      label: t(state.showCode ? 'bgm.noMusic' : 'bgm.noMusicNoCode'),
      onClick: () => { cleanup(); selectBgm(noMusicId); },
    },
    { label: t('ui.cancel'), onClick: () => cleanup() },
  ];
  modal = openModal({
    title: t('bgm.title'),
    body,
    actions,
    wide: true,
    onDismiss: cleanup,
  });
  render();
}


/* ------------------------------------------------------------------ */
/* 物件面板                                                             */
/* ------------------------------------------------------------------ */

function pipeEditorState(item) {
  const pos = pipeEditorPos(item);
  return {
    entX: pos.x,
    entY: pos.y,
    exitX: Number(item.exitX) || 0,
    exitY: Number(item.exitY) || 0,
    dirIn: Number(item.dirIn) || 0,
    dirOut: Number(item.dirOut) || 0,
  };
}

/** 把编辑器语义的通道字段写回文件字段（朝上入口时文件 y = 编辑器 y + 32）；越界返回 false */
function applyPipeEditorState(item, next) {
  const dirIn = ((Math.trunc(Number(next.dirIn)) % 4) + 4) % 4;
  const dirOut = ((Math.trunc(Number(next.dirOut)) % 4) + 4) % 4;
  const entX = Math.trunc(Number(next.entX));
  const entY = Math.trunc(Number(next.entY));
  const exitX = Math.trunc(Number(next.exitX));
  const exitY = Math.trunc(Number(next.exitY));
  const storedY = pipeStoredY(entY, dirIn);
  if (![entX, storedY, exitX, exitY].every((v) => Number.isInteger(v) && isValidCoordValue(v))) return false;
  item.x = entX;
  item.y = storedY;
  item.exitX = exitX;
  item.exitY = exitY;
  item.dirIn = dirIn;
  item.dirOut = dirOut;
  item.dirty = true;
  return true;
}

/** 参数范围校验：返回 i18n 键或 null */
function paramValueError(item, f, values) {
  if (f.type === 'text') return null;
  const v = Math.trunc(Number(values[f.key]));
  if (!Number.isFinite(v)) return 'toast.invalidNumber';
  if (item.cat === 0 && item.code === 35 && f.key === 'jumph' && (v < 1 || v > 999)) return 'toast.jumpHeightRange';
  if (item.cat === 1 && item.code === 42 && f.key === 'block' && !isValidImitatorBlock(v)) return 'toast.imitatorBlockRange';
  if (item.cat === 0 && item.code === 43 && f.key === 'shell' && (v < 0 || v > 11)) return 'toast.shellRange';
  if (item.cat === 0 && (item.code === 17 || item.code === 22 || item.code === 37) && f.key === 'dir' && (v < 0 || v > 3)) return 'toast.dirRange';
  if (item.cat === 0 && item.code === 49) {
    if (f.key === 'dir' && (v < 0 || v > 3)) return 'toast.dirRange';
    if (f.key === 'cycle' && (v < 0 || v > 1)) return 'toast.cycleRange';
  }
  if (item.cat === 0 && item.code === 20) {
    if (f.key === 'radius' && (v < 0 || v > 999)) return 'toast.radiusRange';
    if (f.key === 'startAngle' && (v < 0 || v > 359)) return 'toast.angleRange';
    if (f.key === 'radarSpeed' && (v < 0 || v > 999)) return 'toast.speedRange';
    if (f.key === 'isPetal' && (v !== 0 && v !== 1)) return 'toast.petalRange';
    if (f.key === 'maxRadius' && (v < 0 || v > 999)) return 'toast.radiusRange';
    if (f.key === 'radiusSpeed' && (v < -99 || v > 99)) return 'toast.radiusSpeedRange';
  }
  if (item.cat === 0 && item.code === 39) {
    if (f.key === 'radius' && (v < 0 || v > 999)) return 'toast.radiusRange';
    if (f.key === 'startAngle' && (v < 0 || v > 359)) return 'toast.angleRange';
    if (f.key === 'count' && (v < 1 || v > 360)) return 'toast.countRange';
    if (f.key === 'rotation' && (v !== 0 && v !== 1)) return 'toast.rotationRange';
  }
  if (item.cat === 2 && item.code === 23) {
    if (f.key === 'speed' && (v < 0 || v > 6000)) return 'toast.scrollSpeedRange';
    if (f.key === 'halfOpen' && (v !== 0 && v !== 1)) return 'toast.halfOpenRange';
  }
  if (item.cat === 2 && item.code === 25) {
    if (f.key === 'bridgeType' && (v < 0 || v > 5)) return 'toast.bridgeTypeRange';
    if (f.key === 'bridgeStyle' && (v < 0 || v > 18)) return 'toast.bridgeStyleRange';
  }
  if (item.cat === 2 && item.code >= 27 && item.code <= 29) {
    if (f.key === 'color' && (v < 0 || v > 7)) return 'toast.colorRange';
  }
  if (item.cat === 2 && item.code === 31 && f.key === 'solidType' && (v < 0 || v > 2)) return 'toast.solidTypeRange';
  if (item.cat === 2 && item.code === 33) {
    if (['bgmChange', 'bgpChange', 'weatherChange'].includes(f.key) && (v !== 0 && v !== 1)) return 'toast.sceneFlagRange';
    if (f.key === 'linked' && (v < 0 || v > 2)) return 'toast.sceneLinkedRange';
    if (f.key === 'bgmId' && (v < 0 || v > 999)) return 'toast.sceneIdRange';
    if (f.key === 'bgpId' && (v < 0 || v > 99)) return 'toast.sceneIdRange';
    if (WEATHER_RANGES[f.key] && (v < WEATHER_RANGES[f.key].min || v > WEATHER_RANGES[f.key].max)) return 'toast.weatherRange';
    if (f.key === 'waterHeight' && (v < -64 || v > COORD_MAX)) return 'toast.waterHeightRange';
  }
  if (item.cat === 0 && (item.code === 40 || item.code === 41)) {
    if (f.key === 'swimType' || f.key === 'flyType') {
      if (v < 0 || v > 2) return 'toast.fishStyleRange';
    }
    if (f.key === 'tailY' && v < item.y) return 'toast.fishTailBelow';
  }
  if (item.cat === 2 && item.code === 32) {
    if (f.key === 'target' && (v < -64 || v > COORD_MAX)) return 'toast.fluidTargetRange';
    if (f.key === 'velocity' && (v < 0 || v > 9)) return 'toast.fluidVelocityRange';
    if (f.key === 'type' && (v < 0 || v > 2)) return 'toast.fluidTypeRange';
    if (f.key === 'areaEndX' && v < item.x + 32) return 'toast.fluidAreaMin';
    if (f.key === 'areaEndY' && v < item.y + 32) return 'toast.fluidAreaMin';
  }
  if (item.cat === 2 && item.code === 34) {
    if (f.key === 'camEndX' && v < item.x + 640) return 'toast.cameraTooSmall';
    if (f.key === 'camEndY' && v < item.y + 480) return 'toast.cameraTooSmall';
  }
  return null;
}

function itemPositionError(item, prop, next) {
  if (!Number.isInteger(next) || !isValidCoordValue(next)) return 'toast.coordRange';
  const nx = prop === 'x' ? next : item.x;
  const ny = prop === 'y' ? next : item.y;
  if (item.cat === 2 && item.code === 34) {
    const v = readExtra(2, 34, item.extra);
    if (v.camEndX < nx + 640 || v.camEndY < ny + 480) return 'toast.cameraTooSmall';
  }
  if (item.cat === 2 && item.code === 32) {
    const v = readExtra(2, 32, item.extra);
    if (v.type === 2 && (v.areaEndX < nx + 32 || v.areaEndY < ny + 32)) return 'toast.fluidAreaMin';
  }
  if (item.cat === 0 && (item.code === 40 || item.code === 41) && prop === 'y') {
    const v = readExtra(0, item.code, item.extra);
    if (v.tailY < ny) return 'toast.fishTailBelow';
  }
  return null;
}

function buildItemPane() {
  const pane = $('#pane-item');
  pane.innerHTML = '';
  const item = state.selected;
  if (!item) {
    pane.innerHTML = `<p class="readout">${tMobile('item.hint')}</p>`;
    return;
  }
  // 兼容旧数据：普通探照灯在属性面板切成花瓣时可能留下 maxRadius=0（不会产生半径变化）；按 GM82 默认 200/1 修复
  if (item.cat === 0 && item.code === 20) {
    const pv = readExtra(0, 20, item.extra || '');
    if (pv.isPetal && !(pv.maxRadius > 0)) {
      item.extra = writeExtra(0, 20, { ...pv, maxRadius: 200, radiusSpeed: pv.radiusSpeed || 1 }, item.extra || '');
      item.dirty = true;
    }
  }
  if (!item._ancestor) item._ancestor = {};

  const head = document.createElement('div');
  head.className = 'section';
  const isPipe = item.cat === 4;
  const name = itemName(item.cat, item.code);
  const heading = isPipe
    ? t('pipe.heading', { n: sortedPassages(state.level.items).indexOf(item) })
    : state.showCode
    ? t('item.heading', { cat: catLabel(item.cat), code: codeLabel(item.cat, item.code) })
    : catLabel(item.cat);
  const shownName = name ? itemDisplayName(item.cat, item.code) : (state.showCode ? codeLabel(item.cat, item.code) : t('item.noName'));
  if (isPipe) {
    const cur = pipeEditorState(item);
    head.innerHTML = `<h3>${escapeHtml(heading)}</h3>
      <div class="readout">${escapeHtml(t('pipe.name'))}
      <br>${escapeHtml(t('pipe.entryShort'))} <b class="mono">${cur.entX}, ${cur.entY}</b> · ${escapeHtml(t('pipe.exitShort'))} <b class="mono">${cur.exitX}, ${cur.exitY}</b>
      <br>${escapeHtml(t('pipe.dirIn'))}: <b>${escapeHtml(t('pipe.dir' + cur.dirIn))}</b> · ${escapeHtml(t('pipe.dirOut'))}: <b>${escapeHtml(t('pipe.dir' + cur.dirOut))}</b></div>`;
  } else {
    head.innerHTML = `<h3>${heading}</h3>
      <div class="readout">${escapeHtml(shownName)}<br>
      ${t('item.stored')} <b class="mono">${item.x}, ${item.y}</b><br>
      ${t('item.editor')} <b class="mono">${toEditor(item.cat, item.code, item.x, item.y).join(', ')}</b></div>`;
  }
  pane.appendChild(head);

  const coordSec = document.createElement('div');
  coordSec.className = 'section';
  coordSec.innerHTML = `<h3>${t('item.position')}</h3>`;
  if (isPipe) {
    const cur = pipeEditorState(item);
    const commitPipe = (next, labelText) => {
      const old = snapshotItemState(item);
      if (!applyPipeEditorState(item, next)) {
        toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true);
        buildItemPane();
        return;
      }
      const after = snapshotItemState(item);
      const changed = ['x', 'y', 'exitX', 'exitY', 'dirIn', 'dirOut'].some((k) => old[k] !== after[k]);
      if (!changed) { buildItemPane(); return; }
      pushCommand(t('cmd.field', { label: labelText }),
        () => { restoreItemState(item, old); afterMutation(); buildItemPane(); },
        () => { restoreItemState(item, after); afterMutation(); buildItemPane(); });
      afterMutation();
      buildItemPane();
    };
    for (const [key, labelKey] of [['entX', 'pipe.entryX'], ['entY', 'pipe.entryY'], ['exitX', 'pipe.exitX'], ['exitY', 'pipe.exitY']]) {
      const row = document.createElement('div');
      row.className = 'field';
      const label = document.createElement('label');
      label.textContent = t(labelKey);
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '1';
      input.value = String(cur[key]);
      input.onchange = () => {
        if (input.value.trim() === '' || !Number.isFinite(Number(input.value))) {
          toast(t('resize.previewInvalid'), true);
          buildItemPane();
          return;
        }
        const next = { ...pipeEditorState(item), [key]: Math.trunc(Number(input.value)) };
        commitPipe(next, t(labelKey));
      };
      row.appendChild(label);
      row.appendChild(input);
      coordSec.appendChild(row);
    }
    pane.appendChild(coordSec);
    const dirSec = document.createElement('div');
    dirSec.className = 'section';
    dirSec.innerHTML = `<h3>${t('item.params')}</h3>`;
    for (const [key, labelKey] of [['dirIn', 'pipe.dirIn'], ['dirOut', 'pipe.dirOut']]) {
      const row = document.createElement('div');
      row.className = 'field';
      const label = document.createElement('label');
      label.textContent = t(labelKey);
      const select = document.createElement('select');
      for (const d of [0, 1, 2, 3]) {
        const opt = document.createElement('option');
        opt.value = String(d);
        opt.textContent = t('pipe.dir' + d);
        select.appendChild(opt);
      }
      select.value = String(Number(item[key]) || 0);
      select.onchange = () => {
        const next = { ...pipeEditorState(item), [key]: Number(select.value) };
        commitPipe(next, t(labelKey));
      };
      row.appendChild(label);
      row.appendChild(select);
      dirSec.appendChild(row);
    }
    pane.appendChild(dirSec);
  } else {
  for (const [label, prop] of [['X', 'x'], ['Y', 'y']]) {
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${label}</label>`;
    const input = document.createElement('input');
    input.type = 'number';
    input.value = item[prop];
    input.onchange = () => {
      const old = item[prop];
      const next = Number(input.value);
      if (input.value.trim() === '' || !isValidCoordValue(next)) {
        toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true);
        input.value = old;
        return;
      }
      const posErr = itemPositionError(item, prop, next);
      if (posErr) {
        toast(t(posErr), true);
        input.value = old;
        return;
      }
      if (next === old) return;
      item[prop] = next;
      item.dirty = true;
      pushCommand(t('cmd.move'),
        () => { item[prop] = old; item.dirty = true; afterMutation(); buildItemPane(); },
        () => { item[prop] = next; item.dirty = true; afterMutation(); buildItemPane(); });
      afterMutation();
    };
    row.appendChild(input);
    coordSec.appendChild(row);
  }
  pane.appendChild(coordSec);
  }

  const fields = isPipe ? [] : extraFields(item.cat, item.code);
  if (fields.length) {
    const values = readExtra(item.cat, item.code, item.extra);
    const sec = document.createElement('div');
    sec.className = 'section';
    sec.innerHTML = `<h3>${t('item.params')}</h3>`;
    for (const f of fields) {
      const row = document.createElement('div');
      row.className = 'field';
      if (f.type === 'text') row.classList.add('wide');
      row.innerHTML = `<label>${paramLabel(f)}</label>`;
      const commitValue = (val) => {
        if (f.type === 'text') val = String(val ?? '').replace(/\r\n?|\n/g, ' ');
        if (f.type === 'coord' && !isValidCoordValue(Number(val))) {
          toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true);
          buildItemPane();
          return;
        }
        const oldExtra = item.extra;
        const nextValues = { ...readExtra(item.cat, item.code, oldExtra) };
        nextValues[f.key] = val;
        if (item.cat === 0 && item.code === 20 && f.key === 'isPetal' && Number(val) === 1) {
          // 切换成花瓣探照灯时补 GM82 默认最大半径与半径变化速度，否则 0/0 预览没有半径变化
          if (!(nextValues.maxRadius > 0)) nextValues.maxRadius = 200;
          if (!nextValues.radiusSpeed) nextValues.radiusSpeed = 1;
        }
        const rangeErr = paramValueError(item, f, nextValues);
        if (rangeErr) {
          toast(t(rangeErr), true);
          buildItemPane();
          return;
        }
        const nextExtra = writeExtra(item.cat, item.code, nextValues, oldExtra);
        if (nextExtra === oldExtra) return;
        item.extra = nextExtra;
        item.dirty = true;
        if (item.cat === 2 && item.code === 26 && f.key === 'text') rememberInfoBrickText(nextValues[f.key]);
        pushCommand(t('cmd.field', { label: paramLabel(f) }),
          () => { item.extra = oldExtra; item.dirty = true; afterMutation(); buildItemPane(); },
          () => { item.extra = nextExtra; item.dirty = true; afterMutation(); buildItemPane(); });
        afterMutation();
        // 探照灯：切换花瓣会补默认值、改半径速度会切换提示，重建面板让输入与提示立即一致
        if (item.cat === 0 && item.code === 20) buildItemPane();
      };
      const range = f.type === 'num' ? WEATHER_RANGES[f.key] : null;
      if (range) {
        // 场景控制元件的 7 项天气等级：与关卡设置一致用滑条（1.8 编辑器同样用滑条）
        row.appendChild(rangeControl(values[f.key], range, (v) => commitValue(Number(v))));
      } else if (f.options) {
        const select = document.createElement('select');
        for (const opt of f.options) {
          const o = document.createElement('option');
          o.value = String(opt.value);
          let optText = opt.labelKey ? t(opt.labelKey) : '';
          if (!optText || optText === opt.labelKey) optText = opt.fallback || String(opt.value);
          o.textContent = optText;
          select.appendChild(o);
        }
        select.value = String(values[f.key] ?? 0);
        select.onchange = () => commitValue(Number(select.value));
        row.appendChild(select);
      } else {
        const input = document.createElement(f.type === 'text' ? 'textarea' : 'input');
        if (f.type === 'text') {
          input.rows = 3;
          input.value = values[f.key] ?? '';
        } else {
          input.type = 'number';
          input.value = values[f.key] ?? 0;
        }
        input.onchange = () => commitValue(f.type === 'text' ? input.value : Number(input.value) || 0);
        row.appendChild(input);
      }
      sec.appendChild(row);
    }
    if (item.cat === 0 && item.code === 20) {
      const pv = readExtra(0, 20, item.extra || '');
      if (pv.isPetal && pv.radiusSpeed === 0 && pv.maxRadius > 0) {
        const hint = document.createElement('div');
        hint.className = 'readout';
        hint.textContent = t('spot.zeroSpeedHint');
        sec.appendChild(hint);
      }
    }
    pane.appendChild(sec);
  }

  const trackSec = buildTrackSection(item);
  if (trackSec) pane.appendChild(trackSec);
  const toolSec = buildParamToolsSection(item);
  if (toolSec) pane.appendChild(toolSec);

  const rawSec = document.createElement('div');
  rawSec.className = 'section';
  rawSec.innerHTML = `<h3>${t('item.raw')}</h3>`;
  const rawRow = document.createElement('div');
  rawRow.className = 'field wide';
  const rawInput = document.createElement('input');
  rawInput.type = 'text';
  rawInput.className = 'mono';
  rawInput.value = item.extra || '';
  rawInput.onchange = () => {
    const oldExtra = item.extra;
    const next = rawInput.value;
    if (next === oldExtra) return;
    item.extra = next;
    item.dirty = true;
    pushCommand(t('cmd.raw'),
      () => { item.extra = oldExtra; item.dirty = true; afterMutation(); buildItemPane(); },
      () => { item.extra = next; item.dirty = true; afterMutation(); buildItemPane(); });
    afterMutation();
  };
  rawRow.appendChild(rawInput);
  rawSec.appendChild(rawRow);
  pane.appendChild(rawSec);

  const actions = document.createElement('div');
  actions.className = 'section';
  const row = document.createElement('div');
  row.className = 'btn-row';
  const del = document.createElement('button');
  del.textContent = t('item.delete');
  del.onclick = () => deleteItem(item);
  row.appendChild(del);
  const focus = document.createElement('button');
  focus.textContent = t('item.center');
  focus.onclick = () => focusItem(item);
  row.appendChild(focus);
  actions.appendChild(row);
  pane.appendChild(actions);
}

function buildTrackSection(item) {
  const lv = state.level;
  if (!lv || item.cat !== 0 || (item.code !== 20 && item.code !== 39)) return null;
  const all = lv.items.filter((it) => it.cat === item.cat && it.code === item.code && it.x === item.x && it.y === item.y);
  const sec = document.createElement('div');
  sec.className = 'section';
  const h = document.createElement('h3');
  h.textContent = t(item.code === 20 ? 'spot.tracksHeading' : 'goldfly.tracksHeading', { n: all.length });
  sec.appendChild(h);
  for (let i = 0; i < all.length; i++) {
    const tr = all[i];
    const v = readExtra(0, item.code, tr.extra || '');
    const row = document.createElement('div');
    row.className = 'track-row';
    const label = document.createElement('span');
    label.className = 'mono track-label';
    label.textContent = item.code === 20
      ? t('spot.trackSummary', { n: i + 1, radius: v.radius, angle: v.startAngle, speed: v.radarSpeed, petal: v.isPetal ? t('spot.petalMark') : '' })
      : t('goldfly.trackSummary', { n: i + 1, radius: v.radius, angle: v.startAngle, count: v.count, dir: v.rotation ? t('xf.rotation1') : t('xf.rotation0') });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = t('track.edit');
    edit.disabled = tr === item;
    edit.onclick = () => selectItem(tr);
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = t('track.delete');
    del.onclick = () => deleteItem(tr);
    row.appendChild(label);
    row.appendChild(edit);
    row.appendChild(del);
    sec.appendChild(row);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.id = item.code === 20 ? 'spot-add-track' : 'goldfly-add-track';
  add.textContent = t('track.add');
  add.onclick = () => {
    const idx = all.length;
    const extra = item.code === 20
      ? writeExtra(0, 20, { radius: 96, startAngle: (idx * 45) % 360, radarSpeed: 1, isPetal: 0 }, '')
      : writeExtra(0, 39, { radius: 64 + idx * 8, startAngle: (idx * 30) % 360, count: 12, rotation: 0 }, '');
    const newItem = lv.addItem({ cat: 0, code: item.code, x: item.x, y: item.y, extra, raw: '', dirty: true });
    pushCommand(t('cmd.addTrack'),
      () => { lv.removeItem(newItem); if (state.selected === newItem) state.selected = null; afterMutation(); buildItemPane(); },
      () => { if (!lv.items.includes(newItem)) lv.addItem(newItem); afterMutation(); buildItemPane(); });
    afterMutation();
    buildItemPane();
  };
  sec.appendChild(add);
  const hint = document.createElement('div');
  hint.className = 'readout';
  hint.textContent = t(item.code === 20 ? 'spot.tracksHint' : 'goldfly.tracksHint');
  sec.appendChild(hint);
  return sec;
}

function buildParamToolsSection(item) {
  const wrap = document.createElement('div');
  wrap.className = 'section';
  const h = document.createElement('h3');
  h.textContent = t('item.quickTools');
  wrap.appendChild(h);
  const row = document.createElement('div');
  row.className = 'btn-row wrap';
  const addBtn = (id, label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.textContent = label;
    b.onclick = fn;
    row.appendChild(b);
  };
  if (item.cat === 0 && item.code === 35) addBtn('btn-jump-height', t('jump.open'), openJumpHeightDialog);
  if (item.cat === 2 && item.code === 23) addBtn('btn-scroll-edit', t('scroll.open'), openAutoscrollDialog);
  if (item.cat === 2 && item.code === 33) {
    addBtn('btn-scene-edit', t('scene.open'), () => openSceneControlDialog(item));
    const active = state.scenePreview && state.scenePreview.item === item;
    addBtn('btn-scene-preview', active ? t('scene.stopPreview') : t('scene.startPreview'), () => toggleScenePreview(item));
  }
  if (!row.children.length) return null;
  wrap.appendChild(row);
  return wrap;
}

function focusItem(item) {
  const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
  const s = Math.max(state.view.scale, 1);
  state.view.scale = s;
  state.view.x = ex + 16 - stage.clientWidth / s / 2;
  state.view.y = ey + 16 - stage.clientHeight / s / 2;
  updateZoomLabel();
  requestRender();
}

function deleteItem(item) {
  const lv = state.level;
  if (state.scenePreview && state.scenePreview.item === item) {
    clearScenePreview();
    syncLevelPane();
  }
  const entry = lv.tail.find((e) => e.kind === 'item' && e.item === item);
  if (!entry) return;
  const idx = lv.tail.indexOf(entry);
  lv.removeItem(item);
  if (state.selected === item) state.selected = null;
  pushCommand(t('cmd.delete'),
    () => {
      lv.tail.splice(Math.min(idx, lv.tail.length), 0, entry);
      if (!lv.items.includes(item)) lv.items.push(item);
      afterMutation();
    },
    () => { lv.removeItem(item); afterMutation(); });
  afterMutation();
  buildItemPane();
}

/** 同步删除若干物件并修改某格方块（一次撤销记录；FIX/EDIT-05 联动词条使用） */
function removeItemsAndSetCell(itemsToRemove, cx, cy, newCell, label) {
  const lv = state.level;
  if (!lv) return false;
  const oldCell = lv.cell(cx, cy);
  const records = [];
  for (const it of itemsToRemove) {
    const entry = lv.tail.find((e) => e.kind === 'item' && e.item === it);
    if (entry) records.push({ item: it, entry, idx: lv.tail.indexOf(entry), itemIndex: lv.items.indexOf(it) });
  }
  if (!records.length && oldCell === newCell) return false;
  records.sort((a, b) => a.idx - b.idx);
  for (const rec of records) {
    lv.removeItem(rec.item);
    if (state.selected === rec.item) state.selected = null;
  }
  if (oldCell !== newCell) lv.setCell(cx, cy, newCell);
  pushCommand(label || t('cmd.delete'),
    () => {
      for (const rec of records) {
        lv.tail.splice(Math.min(rec.idx, lv.tail.length), 0, rec.entry);
        if (!lv.items.includes(rec.item)) lv.items.splice(Math.min(rec.itemIndex, lv.items.length), 0, rec.item);
      }
      if (oldCell !== newCell) lv.setCell(cx, cy, oldCell);
      afterMutation();
      buildItemPane();
    },
    () => {
      for (const rec of records) lv.removeItem(rec.item);
      if (oldCell !== newCell) lv.setCell(cx, cy, newCell);
      afterMutation();
      buildItemPane();
    });
  afterMutation();
  buildItemPane();
  return true;
}

function selectItem(item) {
  if (state.scenePreview && state.scenePreview.item !== item) {
    clearScenePreview();
    syncLevelPane();
  }
  state.selected = item;
  const tabs = $('#right-tabs');
  tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.pane === 'item'));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-item'));
  buildItemPane();
  updateStatus();
  requestRender();
}

/* ------------------------------------------------------------------ */
/* 检查面板                                                             */
/* ------------------------------------------------------------------ */

let checkTimer = 0;
function refreshCheck() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(renderCheck, 120);
}

function renderCheck() {
  const pane = $('#pane-check');
  if (!state.level) { pane.innerHTML = `<p class="readout">${t('check.noLevel')}</p>`; return; }
  const result = validateLevel(state.level);
  const warnings = state.level.warnings || [];
  pane.innerHTML = '';
  const summary = document.createElement('div');
  summary.className = 'section';
  const bad = result.errors.length;
  const warn = result.warns.length + warnings.length;
  summary.innerHTML = `<h3>${t('check.result')}</h3>
    <div class="readout">
      <span class="badge ${bad ? 'err' : 'ok'}">${t('check.errors', { n: bad })}</span>
      <span class="badge ${warn ? 'warn' : 'ok'}">${t('check.warnings', { n: warn })}</span>
    </div>`;
  pane.appendChild(summary);
  const list = document.createElement('ul');
  list.className = 'notes';
    for (const msg of result.errors) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'error'));
    for (const msg of result.warns) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'warn'));
    for (const msg of warnings) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'warn'));
    for (const msg of result.info) list.appendChild(note(formatIssue(msg, getLang(), { showCode: state.showCode }), 'info'));
  pane.appendChild(list);
}

function note(text, cls) {
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = text;
  return li;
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

/* ---- EDIT-12 方块自动配对：常开（无开关/快捷键）、组合按钮行、预览/落点、8/68 特例 ---- */
function currentAutopairCheck() {
  if (state.selection.active || state.panMode || state.fillMode) return null;
  if (!state.tool || state.tool.kind !== 'block') return null;
  return autopairCheckFor(state.tool.id);
}

function drawAutopairMini(canvas, cells) {
  const draw = () => {
    const g = canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    const img = getImage('s_blocks_sheet', 0);
    let maxDx = 0;
    let maxDy = 0;
    for (const [dx, dy] of cells) { maxDx = Math.max(maxDx, dx); maxDy = Math.max(maxDy, dy); }
    const cols = maxDx + 1;
    const rows = maxDy + 1;
    const size = Math.max(8, Math.min(20, Math.floor(Math.min((canvas.width - 6) / cols, (canvas.height - 6) / rows)) - 1));
    for (const [dx, dy, id] of cells) {
      const x = 3 + dx * (size + 1);
      const y = 3 + dy * (size + 1);
      const info = MANIFEST.blockCells[String(id)];
      if (img && img.ok && info) {
        g.drawImage(img, info.x, info.y, 32, 32, x, y, size, size);
      } else {
        g.fillStyle = '#5b6b8a';
        g.fillRect(x, y, size, size);
        g.fillStyle = '#fff';
        g.font = `8px ${UI_FONT}`;
        g.fillText(String(id), x + 1, y + size - 2);
      }
    }
  };
  draw();
  const img = getImage('s_blocks_sheet', 0);
  if (img && !img.ok) {
    img.addEventListener('load', draw, { once: true });
    img.addEventListener('error', draw, { once: true });
  }
}

function syncAutopairUI() {
  const bar = $('#autopair-bar');
  if (!bar) return;
  const check = currentAutopairCheck();
  if (check && !autopairChoiceValid(check, state.autopairChoice)) state.autopairChoice = 0;
  if (!check) {
    bar.classList.add('hidden');
    if (bar.dataset.check !== 'off') { bar.innerHTML = ''; bar.dataset.check = 'off'; }
    return;
  }
  bar.classList.remove('hidden');
  const key = [check.check, state.tool.id, state.autopairChoice].join('|');
  if (bar.dataset.check === key) return;
  bar.dataset.check = key;
  bar.innerHTML = '';
  const label = document.createElement('span');
  label.className = 'ap-label';
  label.textContent = state.showCode
    ? t('autopair.bar', { id: state.tool.id, name: blockDisplayName(state.tool.id) })
    : t('autopair.barNoCode', { name: blockDisplayName(state.tool.id) });
  bar.appendChild(label);
  const addBtn = (choice, title, cells) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ap-btn' + (state.autopairChoice === choice ? ' active' : '');
    b.title = title;
    b.dataset.choice = String(choice);
    if (cells) {
      const c = document.createElement('canvas');
      c.width = 46;
      c.height = 46;
      c.className = 'ap-mini';
      b.appendChild(c);
      drawAutopairMini(c, cells);
    } else {
      const span = document.createElement('span');
      span.textContent = t('autopair.single');
      b.appendChild(span);
    }
    b.onclick = () => {
      state.autopairChoice = choice;
      syncAutopairUI();
      requestRender();
      toast(choice
        ? t(state.showCode ? 'autopair.chooseGroup' : 'autopair.chooseGroupNoCode', { id: choice })
        : t('autopair.chooseSingle'));
    };
    bar.appendChild(b);
  };
  addBtn(0, t('autopair.singleHint'), null);
  for (const choice of check.choices) {
    if (!choice) continue;
    const g = AUTOPAIR_GROUPS[String(choice)];
    if (!g) continue;
    const detail = g.cells.map(([dx, dy, id]) => `(${dx},${dy}) ${blockDisplayName(id)}`).join(' / ');
    addBtn(choice, t(state.showCode ? 'autopair.group' : 'autopair.groupNoCode', { id: choice }) + ' — ' + detail, g.cells);
  }
}

/**
 * 自动配对落子（GM82 ed_autopair_place：按住左键/单指拖动可连续摆放）。
 * 一次按下→拖动→抬起合并为一条撤销命令；无效落点只在首次点击时提示，拖拽经过时静默跳过。
 */
function applyAutopairAt(cx, cy, opts = {}) {
  const fromDrag = !!opts.fromDrag;
  const lv = state.level;
  const groupId = fromDrag && state.autopairDrag ? state.autopairDrag.groupId : state.autopairChoice;
  const group = AUTOPAIR_GROUPS[String(groupId)];
  if (!lv || !group) return false;
  const plan = autopairPlan(lv, groupId, cx, cy);
  if (!plan.ok) {
    if (!fromDrag) toast(t('autopair.invalid.' + plan.reason), true);
    return false;
  }
  let drag = state.autopairDrag;
  if (!drag) {
    drag = state.autopairDrag = { groupId, changes: new Map(), count: 0, lastCx: cx, lastCy: cy, lastN: 0 };
  }
  for (const c of plan.cells) {
    const key = c.x + ',' + c.y;
    const ch = drag.changes.get(key);
    if (!ch) drag.changes.set(key, { x: c.x, y: c.y, old: lv.cell(c.x, c.y), new: c.id });
    else ch.new = c.id;
  }
  for (const c of plan.cells) lv.setCell(c.x, c.y, c.id);
  drag.count++;
  drag.lastN = plan.cells.length;
  drag.lastCx = cx;
  drag.lastCy = cy;
  state.lastPointerDown = null;
  if (fromDrag) {
    // 连续拖动期间只标脏 + 重绘，检查/信息面板在抬手时统一刷新，避免经过几十格时卡顿
    lv.dirty = true;
    requestRender();
  } else {
    afterMutation();
  }
  requestRender();
  return true;
}

/** 沿拖动路径逐格落子，避免快速滑动/缩小视图时跳过中间格 */
function autopairDragTo(drag, cx, cy) {
  const x0 = drag.lastCx;
  const y0 = drag.lastCy;
  if (x0 === cx && y0 === cy) return;
  const dx = cx - x0;
  const dy = cy - y0;
  const steps = Math.min(512, Math.max(Math.abs(dx), Math.abs(dy)));
  if (steps <= 0) return;
  for (let i = 1; i <= steps; i++) {
    const x = x0 + Math.round((dx * i) / steps);
    const y = y0 + Math.round((dy * i) / steps);
    applyAutopairAt(x, y, { fromDrag: true });
  }
  drag.lastCx = cx;
  drag.lastCy = cy;
}

/** 结束一次自动配对拖动：合并为一条撤销命令并提示总数 */
function finishAutopairDrag() {
  const drag = state.autopairDrag;
  if (!drag) return;
  state.autopairDrag = null;
  if (!drag.changes.size) return;
  const lv = state.level;
  if (!lv) return;
  const changes = [...drag.changes.values()];
  const apply = (which) => {
    for (const ch of changes) lv.setCell(ch.x, ch.y, which === 'new' ? ch.new : ch.old);
    afterMutation();
    requestRender();
  };
  pushCommand(t('cmd.autopair', { id: drag.groupId }), () => apply('old'), () => apply('new'));
  afterMutation();
  if (drag.count > 1) toast(t('autopair.placedDrag', { count: drag.count }));
    else toast(t(state.showCode ? 'autopair.placed' : 'autopair.placedNoCode', { id: drag.groupId, n: drag.lastN || changes.length }));
}

function drawAutopairHover(lv, cx, cy) {
  const check = currentAutopairCheck();
  if (!check || state.autopairChoice <= 0) return false;
  const plan = autopairPlan(lv, state.autopairChoice, cx, cy);
  const scale = state.view.scale;
  const colors = canvasColors();
  const img = getImage('s_blocks_sheet', 0);
  for (const c of plan.cells) {
    const x = c.x * CELL;
    const y = c.y * CELL;
    if (plan.ok) {
      const info = MANIFEST.blockCells[String(c.id)];
      ctx.globalAlpha = 0.55;
      if (info && img && img.ok) ctx.drawImage(img, info.x, info.y, 32, 32, x, y, CELL, CELL);
      else { ctx.fillStyle = colors.unmapped; ctx.fillRect(x, y, CELL, CELL); }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.accent;
    } else {
      ctx.fillStyle = 'rgba(224, 96, 96, .35)';
      ctx.fillRect(x, y, CELL, CELL);
      ctx.strokeStyle = '#e06060';
    }
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
  }
  return true;
}

function drawHover(lv) {
  const { cx, cy } = state.hover;
  if (state.panMode || !state.tool || !state.hoverActive) return;
  if (state.placeWizard) return;
  const colors = canvasColors();
  const scale = state.view.scale;
  if (state.tool.kind === 'pipe') return;
  if (state.tool.kind === 'eraser') {
    ctx.fillStyle = 'rgba(224, 96, 96, .28)';
    ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
    ctx.strokeStyle = '#e06060';
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(cx * CELL + 0.5, cy * CELL + 0.5, CELL - 1, CELL - 1);
    return;
  }
  if (state.tool.kind === 'block') {
    if (drawAutopairHover(lv, cx, cy)) return;
    if (!lv.isBlockInside(cx, cy)) {
      // 方块不允许摆到界外：红框提示，不显示落子预览
      ctx.fillStyle = 'rgba(224, 96, 96, .22)';
      ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
      ctx.strokeStyle = '#e06060';
      ctx.lineWidth = 1.5 / scale;
      ctx.strokeRect(cx * CELL + 0.5, cy * CELL + 0.5, CELL - 1, CELL - 1);
      return;
    }
    const id = state.tool.id;
    const info = MANIFEST.blockCells[String(id)];
    const img = getImage('s_blocks_sheet', 0);
    ctx.globalAlpha = 0.5;
    if (info && img && img.ok) {
      ctx.drawImage(img, info.x, info.y, 32, 32, cx * CELL, cy * CELL, CELL, CELL);
      if (id === 85) drawBlock85Overlay(cx * CELL, cy * CELL);
    } else {
      ctx.fillStyle = colors.unmapped;
      ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(cx * CELL + 0.5, cy * CELL + 0.5, CELL - 1, CELL - 1);
  } else if (state.tool.kind === 'object') {
    const [ex, ey] = placementEditorPos(
      state.tool.cat, state.tool.code, cx, cy,
      state.mouseWorld ? state.mouseWorld.x : undefined, state.objOffset,
    );
    const targetCx = Math.floor(ex / CELL);
    const targetCy = Math.floor(ey / CELL);
    const limitLines = storageLimitGuideLines(state.tool.cat, state.tool.code, ex, ey);
    const hoverKey = limitLines.x != null || limitLines.y != null ? `${limitLines.x ?? ''}|${limitLines.y ?? ''}` : '';
    if (!isValidObjectPlacement(state.tool.cat, state.tool.code, ex, ey)) {
      // 超出 GM8 四字符坐标可保存范围（上/左最多 -999px），显示红框并拒绝落子
      if (hoverKey && state.storageLimitHoverKey !== hoverKey) {
        state.storageLimitHoverKey = hoverKey;
        triggerStorageLimitWarning(targetCx, targetCy, state.tool.cat, state.tool.code, ex, ey);
      }
      ctx.fillStyle = 'rgba(224, 96, 96, .22)';
      ctx.fillRect(targetCx * CELL, targetCy * CELL, CELL, CELL);
      ctx.strokeStyle = '#e06060';
      ctx.lineWidth = 1.5 / scale;
      ctx.strokeRect(targetCx * CELL + 0.5, targetCy * CELL + 0.5, CELL - 1, CELL - 1);
      return;
    }
    if (state.storageLimitHoverKey) state.storageLimitHoverKey = '';
    const pseudo = {
      cat: state.tool.cat, code: state.tool.code, x: 0, y: 0,
      extra: buildToolExtra(state.tool.cat, state.tool.code),
    };
    ctx.globalAlpha = 0.55;
    if (!drawObjectIcon(pseudo, ex, ey, 0.55)) {
      drawPlaceholder(pseudo, ex, ey, 0.55);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(targetCx * CELL + 0.5, targetCy * CELL + 0.5, CELL - 1, CELL - 1);
    // 强制卷轴 23：桌面端悬停画布即按 GM82 预览绘制 640×480 视口框（与放置后的中心一致）
    if (state.tool.cat === 2 && state.tool.code === 23) {
      const vals = readExtra(2, 23, pseudo.extra || '');
      drawScrollViewportFrame(ex + 16, ey + 16, vals.halfOpen, scale);
    }
  }
}

function triggerStorageLimitWarning(cx, cy, cat = state.tool && state.tool.cat, code = state.tool && state.tool.code, editorX = cx * CELL, editorY = cy * CELL) {
  if (cat == null || code == null) return;
  const lines = storageLimitGuideLines(cat, code, editorX, editorY);
  if (lines.x == null && lines.y == null) return;
  state.storageLimitWarn = {
    start: nowMs(),
    duration: 2400,
    x: lines.x == null ? null : { pos: lines.x },
    y: lines.y == null ? null : { pos: lines.y },
  };
  requestRender();
}

/** 越界时淡入、脉冲、淡出的虚线边界。 */
function drawStorageLimitWarning(lv, viewW, viewH) {
  const warn = state.storageLimitWarn;
  if (!warn || !lv) return;
  const elapsed = nowMs() - warn.start;
  if (elapsed < 0 || elapsed >= warn.duration) return;
  const fadeIn = Math.min(1, elapsed / 240);
  const fadeOut = Math.min(1, (warn.duration - elapsed) / 600);
  const pulse = 0.62 + 0.38 * Math.sin(elapsed / 120);
  const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut * pulse));
  if (alpha <= 0.01) return;
  const scale = state.view.scale;
  ctx.save();
  ctx.strokeStyle = `rgba(224, 96, 96, ${alpha.toFixed(3)})`;
  ctx.lineWidth = 2 / scale;
  ctx.setLineDash([10 / scale, 7 / scale]);
  if (warn.x) {
    const x = warn.x.pos;
    ctx.beginPath();
    ctx.moveTo(x, state.view.y);
    ctx.lineTo(x, state.view.y + viewH);
    ctx.stroke();
  }
  if (warn.y) {
    const y = warn.y.pos;
    ctx.beginPath();
    ctx.moveTo(state.view.x, y);
    ctx.lineTo(state.view.x + viewW, y);
    ctx.stroke();
  }
  ctx.restore();
}

let scrollbarEls = null;

function ensureScrollbars() {
  if (scrollbarEls) return scrollbarEls;
  if (!stage) return null;
  const h = document.createElement('div');
  h.className = 'stage-scrollbar scroll-h';
  const ht = document.createElement('div');
  ht.className = 'scroll-thumb';
  h.appendChild(ht);
  const v = document.createElement('div');
  v.className = 'stage-scrollbar scroll-v';
  const vt = document.createElement('div');
  vt.className = 'scroll-thumb';
  v.appendChild(vt);
  stage.appendChild(h);
  stage.appendChild(v);
  scrollbarEls = { h, ht, v, vt };
  const startDrag = (axis, thumb, track) => (ev) => {
    if (!state.level || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const lv = state.level;
    const scale = state.view.scale;
    const viewW = stage.clientWidth / scale;
    const viewH = stage.clientHeight / scale;
    const total = axis === 'h' ? lv.width : lv.height;
    const view = axis === 'h' ? viewW : viewH;
    if (total <= view + 0.5) return;
    const scrollable = total - view;
    const trackRect = track.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const trackLen = axis === 'h' ? trackRect.width : trackRect.height;
    const thumbLen = axis === 'h' ? thumbRect.width : thumbRect.height;
    const maxThumb = Math.max(1, trackLen - thumbLen);
    const startClient = axis === 'h' ? ev.clientX : ev.clientY;
    const startView = axis === 'h' ? state.view.x : state.view.y;
    const onMove = (ev2) => {
      const cur = axis === 'h' ? ev2.clientX : ev2.clientY;
      const ratio = (cur - startClient) / maxThumb;
      const nv = Math.max(0, Math.min(scrollable, startView + ratio * scrollable));
      if (axis === 'h') state.view.x = nv; else state.view.y = nv;
      requestRender();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      stage.classList.remove('dragging-scroll');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    stage.classList.add('dragging-scroll');
    try { thumb.setPointerCapture(ev.pointerId); } catch { /* synthetic */ }
  };
  ht.addEventListener('pointerdown', startDrag('h', ht, h));
  vt.addEventListener('pointerdown', startDrag('v', vt, v));
  return scrollbarEls;
}

function updateScrollbars() {
  const els = scrollbarEls || ensureScrollbars();
  if (!els) return;
  const lv = state.level;
  if (!lv) { els.h.classList.add('hidden'); els.v.classList.add('hidden'); return; }
  const scale = state.view.scale;
  const viewW = stage.clientWidth / scale;
  const viewH = stage.clientHeight / scale;
  const showH = lv.width > viewW + 0.5;
  const showV = lv.height > viewH + 0.5;
  els.h.classList.toggle('hidden', !showH);
  els.v.classList.toggle('hidden', !showV);
  const trackW = Math.max(20, stage.clientWidth - (showV ? 16 : 0) - 16);
  const trackH = Math.max(20, stage.clientHeight - (showH ? 16 : 0) - 16);
  els.h.style.width = trackW + 'px';
  els.v.style.height = trackH + 'px';
  if (showH) {
    const frac = Math.max(0.05, Math.min(1, viewW / lv.width));
    const tw = Math.max(24, Math.round(trackW * frac));
    els.ht.style.width = tw + 'px';
    const maxX = lv.width - viewW;
    const pos = maxX > 1e-6 ? Math.max(0, Math.min(1, state.view.x / maxX)) : 0;
    els.ht.style.left = Math.round((trackW - tw) * pos) + 'px';
  }
  if (showV) {
    const frac = Math.max(0.05, Math.min(1, viewH / lv.height));
    const th = Math.max(24, Math.round(trackH * frac));
    els.vt.style.height = th + 'px';
    const maxY = lv.height - viewH;
    const pos = maxY > 1e-6 ? Math.max(0, Math.min(1, state.view.y / maxY)) : 0;
    els.vt.style.top = Math.round((trackH - th) * pos) + 'px';
  }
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

function itemsInCell(cx, cy) {
  const lv = state.level;
  const out = [];
  for (const it of lv.items) {
    let ex, ey;
    if (it.cat === 4) { const p = pipeEditorPos(it); ex = p.x; ey = p.y; }
    else [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    if (Math.floor(ex / CELL) === cx && Math.floor(ey / CELL) === cy) out.push(it);
  }
  return out;
}

/* ---- 信息砖文本 / 场景控制参数预览：桌面鼠标悬停 / 选中对应工具时单击 ---- */
function infoBrickItemsInCell(cx, cy) {
  return itemsInCell(cx, cy).filter((it) => it.cat === 2 && it.code === 26);
}

function infoPreviewText(item) {
  return readExtra(2, 26, (item && item.extra) || '').text || '';
}

function sceneControlItemsInCell(cx, cy) {
  return itemsInCell(cx, cy).filter((it) => it.cat === 2 && it.code === 33);
}

/** 按 BGM 编号查曲名（用于场景控制参数预览） */
function bgmTitleForPreview(id) {
  const n = Number(id) || 0;
  const noMusic = Number(MANIFEST.bgmNoMusic) || 600;
  if (n === noMusic) return t(state.showCode ? 'bgm.noMusic' : 'bgm.noMusicNoCode');
  for (const tab of (MANIFEST.bgmTabs || [])) {
    for (const e of ((MANIFEST.bgmPages || {})[String(tab.page)] || [])) {
      if (e.id === n) return e.title + (state.showCode ? ` (#${n})` : '');
    }
  }
  return state.showCode ? '#' + n : t('bgm.unknownTrack');
}

function sceneControlPreviewText(item) {
  const vals = readExtra(2, 33, (item && item.extra) || '');
  const sep = getLang() === 'zh' ? '：' : ': ';
  const yn = (v) => (v ? t('xf.optYes') : t('xf.optNo'));
  const weather = WEATHER.map((key) => `${t('weather.short.' + key)} ${vals[key] ?? 0}`).join(' · ');
  const linked = vals.linked === 1 ? t('scene.linkedCamera') : vals.linked === 2 ? t('scene.linkedBowser') : t('scene.linkedNone');
  return [
    `${t('scene.bgmChange')}${sep}${yn(vals.bgmChange)} · ${bgmTitleForPreview(vals.bgmId)}`,
    `${t('scene.bgpChange')}${sep}${yn(vals.bgpChange)} · ${bgDisplayName(vals.bgpId)}${state.showCode ? ` (#${vals.bgpId})` : ''}`,
    `${t('scene.weatherChange')}${sep}${yn(vals.weatherChange)} · ${weather}`,
    `${t('scene.waterHeightLabel')}${sep}${vals.waterHeight > -64 ? vals.waterHeight : t('scene.noChange')}`,
    `${t('scene.linkedLabel')}${sep}${linked}`,
  ].join('\n');
}

function previewContent(item) {
  if (item && item.cat === 2 && item.code === 33) {
    return { title: t('scene.title'), text: sceneControlPreviewText(item), empty: false };
  }
  const text = infoPreviewText(item);
  return { title: t('info.previewTitle'), text, empty: text.length === 0 };
}

/** 同一格可能同时叠放信息砖(26)与场景控制(33)：当前工具对应的类型优先 */
function previewTargetInCell(cx, cy) {
  const infos = infoBrickItemsInCell(cx, cy);
  const scenes = sceneControlItemsInCell(cx, cy);
  const tool = state.tool;
  const sceneTool = tool && tool.kind === 'object' && tool.cat === 2 && tool.code === 33;
  if (sceneTool && scenes.length) return scenes[scenes.length - 1];
  if (infos.length) return infos[infos.length - 1];
  if (scenes.length) return scenes[scenes.length - 1];
  return null;
}

function hideInfoPreview() {
  if (infoPreviewTimer) { clearInterval(infoPreviewTimer); infoPreviewTimer = 0; }
  state.infoPreview = null;
  const el = $('#info-preview');
  if (el) { el.classList.add('hidden'); el.classList.remove('pinned'); }
}

function positionInfoPreview() {
  const pv = state.infoPreview;
  if (!pv) return;
  const el = $('#info-preview');
  const lv = state.level;
  if (!el || !lv || !lv.items.includes(pv.item)) { hideInfoPreview(); return; }
  const rect = canvas.getBoundingClientRect();
  const s = state.view.scale;
  const cellLeft = rect.left + (pv.cx * CELL - state.view.x) * s;
  const cellTop = rect.top + (pv.cy * CELL - state.view.y) * s;
  const cellSize = CELL * s;
  // 锚点格已滚出画布：收起预览
  if (cellLeft + cellSize < rect.left || cellLeft > rect.right || cellTop + cellSize < rect.top || cellTop > rect.bottom) {
    hideInfoPreview();
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 8;
  const gap = 10;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = cellLeft + cellSize + gap;
  if (left + w > vw - pad) left = cellLeft - w - gap;
  if (left < pad) left = Math.min(Math.max(pad, cellLeft), Math.max(pad, vw - pad - w));
  let top = cellTop + cellSize / 2 - h / 2;
  top = Math.max(pad, Math.min(top, vh - pad - h));
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
}

function showInfoPreview(item, cx, cy, { pinned = false } = {}) {
  if (!state.level || !item || !state.level.items.includes(item)) return;
  const el = $('#info-preview');
  if (!el) return;
  // 已固定的预览不会被悬停预览替换；点击另一块信息砖时由调用方直接切换
  if (state.infoPreview && state.infoPreview.pinned && !pinned) return;
  const cur = state.infoPreview;
  if (cur && cur.item === item && cur.cx === cx && cur.cy === cy && cur.pinned === !!pinned) {
    positionInfoPreview();
    return;
  }
  state.infoPreview = { item, cx, cy, pinned: !!pinned };
  const content = previewContent(item);
  const titleEl = $('#info-preview-title');
  if (titleEl && titleEl.textContent !== content.title) titleEl.textContent = content.title;
  const text = content.text;
  const txt = $('#info-preview-text');
  const empty = !!content.empty;
  if (txt) {
    const shown = empty ? t('info.empty') : text;
    if (txt.textContent !== shown) txt.textContent = shown;
    txt.classList.toggle('empty', empty);
  }
  el.classList.remove('hidden');
  el.classList.toggle('pinned', !!pinned);
  positionInfoPreview();
  if (!infoPreviewTimer) {
    infoPreviewTimer = setInterval(() => {
      if (!state.infoPreview) { clearInterval(infoPreviewTimer); infoPreviewTimer = 0; return; }
      positionInfoPreview();
    }, 120);
  }
}

/** 桌面端鼠标悬停信息砖时显示文本预览；不抢已固定的预览。 */
function updateHoverInfoPreview(e, cx, cy) {
  if (e.pointerType !== 'mouse' || e.buttons || state.modalOpen || state.panMode
    || state.selection.active || state.regionDrag || state.itemDrag || state.panning) {
    if (state.infoPreview && !state.infoPreview.pinned) hideInfoPreview();
    return;
  }
  if (state.infoPreview && state.infoPreview.pinned) return;
  const item = previewTargetInCell(cx, cy);
  if (!item) {
    if (state.infoPreview) hideInfoPreview();
    return;
  }
  const cur = state.infoPreview;
  if (cur && cur.item === item && cur.cx === cx && cur.cy === cy) return;
  showInfoPreview(item, cx, cy, { pinned: false });
}

/* ---- 信息砖（标记 26）：放置时输入文字，默认沿用上一次输入 ---- */
function getLastInfoBrickText() {
  try { return localStorage.getItem(INFO_BRICK_TEXT_KEY) ?? ''; } catch { return ''; }
}

function rememberInfoBrickText(text) {
  try { localStorage.setItem(INFO_BRICK_TEXT_KEY, String(text ?? '')); } catch { /* ignore */ }
}

/** 放置信息砖前弹出文本输入框；确定后以该文本放置，取消不放置。 */
function openInfoBrickDialog(cx, cy, opts = {}) {
  const body = document.createElement('div');
  const hint = document.createElement('p');
  hint.className = 'readout';
  hint.textContent = t('info.hint');
  body.appendChild(hint);
  const row = document.createElement('div');
  row.className = 'field wide';
  const label = document.createElement('label');
  label.textContent = t('xf.text');
  label.htmlFor = 'info-brick-text-input';
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'info-brick-text-input';
  input.autocomplete = 'off';
  input.value = getLastInfoBrickText();
  input.setAttribute('aria-label', t('xf.text'));
  row.appendChild(label);
  row.appendChild(input);
  body.appendChild(row);
  openModal({
    title: t('info.title'),
    body,
    actions: [
      { label: t('ui.cancel') },
      {
        label: t('ui.ok'),
        kind: 'primary',
        id: 'info-brick-ok',
        onClick: () => {
          const text = input.value;
          rememberInfoBrickText(text);
          placeObject(2, 26, cx, cy, {
            extra: writeExtra(2, 26, { text }, ''),
            mouseX: opts.mouseX,
            skipInfoPrompt: true,
          });
          return true;
        },
      },
    ],
  });
  requestAnimationFrame(() => {
    try { input.focus(); input.select(); } catch { /* ignore */ }
  });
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

/* ------------------------------------------------------------------ */
/* 图片资源缓存：Service Worker 缓存已加载的图片，后续访问直接命中缓存       */
/* ------------------------------------------------------------------ */

const IMAGE_ASSET_PATH_RE = /\/(?:assets|img)\//;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg)$/i;

/** 当前页面已经加载过的本站图片 URL（用于把 Service Worker 接管前的图片补进缓存）。 */
function loadedImageAssetUrls() {
  const urls = new Set();
  if (typeof performance === 'undefined' || !performance.getEntriesByType) return [];
  for (const entry of performance.getEntriesByType('resource')) {
    try {
      const url = new URL(entry.name, location.href);
      if (url.origin !== location.origin) continue;
      if (!IMAGE_ASSET_PATH_RE.test(url.pathname) || !IMAGE_EXT_RE.test(url.pathname)) continue;
      urls.add(url.href);
    } catch { /* ignore */ }
  }
  return [...urls];
}

function initImageCache() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  const askWarm = (registration) => {
    if (!registration || !registration.active) return;
    const urls = loadedImageAssetUrls();
    if (urls.length) registration.active.postMessage({ type: 'smwp-cache-images', urls });
  };
  navigator.serviceWorker.register('./sw.js').then((registration) => {
    navigator.serviceWorker.ready.then((readyRegistration) => {
      const reg = readyRegistration || registration;
      // 首次打开时，页面在 SW 接管前已经发出的图片请求不会被 fetch 事件看到，这里补进缓存。
      askWarm(reg);
      if (document.readyState === 'complete') {
        setTimeout(() => askWarm(reg), 800);
      } else {
        window.addEventListener('load', () => {
          askWarm(reg);
          setTimeout(() => askWarm(reg), 800);
        }, { once: true });
      }
    }).catch(() => {});
  }).catch(() => {});
}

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
