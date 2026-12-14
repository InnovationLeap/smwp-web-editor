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
  paletteCodes, iconFor, itemName, codeLabel, toEditor, toStored,
  extraFields, readExtra, writeExtra, isValidPlaceableObject, setObjectOffsetCorrection,
} from './items.js';
import { t, setLang, getLang, initLang, applyStatic } from './i18n.js';
import { addHistoryEntry, listHistory, clearHistory, getHistoryEntry, pruneHistory } from './history.js';
import { placementConflict, canDeleteScenery, canDeleteMark, itemEditorCell } from './rules.js';
import { saveCustomMusicPack, loadCustomMusicPack, clearCustomMusicPack, orderCustomMusicFiles, isAudioFileName } from './music.js';

const $ = (sel, root = document) => root.querySelector(sel);
const MANIFEST = window.SMWP_MANIFEST || { banks: {}, blockCells: {}, blockPages: [], names: {} };
const BANK_ORIGIN = (bank) => {
  const info = MANIFEST.banks && MANIFEST.banks[bank];
  return info && info.origin ? info.origin : [0, 0];
};
const SPRITE_BASE = new URL('assets/sprites/', document.baseURI).href;
const BG_BASE = new URL('assets/backgrounds/', document.baseURI).href;
const SHEET_URL = `${SPRITE_BASE}s_blocks_sheet/0.png`;
const CELL = 32;
const THEME_KEY = 'smwp.theme';

const catLabel = (cat) => t(`cat.${cat}`);
const fieldLabel = (key) => t(`field.${key}`);
const paramLabel = (f) => {
  const key = `xf.${f.key}`;
  const text = t(key);
  return text === key ? f.label : text;
};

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
  historyLimit: 5,
  tool: { kind: 'block', id: 1 },
  toolBeforeEraser: null,
  eraserCell: null,
  page: 0,
  selected: null,
  view: { x: 0, y: 0, scale: 1 },
  hover: { cx: -1, cy: -1 },
  showGrid: true,
  showIcons: true,
  showSolid: true,
  colorAssist: false,
  autosolid: false,
  showWater: true,
  objOffset: true,
  deleteMode: false,
  toolReadyAt: 0,
  toolVariant: {},
  scrollKeys: new Set(),
  waterKeys: new Set(),
  waterSession: null,
  waterCommitTimer: 0,
  cpIndex: -1,
  middleClick: null,
  modalOpen: false,
  pixelCanvas: true,
  showCode: false,
  showBackground: true,
  panoramaSolid: false,
  panoramaAutoscroll: false,
  exportMode: false,
  undo: [],
  redo: [],
  stroke: null,
  panning: null,
  spaceDown: false,
  touchPointers: new Map(),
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
const COLOR_ASSIST_KEY = 'smwp.colorAssist';
const AUTOSOLID_KEY = 'smwp.autosolid';
const SHOW_WATER_KEY = 'smwp.showWater';
const OBJECT_OFFSET_KEY = 'smwp.objectOffset';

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
    state.colorAssist = localStorage.getItem(COLOR_ASSIST_KEY) === '1';
    state.autosolid = localStorage.getItem(AUTOSOLID_KEY) === '1';
    state.showWater = localStorage.getItem(SHOW_WATER_KEY) !== '0';
    state.objOffset = localStorage.getItem(OBJECT_OFFSET_KEY) !== '0';
    const hl = localStorage.getItem(HISTORY_LIMIT_KEY);
    if (hl != null && Number.isFinite(Number(hl))) state.historyLimit = Math.max(0, Math.min(50, Math.trunc(Number(hl))));
  } catch { /* ignore */ }
  syncShowSolidUI();
  syncColorAssistUI();
  syncAutosolidUI();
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
  const n = Math.max(0, Math.min(50, Math.trunc(Number(limit) || 0)));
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

function setShowWater(on) {
  state.showWater = !!on;
  try { localStorage.setItem(SHOW_WATER_KEY, state.showWater ? '1' : '0'); } catch { /* ignore */ }
  const box = $('#ed-water');
  if (box) box.checked = state.showWater;
  requestRender();
}

function markToolSelected() {
  state.toolReadyAt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 260;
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
  '2-25': [{ key: 'bridgeStyle', labelKey: 'xf.bridgeStyle', min: 0, max: 18, def: 0 }],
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

function buildToolExtra(cat, code) {
  const specs = variantSpecsFor(cat, code);
  if (!specs.length) return '';
  const store = state.toolVariant[cat + '-' + code];
  if (!store) return '';
  const fields = extraFields(cat, code);
  let raw = '';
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

function variantLabel(spec) {
  const text = t(spec.labelKey || spec.key);
  return text === spec.labelKey ? (spec.key || '') : text;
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
  hint.textContent = t('water.hint');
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

function adjustToolVariant(delta) {
  const tool = state.tool;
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
  if (state.selected && state.selected.cat === cat && state.selected.code === code) applyVariantToSelected(spec, next);
  toast(t('toast.variant', { label: variantLabel(spec), value: String(next) }));
  requestRender();
  return true;
}

function performMiddleClickAction() {
  const tool = state.tool;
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
  const box = $('#ed-delete-mode');
  if (box) box.checked = state.deleteMode;
  updateDocumentTitle();
  requestRender();
}

function setDeleteMode(on) {
  state.deleteMode = !!on;
  if (state.deleteMode) {
    cancelPendingClick();
    cancelRegionDrag();
    if (state.pipeWizard) cancelPipeWizard(false);
    if (state.accurate) endAccurateMove();
  }
  updateDeleteModeUI();
  toast(t(state.deleteMode ? 'deleteMode.on' : 'deleteMode.off'));
}

async function requestToggleDeleteMode() {
  if (state.deleteMode) {
    const ok = await confirmModal(t('deleteMode.confirmOff'), { danger: false });
    if (ok) setDeleteMode(false);
    else updateDeleteModeUI();
  } else {
    const ok = await confirmModal(t('deleteMode.confirmOn'), {});
    if (ok) setDeleteMode(true);
    else updateDeleteModeUI();
  }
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
  renderPalette();
  buildItemPane();
}

/** 物品名称显示：关闭代码时只显示名称，开启时显示 名称（编号） */
function itemDisplayName(cat, code, withCode = state.showCode) {
  const name = itemName(cat, code);
  const label = codeLabel(cat, code);
  if (!name) return label;
  if (!withCode) return name;
  return getLang() === 'zh' ? `${name}（${label}）` : `${name} (${label})`;
}

function blockDisplayName(id, withCode = state.showCode) {
  const info = MANIFEST.blockCells[String(id)];
  const label = info && info.label;
  if (!label) return String(id);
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
    grid: v('--canvas-grid') || 'rgba(255,255,255,.055)',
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
  $('#zoom-label').textContent = `${Math.round(state.view.scale * 100)}%`;
}

function updateStatus(extra = '') {
  const lv = state.level;
  if (!lv) { $('#status').textContent = t('status.noLevel'); return; }
  const version = lv.settings.has('version') ? lv.settings.get('version').value : '—';
  const parts = [
    state.fileName || 'untitled',
    `${lv.width}×${lv.height}`,
    `v${version}`,
    state.encoding === 'gb18030' ? t('enc.gb18030') : t('enc.utf8'),
    `${Math.round(state.view.scale * 100)}%`,
    t('status.cell', { cx: state.hover.cx, cy: state.hover.cy }),
  ];
  if (extra) parts.push(extra);
  $('#status').textContent = parts.join(' · ');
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
  cmd.undoFn();
  state.redo.push(cmd);
  updateUndoButtons();
  afterMutation();
  toast(t('toast.undo', { label: cmd.label || t('tab.level') }));
}

function redo() {
  const cmd = state.redo.pop();
  if (!cmd) { toast(t('toast.redoNothing')); return; }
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
    state.page = 0;
    state.tool = { kind: 'block', id: 1 };
    state.hover = { cx: -1, cy: -1 };
    state.lastPointerDown = null;
    state.suppressClick = false;
    state.pipeWizard = null;
    state.accurate = null;
    state.regionDrag = null;
    state.scrollKeys.clear();
    state.waterKeys.clear();
    clearTimeout(state.waterCommitTimer);
    state.waterSession = null;
    state.deleteMode = false;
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
    state.page = 0;
    state.tool = { kind: 'block', id: 1 };
    state.lastPointerDown = null;
    state.suppressClick = false;
    state.pipeWizard = null;
    state.accurate = null;
    state.regionDrag = null;
    state.scrollKeys.clear();
    state.waterKeys.clear();
    clearTimeout(state.waterCommitTimer);
    state.waterSession = null;
    state.deleteMode = false;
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
  let drawY = ey + 32;
  // GM82 编辑器对倒向食人花（7/9/45/47）的精灵下移
  if (item.code === 7) drawY += 18;
  else if (item.code === 9 || item.code === 45 || item.code === 47) drawY += 19;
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
  ctx.font = 'bold 14px sans-serif';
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
    ctx.font = 'bold 14px sans-serif';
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
    drawPanoSprite('s_enemiesblock2', 0, x, cy);
    ctx.save();
    ctx.font = 'bold 14px sans-serif';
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
    drawPanoSprite('s_enemiesblock3', 0, item.exitX, item.exitY);
    ctx.save();
    ctx.font = 'bold 14px sans-serif';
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
      add('s_enemiesblock2', 0); add('s_enemiesblock3', 0);
    } else if (cat === 6) {
      add('s_blocks_sheet', 0);
    }
  }
}

/** 渲染整关到离屏 canvas，返回 {canvas, scale, w, h}；失败时抛出 */
async function buildPanorama() {
  const lv = state.level;
  if (!lv) throw new Error('no level');
  const scale = panoramaScale(lv);
  const w = Math.max(1, Math.round(lv.width * scale));
  const h = Math.max(1, Math.round(lv.height * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const prevCtx = ctx;
  const prevView = state.view;
  const prevHover = state.hover;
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

function renderPalette() {
  updateEraserButtons();
  const palette = $('#palette');
  const pages = $('#block-pages');
  palette.innerHTML = '';
  pages.innerHTML = '';
  const activeTab = document.querySelector('#palette-tabs button.active');
  const catKey = activeTab ? activeTab.dataset.cat : 'block';

  if (catKey === 'block') {
    // 与 SMWP 编辑器一致：每页 12 列 x 7 行、共 84 格，空格保留（global.blocks_palette 原样）
    palette.classList.add('blocks-grid');
    const gap = 2;
    const avail = (palette.clientWidth || 290) - 16 - gap * 11;
    const cellSize = Math.max(16, Math.floor(avail / 12));
    palette.style.setProperty('--block-cell', `${cellSize}px`);
    pages.style.display = 'flex';
    for (let p = 0; p < MANIFEST.blockPages.length; p++) {
      const b = document.createElement('button');
      b.textContent = `${p + 1}`;
      b.className = p === state.page ? 'active' : '';
      b.onclick = () => { state.page = p; renderPalette(); };
      pages.appendChild(b);
    }
    const pageText = t('palette.page', { page: state.page + 1, pages: MANIFEST.blockPages.length });
    $('#palette-info').textContent = `${pageText} · ${t('palette.blockHint')}`;
    const ids = MANIFEST.blockPages[state.page] || [];
    for (const id of ids) {
      if (!id) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        palette.appendChild(slot);
        continue;
      }
      const cell = document.createElement('button');
      cell.className = 'cell' + (state.tool.kind === 'block' && state.tool.id === id ? ' active' : '');
      const info = MANIFEST.blockCells[String(id)];
      if (info) {
        const scale = cellSize / CELL;
        cell.style.backgroundImage = `url("${SHEET_URL}")`;
        cell.style.backgroundSize = `${384 * scale}px ${1312 * scale}px`;
        cell.style.backgroundPosition = `${-info.x * scale}px ${-info.y * scale}px`;
        cell.style.imageRendering = 'pixelated';
      } else {
        cell.innerHTML = `<span class="empty">${id}</span>`;
      }
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = String(id);
      cell.appendChild(tag);
      cell.title = blockDisplayName(id);
      cell.onclick = () => {
        state.tool = { kind: 'block', id };
        state.pipeWizard = null;
        state.accurate = null;
        markToolSelected();
        renderPalette();
        updateStatus(t('toast.pickBlock', { label: blockDisplayName(id) }));
        closeDrawersOnMobile();
      };
      palette.appendChild(cell);
    }
    return;
  }

  pages.style.display = 'none';
  palette.classList.remove('blocks-grid');
  palette.style.removeProperty('--block-cell');

  if (catKey === '4') {
    $('#palette-info').textContent = t('palette.pipeHint');
    const cell = document.createElement('button');
    cell.className = 'cell' + (state.tool.kind === 'pipe' ? ' active' : '');
    cell.style.backgroundImage = `url("${SPRITE_BASE}s_enemiesblock2/0.png")`;
    cell.style.backgroundSize = '32px 32px';
    cell.style.backgroundPosition = 'center';
    cell.style.backgroundRepeat = 'no-repeat';
    cell.style.imageRendering = 'pixelated';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = '4';
    cell.appendChild(tag);
    cell.title = t('pipe.toolHint');
    cell.onclick = () => {
      state.tool = { kind: 'pipe' };
      state.pipeWizard = null;
      state.accurate = null;
      markToolSelected();
      state.selected = null;
      buildItemPane();
      renderPalette();
      updateStatus(t('pipe.stepStart'));
      toast(t('pipe.stepStart'));
      closeDrawersOnMobile();
    };
    palette.appendChild(cell);
    return;
  }
  const cat = Number(catKey);
  $('#palette-info').textContent = t('palette.objHint', { cat: catLabel(cat) });
  for (const code of paletteCodes(cat)) {
    const cell = document.createElement('button');
    cell.className = 'cell' + (state.tool.kind === 'object' && state.tool.cat === cat && state.tool.code === code ? ' active' : '');
    if (cat === 1 && code === 42) {
      // 模仿者：面板里画默认方块 1，并标注 42
      const info = MANIFEST.blockCells['1'];
      if (info) {
        const scale = 40 / CELL;
        cell.style.backgroundImage = `url("${SHEET_URL}")`;
        cell.style.backgroundSize = `${384 * scale}px ${1312 * scale}px`;
        cell.style.backgroundPosition = `${-info.x * scale}px ${-info.y * scale}px`;
        cell.style.imageRendering = 'pixelated';
      }
    } else {
      const icon = iconFor(cat, code, { assist: state.colorAssist });
      if (icon) {
        const sizes = MANIFEST.bankSizes || {};
        const boxes = MANIFEST.bankFrames || {};
        const box = (boxes[icon.bank] || [])[icon.frame];
        const size = sizes[icon.bank];
        if (box && size) {
          // 按内容包围盒裁剪：景物库里 320x372 的画布只有 32x32 是图标，直接缩会看不见
          // manifest 里的 box 是 PIL getbbox 的 [left, top, right, bottom]，要换算成宽高再居中
          const bw = box[2] - box[0];
          const bh = box[3] - box[1];
          const scale = Math.min(36 / bw, 36 / bh);
          // 背景定位区域是 padding-box（40px 格子去掉 1px 边框 = 38px）
          const inner = 38;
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
      } else {
        cell.innerHTML = `<span class="empty">${code}</span>`;
      }
    }
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = String(code);
    cell.appendChild(tag);
    cell.title = itemDisplayName(cat, code);
    cell.onclick = () => {
      state.tool = { kind: 'object', cat, code };
      state.pipeWizard = null;
      state.accurate = null;
      markToolSelected();
      state.selected = null;
      if (cat === 2 && (code === 18 || code === 22 || code === 31) && !state.showSolid) setShowSolid(true);
      buildItemPane();
      renderPalette();
      updateStatus(t('toast.pickObj', { label: itemDisplayName(cat, code) }));
      closeDrawersOnMobile();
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
  saveAsBtn.title = t('save.saveAsHint');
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
      input.title = t('resize.readonlyHint');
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
  resizeBtn.title = t('resize.openHint');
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
  waterBtn.title = t('water.openHint');
  waterBtn.onclick = openWaterDialog;
  resizeRow.appendChild(waterBtn);
  resizeRow.classList.add('wrap');
  head.appendChild(resizeRow);
  pane.appendChild(head);

  const flags = document.createElement('div');
  flags.className = 'section';
  flags.innerHTML = `<h3>${t('level.flags')}</h3>`;
  const box = document.createElement('div');
  box.className = 'flags';
  for (const key of FLAGS) {
    const wrap = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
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
  for (const key of FLUID) {
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${t(`fluid.${key}`)}</label>`;
    const input = document.createElement('input');
    input.type = 'number';
    input.value = lv.getSetting(key, 0);
    input.onchange = () => setSettingValue(key, Number(input.value));
    row.appendChild(input);
    fluid.appendChild(row);
  }
  for (const key of WEATHER) {
    const row = document.createElement('div');
    row.className = 'field';
    row.innerHTML = `<label>${t(`weather.${key}`)}</label>`;
    row.appendChild(rangeControl(lv.getSetting(key, 0), WEATHER_RANGES[key], (v) => setSettingValue(key, v)));
    fluid.appendChild(row);
  }
  pane.appendChild(fluid);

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
  langSelect.onchange = () => setLang(langSelect.value);
  langRow.appendChild(langSelect);
  look.appendChild(langRow);
  pane.appendChild(look);

  const display = document.createElement('div');
  display.className = 'section';
  display.innerHTML = `<h3>${t('level.display')}</h3>`;
  const bgRow = document.createElement('label');
  bgRow.className = 'chk';
  bgRow.title = t('editor.drawBackgroundHint');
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
  solidRow.title = t('editor.showSolidHint');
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
  const delModeRow = document.createElement('label');
  delModeRow.className = 'chk';
  delModeRow.title = t('editor.deleteModeHint');
  const delModeBox = document.createElement('input');
  delModeBox.type = 'checkbox';
  delModeBox.id = 'ed-delete-mode';
  delModeBox.checked = state.deleteMode;
  delModeBox.onchange = () => { requestToggleDeleteMode(); };
  delModeRow.appendChild(delModeBox);
  delModeRow.appendChild(document.createTextNode(t('editor.deleteMode')));
  display.appendChild(delModeRow);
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
  histInput.max = '50';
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
  renderHistoryList();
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
    ctx.font = 'bold 12px sans-serif';
    ctx.fillStyle = '#ffd24a';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3 / state.view.scale;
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
        label.textContent = bgDisplayName(id) + ' (#' + id + ')';
        card.appendChild(label);
        card.title = bgDisplayName(id) + ' #' + id;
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
    el.textContent = t(state.bgmAudio.paused ? 'bgm.statusPaused' : 'bgm.statusPlaying', { name: state.bgmPreviewName });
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
  pauseBtn.textContent = t('bgm.stopToggle');
  pauseBtn.title = t('bgm.stopToggleHint');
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
      toast(t('bgm.loaded', { n: tracks.length, pack }));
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
      state.bgmIdleText = t('bgm.customHint');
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
        const label = e.title + '  #' + e.id;
        listEl.appendChild(makeTrackButton(label, e.id, null, e.title, false));
      }
    }
    refreshBgmStatusText();
  };

  const actions = [
    {
      label: t('bgm.noMusic'),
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
  const v = Math.trunc(Number(values[f.key]));
  if (!Number.isFinite(v)) return 'toast.invalidNumber';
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
    pane.innerHTML = `<p class="readout">${t('item.hint')}</p>`;
    return;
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
        if (f.type === 'coord' && !isValidCoordValue(Number(val))) {
          toast(t('toast.coordRange', { min: COORD_MIN, max: COORD_MAX }), true);
          buildItemPane();
          return;
        }
        const oldExtra = item.extra;
        const nextValues = { ...readExtra(item.cat, item.code, oldExtra) };
        nextValues[f.key] = val;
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
        pushCommand(t('cmd.field', { label: paramLabel(f) }),
          () => { item.extra = oldExtra; item.dirty = true; afterMutation(); buildItemPane(); },
          () => { item.extra = nextExtra; item.dirty = true; afterMutation(); buildItemPane(); });
        afterMutation();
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
          o.textContent = t(opt.labelKey) || String(opt.value);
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
    pane.appendChild(sec);
  }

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

/** 同步删除若干物件并修改某格地形（一次撤销记录；FIX/EDIT-05 联动词条使用） */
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
  for (const msg of result.errors) list.appendChild(note(formatIssue(msg, getLang()), 'error'));
  for (const msg of result.warns) list.appendChild(note(formatIssue(msg, getLang()), 'warn'));
  for (const msg of warnings) list.appendChild(note(formatIssue(msg, getLang()), 'warn'));
  for (const msg of result.info) list.appendChild(note(formatIssue(msg, getLang()), 'info'));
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
  if (state.showSolid) drawSolidLayer(lv, vx, vy, viewW, viewH);
  drawSelectionHighlight(lv);
  drawAccurateHighlight();
  drawHover(lv);
  if (state.tool && state.tool.kind === 'pipe') drawPipeWizardPreview(lv);
  if (state.regionDrag) drawRegionDragPreview(lv);
  updateScrollbars();
}

function drawWater(lv, vx, vy, viewW, viewH) {
  const water = Number(lv.header.waterLevel) || 0;
  const top = Math.max(0, Math.min(lv.height, water));
  if (top >= lv.height) return;
  const lava = lv.getSetting('lava', 0) ? 1 : 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, lv.width, lv.height);
  ctx.clip();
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

function drawTerrain(lv, vx, vy, viewW, viewH) {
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
      } else {
        ctx.fillStyle = info ? colors.block : colors.unmapped;
        ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
        if (state.view.scale >= 0.7) {
          ctx.fillStyle = colors.label;
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(String(id), cx * CELL + 16, cy * CELL + 20);
        }
      }
    }
  }
}

function drawGrid(lv, vx, vy, viewW, viewH) {
  const colors = canvasColors();
  const step = CELL;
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
}

function isSolidMarker(item) {
  return item.cat === 2 && (item.code === 18 || item.code === 22 || item.code === 31);
}

function drawItemSprite(item, ex, ey, scale) {
  if (!drawObjectIcon(item, ex, ey)) {
    drawPlaceholder(item, ex, ey, 1);
  }
  // 缩得很小时物件图标只剩几个像素，补一个分类色小方块保证可见（奖励/景物尤其明显）
  if (scale < 0.35 && !state.exportMode && (item.cat === 1 || item.cat === 3)) {
    const size = Math.max(7 / scale, 6);
    ctx.fillStyle = categoryColor(item.cat);
    ctx.globalAlpha = 0.95;
    ctx.fillRect(
      Math.floor(ex / CELL) * CELL + CELL / 2 - size / 2,
      Math.floor(ey / CELL) * CELL + CELL / 2 - size / 2,
      size, size,
    );
    ctx.globalAlpha = 1;
  }
}

/** GM8 层级：景物/模仿者(10) 在方块(9)与其余物件(6)之下；在绘制地形前调用 */
function drawSceneryLayer(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  const scale = state.view.scale;
  for (const item of lv.items) {
    if (item.cat !== 1) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey, scale);
  }
}

/** 主物件层：敌人(0) / 标记(2，不含动态置顶的 18/22/31) / 奖励(3) */
function drawMainLayer(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  const scale = state.view.scale;
  for (const item of lv.items) {
    if (item.cat === 4 || item.cat === 1) continue;
    if (item.cat !== 0 && item.cat !== 2 && item.cat !== 3) continue;
    if (isSolidMarker(item)) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey, scale);
  }
}

/** SOLID(18)/SEALER(22)/LEDGE(31) 动态 depth=-1000，置顶绘制 */
function drawSolidLayer(lv, vx, vy, viewW, viewH) {
  if (!state.showSolid) return;
  const margin = 256;
  const scale = state.view.scale;
  for (const item of lv.items) {
    if (!isSolidMarker(item)) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawItemSprite(item, ex, ey, scale);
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
    drawPanoSprite('s_enemiesblock2', 0, e.x, e.y);
    drawPanoSprite('s_enemiesblock3', 0, e.exitX, e.exitY);
    ctx.save();
    ctx.font = 'bold 14px sans-serif';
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
  drawPipeBlockGhost(ex, ey, 's_enemiesblock2', 0.9);
  if (wiz.stage === 1) {
    const dir = directionFromPoint(ex, ey, state.mouseWorld);
    drawDirArrow(ex, ey, dir, 1);
  } else if (wiz.stage === 2) {
    if (cx >= 0 && cy >= 0) drawPipeBlockGhost(cx * CELL, cy * CELL, 's_enemiesblock3', 0.5);
  } else if (wiz.stage === 3) {
    drawPipeBlockGhost(wiz.exitX, wiz.exitY, 's_enemiesblock3', 0.9);
    const dir = directionFromPoint(wiz.exitX, wiz.exitY, state.mouseWorld);
    drawDirArrow(wiz.exitX, wiz.exitY, dir, 1);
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
    toast(t('pipe.stepDirIn'));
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
    toast(t('pipe.stepDirOut'));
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
  if (state.deleteMode) { deleteModeClear(cx, cy); return; }
  if (state.pipeWizard) { cancelPipeWizard(); return; }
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

/** EDIT-06 超级删除：清空格内地形与所有物件（含同格 SOLID/SEALER；通道编号实时重排） */
function deleteModeClear(cx, cy) {
  const lv = state.level;
  if (!lv) return;
  const list = itemsInCell(cx, cy);
  const oldCell = lv.cell(cx, cy);
  if (!list.length && oldCell === 0) return;
  removeItemsAndSetCell(list, cx, cy, 0, t('cmd.deleteMode'));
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
    ctx.globalAlpha = prev * (alphaOverride ?? 1);
    ctx.drawImage(sheet, info.x, info.y, 32, 32, ex, ey, 32, 32);
    ctx.globalAlpha = prev;
    return true;
  }
  const icon = iconFor(item.cat, code, {
    color: (code === 27 || code === 28 || code === 29) ? (Number((item.extra || '')[0]) || 0) : 0,
    assist: state.colorAssist,
  });
  if (!icon) return false;
  const img = getImage(icon.bank, icon.frame);
  if (!img || !img.ok) return false;
  const [ox, oy] = BANK_ORIGIN(icon.bank);
  const dx = ex + icon.ax - ox;
  const dy = ey + icon.ay - oy;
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
  ctx.font = 'bold 10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(codeLabel(item.cat, item.code), Math.floor(ex / CELL) * CELL + 16, Math.floor(ey / CELL) * CELL + 16);
  ctx.globalAlpha = 1;
}

function categoryColor(cat) {
  return { 0: '#b5563e', 1: '#3f7f6e', 2: '#4a5f9e', 3: '#9e8a3a', 4: '#5d6b3f', 6: '#7a4a8f' }[cat] || '#555';
}

function drawHover(lv) {
  const { cx, cy } = state.hover;
  if (cx < 0 || cy < 0 || !state.tool) return;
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
    const id = state.tool.id;
    const info = MANIFEST.blockCells[String(id)];
    const img = getImage('s_blocks_sheet', 0);
    ctx.globalAlpha = 0.5;
    if (info && img && img.ok) {
      ctx.drawImage(img, info.x, info.y, 32, 32, cx * CELL, cy * CELL, CELL, CELL);
    } else {
      ctx.fillStyle = colors.unmapped;
      ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(cx * CELL + 0.5, cy * CELL + 0.5, CELL - 1, CELL - 1);
  } else if (state.tool.kind === 'object') {
    const pseudo = {
      cat: state.tool.cat, code: state.tool.code, x: 0, y: 0,
      extra: buildToolExtra(state.tool.cat, state.tool.code),
    };
    const [ex, ey] = [cx * CELL, cy * CELL];
    ctx.globalAlpha = 0.55;
    if (!drawObjectIcon(pseudo, ex, ey, 0.55)) {
      drawPlaceholder(pseudo, ex, ey, 0.55);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(cx * CELL + 0.5, cy * CELL + 0.5, CELL - 1, CELL - 1);
  }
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

function loop(now) {
  const tNow = typeof now === 'number' ? now : (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (state.accurate) updateAccurateHold(tNow);
  if (state.scrollKeys.size && !state.accurate && !state.modalOpen && !state.regionDrag && !state.panning) applyScrollStep();
  if (state.level && stepBackgroundAnimation(tNow)) requestRender();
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

function beginStroke() {
  state.stroke = { kind: 'block', changes: new Map(), redo: new Map() };
}

function paintCell(cx, cy, id) {
  const lv = state.level;
  if (!lv) return;
  if (cx < 0 || cy < 0 || cx >= lv.cellsX || cy >= lv.cellsY) return;
  const old = lv.cell(cx, cy);
  if (old === id) return;
  const key = `${cx},${cy}`;
  if (!state.stroke.changes.has(key)) state.stroke.changes.set(key, old);
  state.stroke.redo.set(key, id);
  lv.setCell(cx, cy, id);
  requestRender();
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
  pushCommand(t('cmd.paint'),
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
  const editorX = cx * CELL;
  const editorY = cy * CELL;
  const [sx, sy] = toStored(cat, code, editorX, editorY);
  const conflict = placementConflict(lv.items, cat, code, cx, cy);
  if (conflict) {
    if (!opts.quiet) toast(t(conflict), true);
    return null;
  }
  const item = lv.addItem({ cat, code, x: sx, y: sy, extra: opts.extra || '', raw: '', dirty: true });
  pushCommand(t('cmd.place'),
    () => { lv.removeItem(item); if (state.selected === item) state.selected = null; afterMutation(); },
    () => { lv.addItem(item); afterMutation(); });
  afterMutation();
  return item;
}

function eraseAt(cx, cy) {
  const lv = state.level;
  const list = itemsInCell(cx, cy);
  if (list.length) {
    deleteItem(list[list.length - 1]);
    return;
  }
  if (lv.cell(cx, cy) !== 0) {
    const old = lv.cell(cx, cy);
    lv.setCell(cx, cy, 0);
    pushCommand(t('cmd.erase'),
      () => { lv.setCell(cx, cy, old); afterMutation(); },
      () => { lv.setCell(cx, cy, 0); afterMutation(); });
    afterMutation();
  }
}

function updateEraserButtons() {
  const active = state.tool && state.tool.kind === 'eraser';
  document.querySelectorAll('.eraser-btn').forEach((btn) => btn.classList.toggle('active', active));
}

function toggleEraser() {
  if (state.pipeWizard) cancelPipeWizard(false);
  if (state.tool && state.tool.kind === 'eraser') {
    state.tool = state.toolBeforeEraser || { kind: 'block', id: 1 };
    state.toolBeforeEraser = null;
    updateStatus();
  } else {
    state.toolBeforeEraser = state.tool;
    state.tool = { kind: 'eraser' };
    updateStatus(t('toast.pickEraser'));
  }
  markToolSelected();
  updateEraserButtons();
  renderPalette();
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
    markToolSelected();
    if (it.cat === 2 && (it.code === 18 || it.code === 22 || it.code === 31) && !state.showSolid) setShowSolid(true);
    renderPalette();
      updateStatus(t('toast.pickedObj', { label: itemDisplayName(it.cat, it.code) }));
    closeDrawersOnMobile();
    return;
  }
  const id = state.level.cell(cx, cy);
  if (id > 0) {
    state.tool = { kind: 'block', id };
    markToolSelected();
    state.page = pageOfBlock(id);
    renderPalette();
      updateStatus(t('toast.pickedBlock', { label: blockDisplayName(id) }));
    closeDrawersOnMobile();
  }
}

function pageOfBlock(id) {
  const pages = MANIFEST.blockPages || [];
  for (let p = 0; p < pages.length; p++) if (pages[p].includes(id)) return p;
  return 0;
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
  let label = acc.item.cat === 4 ? t('cat.4') : (itemName(acc.item.cat, acc.item.code) || codeLabel(acc.item.cat, acc.item.code));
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
    beginStroke();
    paintCell(pending.cx, pending.cy, pending.id);
    if (!state.pointerDown) endStroke();
  } else if (pending.kind === 'object') {
    placeObject(pending.cat, pending.code, pending.cx, pending.cy, { extra: pending.extra || '' });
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

canvas.addEventListener('pointerdown', (e) => {
  if (!state.level) return;
  if (e.pointerType === 'touch') {
    if (state.touchPointers.size === 0) state.touchGestureSuppressed = false;
    state.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.touchPointers.size >= 2) {
      cancelPendingClick();
      cancelRegionDrag();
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

  if (e.button === 1 || state.spaceDown || (e.button === 2 && e.altKey)) {
    if (e.button === 1 && !state.spaceDown) state.middleClick = { x: e.clientX, y: e.clientY, moved: false };
    state.panning = { x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y };
    canvas.classList.add('panning');
    return;
  }
  if (e.button === 0) {
    state.pointerDown = true;
    if (e.altKey) { pickAt(cx, cy); return; }
    const readyNow = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (state.toolReadyAt && readyNow < state.toolReadyAt) return;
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
      const regionKind = tcat === 2 && tcode === 34 ? 'camera'
        : (tcat === 2 && tcode === 32 && state.fluidPlace.type === 2) ? 'fluid'
          : (tcat === 0 && (tcode === 40 || tcode === 41)) ? 'fish' : null;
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
        else scheduleClickEdit({
          kind: 'object', cat: state.tool.cat, code: state.tool.code,
          extra: buildToolExtra(state.tool.cat, state.tool.code),
        }, cx, cy);
        return;
      }
    }
    if (state.tool.kind === 'block') {
      beginStroke();
      paintCell(cx, cy, state.tool.id);
    } else if (state.tool.kind === 'object') {
      placeObject(state.tool.cat, state.tool.code, cx, cy, {
        extra: buildToolExtra(state.tool.cat, state.tool.code),
      });
    }
  } else if (e.button === 2) {
    handleRightClick(cx, cy);
  }
});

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
      const next = Math.min(4, Math.max(0.05, state.pinch.scale * (dist / state.pinch.dist)));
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
  if (cx !== state.hover.cx || cy !== state.hover.cy) {
    state.hover = { cx, cy };
    updateStatus();
    requestRender();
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
  } else if (state.tool.kind === 'object' && (e.buttons & 1) && !e.altKey) {
    placeObject(state.tool.cat, state.tool.code, cx, cy, {
      quiet: true,
      extra: buildToolExtra(state.tool.cat, state.tool.code),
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
    }
  } else if (!e || e.pointerType !== 'touch') {
    state.pointerDown = false;
  }
  if (state.pinch) return;
  const middleClick = e && e.type === 'pointerup' && state.middleClick && !state.middleClick.moved && state.panning;
  state.middleClick = null;
  if (state.panning) {
    state.panning = null;
    canvas.classList.remove('panning');
  }
  state.eraserCell = null;
  state.suppressClick = false;
  endStroke();
  if (middleClick) performMiddleClickAction();
}

canvas.addEventListener('pointerup', (e) => {
  if (state.regionDrag) {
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
canvas.addEventListener('pointercancel', (e) => { cancelRegionDrag(); cancelPendingClick(); endPointer(e); });

canvas.addEventListener('pointerleave', () => {
  state.hover = { cx: -1, cy: -1 };
  state.mouseWorld = null;
  requestRender();
});

canvas.addEventListener('wheel', (e) => {
  if (!state.level) return;
  if (e.altKey) {
    const handled = adjustToolVariant(e.deltaY > 0 ? 1 : -1);
    if (handled) { e.preventDefault(); return; }
  }
  e.preventDefault();
  const world = screenToWorld(e.clientX, e.clientY);
  const factor = Math.exp(-e.deltaY * 0.0015);
  const next = Math.min(4, Math.max(0.05, state.view.scale * factor));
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
  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  const list = itemsInCell(cx, cy);
  if (list.length) selectItem(list[list.length - 1]);
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* ------------------------------------------------------------------ */
/* 顶栏 / 拖放 / 快捷键                                                  */
/* ------------------------------------------------------------------ */

$('#btn-open').onclick = () => { requestOpenLevel(); };
$('#file-input').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file && await confirmDiscard(t('action.open'))) loadFromFile(file);
  e.target.value = '';
};
$('#btn-new').onclick = () => { requestNewLevel(); };
$('#btn-save').onclick = () => saveCurrent();
$('#btn-save-plain').onclick = () => saveLevel('smwlx');
$('#btn-json').onclick = exportJson;
$('#btn-panorama').onclick = () => exportPanorama($('#btn-panorama'));
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
$('#btn-fit').onclick = fitView;
$('#chk-grid').onchange = (e) => { state.showGrid = e.target.checked; requestRender(); };
$('#chk-icons').onchange = (e) => { state.showIcons = e.target.checked; requestRender(); };
$('#chk-solid').onchange = (e) => setShowSolid(e.target.checked);
$('#btn-eraser').onclick = toggleEraser;
$('#m-eraser').onclick = toggleEraser;
$('#btn-palette').onclick = () => toggleSidebar('left');
$('#btn-props').onclick = () => toggleSidebar('right');
$('#backdrop').onclick = closeDrawers;
$('#m-undo').onclick = undo;
$('#m-redo').onclick = redo;
$('#m-fit').onclick = fitView;
$('#m-zoom-in').onclick = () => zoomBy(1.25);
$('#m-zoom-out').onclick = () => zoomBy(0.8);

function zoomBy(factor) {
  const rect = canvas.getBoundingClientRect();
  const sx = rect.left + rect.width / 2;
  const sy = rect.top + rect.height / 2;
  const world = screenToWorld(sx, sy);
  const next = Math.min(4, Math.max(0.05, state.view.scale * factor));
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

/* ---------- 桌面端侧栏折叠 ---------- */

const SIDEBAR_KEYS = { left: 'smwp.sidebar.left', right: 'smwp.sidebar.right' };

function isMobileLayout() {
  return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
}

function setSidebarVisible(side, visible) {
  document.body.classList.toggle(`hide-${side}`, !visible);
  try { localStorage.setItem(SIDEBAR_KEYS[side], visible ? '1' : '0'); } catch { /* ignore */ }
  updateSidebarButtons();
  requestAnimationFrame(() => {
    if (side === 'left') renderPalette();
    requestRender();
  });
}

function toggleSidebar(side) {
  if (isMobileLayout()) {
    toggleDrawer(side);
    return;
  }
  setSidebarVisible(side, document.body.classList.contains(`hide-${side}`));
}

function updateSidebarButtons() {
  const mobile = isMobileLayout();
  for (const side of ['left', 'right']) {
    const btn = $(side === 'left' ? '#btn-palette' : '#btn-props');
    if (!btn) continue;
    const open = mobile
      ? document.body.classList.contains(`panel-${side}`)
      : !document.body.classList.contains(`hide-${side}`);
    const label = t(`sidebar.${open ? 'hide' : 'show'}${side === 'left' ? 'Left' : 'Right'}`);
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
}

function initSidebarPrefs() {
  for (const side of ['left', 'right']) {
    let hidden = false;
    try { hidden = localStorage.getItem(SIDEBAR_KEYS[side]) === '0'; } catch { /* ignore */ }
    if (hidden) document.body.classList.add(`hide-${side}`);
  }
  updateSidebarButtons();
}

function onLangChange() {
  updateDocumentTitle();
  updateThemeButton();
  buildLevelPane();
  buildEditorPane();
  buildItemPane();
  renderCheck();
  renderPalette();
  updateStatus();
  updateAccurateReadout();
  updateSidebarButtons();
  requestRender();
}
document.addEventListener('langchange', onLangChange);

document.querySelectorAll('#palette-tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#palette-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderPalette();
  };
});
$('#palette').addEventListener('wheel', (e) => {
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

stage.addEventListener('dragover', (e) => {
  e.preventDefault();
  stage.classList.add('dragover');
});
stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('dragover');
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) confirmDiscard(t('action.open')).then((ok) => { if (ok) loadFromFile(file); });
});

window.addEventListener('keydown', (e) => {
  if (state.modalOpen) {
    if ((e.key || '').toLowerCase() === 'f8' && state.bgmAudio) { e.preventDefault(); toggleBgmPreviewPause(); }
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  const inField = tag === 'input' || tag === 'textarea' || tag === 'select';
  const ctrl = e.ctrlKey || e.metaKey;
  const key = (e.key || '').toLowerCase();

  if (ctrl && key === 'z') {
    // 文本框里保留原生撤销；数字框/下拉/按钮等仍交给编辑器撤销
    if (tag === 'textarea' || (tag === 'input' && (e.target.type === 'text' || e.target.type === 'search'))) return;
    e.preventDefault();
    if (state.waterSession) finishWaterSession();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (ctrl && key === 'y') {
    if (inField) return;
    e.preventDefault();
    redo();
    return;
  }
  if (ctrl && key === 's') {
    e.preventDefault();
    if (state.waterSession) finishWaterSession();
    if (e.shiftKey) saveLevel(state.compressSave ? 'gzip' : 'smwl-plain', { saveAs: true });
    else saveCurrent();
    return;
  }
  if (key === 'f8' && state.bgmAudio) {
    e.preventDefault();
    toggleBgmPreviewPause();
    return;
  }
  if (inField) return;
  if (key === 'f10') {
    e.preventDefault();
    openWaterDialog();
    return;
  }
  if (e.key === 'Delete') {
    e.preventDefault();
    if (!e.repeat) requestToggleDeleteMode();
    return;
  }
  if (e.key === 'Backspace' && state.selected) {
    e.preventDefault();
    deleteItem(state.selected);
    return;
  }
  if (!ctrl && key === 'z') {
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
  if (e.key === 'PageUp' || e.key === 'PageDown') {
    e.preventDefault();
    if (!e.repeat) jumpCheckpoint(e.key === 'PageUp' ? -1 : 1);
    return;
  }
  if (!ctrl && !e.altKey && key === 'q') {
    toggleAutosolid();
    return;
  }
  if (e.code === 'Space') { state.spaceDown = true; canvas.classList.add('pan'); }
  if (e.key === 'Escape') {
    if (state.regionDrag) { cancelRegionDrag(); return; }
    if (state.pipeWizard) { cancelPipeWizard(); return; }
    closeDrawers(); state.selected = null; buildItemPane(); requestRender();
  }
  if (key === 'g') { state.showGrid = !state.showGrid; $('#chk-grid').checked = state.showGrid; requestRender(); }
  if (key === 'f6') { e.preventDefault(); toggleDrawBackground(); }
  if (key === 'f7') { e.preventDefault(); openResizeDialog(); }
});
window.addEventListener('keyup', (e) => {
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
  if (e.key && e.key.toLowerCase() === 'z' && state.accurate) {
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
  if (state.accurate) endAccurateMove();
  cancelRegionDrag();
  if (state.scrollKeys) state.scrollKeys.clear();
  if (state.waterSession) finishWaterSession();
  state.waterKeys.clear();
  state.middleClick = null;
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
  requestRender();
  updateSidebarButtons();
  clearTimeout(paletteResizeTimer);
  paletteResizeTimer = setTimeout(() => {
    const tab = document.querySelector('#palette-tabs button.active');
    if (tab && tab.dataset.cat === 'block') renderPalette();
  }, 150);
});

initLang();
initTheme();
initRenderPrefs();
loadShowCodePref();
applyStatic(document);
initSidebarPrefs();
updateDocumentTitle();
updateThemeButton();
buildLevelPane();
buildEditorPane();
buildItemPane();
renderCheck();
renderPalette();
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
  serialize: () => state.level && state.level.serialize(),
  exportBytes: async (compress = true) => Array.from(await encodeLevelFile(state.level.serialize(), { compress })),
  exportBase64: async (compress = true) => {
    const bytes = await encodeLevelFile(state.level.serialize(), { compress });
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  },
  addBlock: (cx, cy, id) => state.level && state.level.setCell(cx, cy, id),
};
