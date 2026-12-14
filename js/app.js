/*
 * app.js —— SMWP Web Editor 前端
 *
 * 数据模型见 level.js；图标/参数见 items.js；素材清单见 manifest.js（由 tools/build_manifest.py 生成）。
 */

import {
  Level, HEADER_FIELDS, CURRENT_VERSION,
  decodeLevelFile, encodeLevelFile, validateLevel, formatIssue, decodeCoord,
} from './level.js';
import {
  paletteCodes, iconFor, itemName, codeLabel, toEditor, toStored,
  extraFields, readExtra, writeExtra,
} from './items.js';
import { t, setLang, getLang, initLang, applyStatic } from './i18n.js';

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
  tool: { kind: 'block', id: 1 },
  toolBeforeEraser: null,
  eraserCell: null,
  page: 0,
  selected: null,
  view: { x: 0, y: 0, scale: 1 },
  hover: { cx: -1, cy: -1 },
  showGrid: true,
  showIcons: true,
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

function initRenderPrefs() {
  try {
    const v = localStorage.getItem(PIXEL_CANVAS_KEY);
    if (v != null) state.pixelCanvas = v === '1';
    const b = localStorage.getItem(DRAW_BG_KEY);
    if (b != null) state.showBackground = b !== '0';
    state.panoramaSolid = localStorage.getItem(PANO_SOLID_KEY) === '1';
    state.panoramaAutoscroll = localStorage.getItem(PANO_AUTOSCROLL_KEY) === '1';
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
  afterMutation();
  toast(t('toast.undo', { label: cmd.label || t('tab.level') }));
}

function redo() {
  const cmd = state.redo.pop();
  if (!cmd) { toast(t('toast.redoNothing')); return; }
  cmd.redoFn();
  state.undo.push(cmd);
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
  updateStatus();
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

async function loadBytes(bytes, name) {
  try {
    const { text, encoding, gzipped } = await decodeLevelFile(bytes, name);
    const level = Level.parse(text, name);
    state.level = level;
    state.level.encoding = encoding;
    state.fileName = name;
    state.encoding = encoding;
    state.gzipped = gzipped;
    state.selected = null;
    state.undo = [];
    state.redo = [];
    state.page = 0;
    state.tool = { kind: 'block', id: 1 };
    state.hover = { cx: -1, cy: -1 };
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    toast(t('toast.opened', {
      name,
      fmt: t(gzipped ? 'fmt.gzip' : 'fmt.plain'),
      enc: encoding === 'gb18030' ? t('enc.gb18030') : t('enc.utf8'),
    }));
  } catch (err) {
    console.error(err);
    toast(t('toast.openFailed', { msg: err.message }), true);
  }
}

function blankLevelText(width = 3200, height = 480) {
  const cols = Math.floor(width / 32) + 1;
  const rows = Math.floor(height / 32) + 1;
  const gridRow = '00'.repeat(cols);
  const light = '0'.repeat(70);
  const lines = [
    String(width), String(height), 'New Level', '', '600', '5', '5', '800', '0', '1',
    'BlocksDataStart',
    ...Array.from({ length: rows }, () => gridRow),
    'BlocksEnd',
    'modifiedmov=1', 'rotodisclay=0', 'layerord=2', 'lava=0', 'auto=0',
    'T1=0', 'T2=-64', 'velocity=1', 'delay=0',
    'advswitch=0', 'fastretry=0', 'MFbeet=1', 'celeste=1', 'pipeout=0', 'fastpass=0',
    'huddisplay=0', 'rainy=0', 'fallingstars=0', 'snowy=0', 'thunder=0', 'windy=0',
    'darkness=0', 'brightness=0', `lightobject=${light}`, 'topdeath=0', 'stunblock=0',
    `version=${CURRENT_VERSION}`,
  ];
  return lines.join('\r\n') + '\r\n';
}

function newLevel() {
  try {
    const level = Level.parse(blankLevelText(), 'New Level.smwl');
    state.level = level;
    state.fileName = 'New Level.smwl';
    state.encoding = 'utf-8';
    state.gzipped = true;
    state.selected = null;
    state.undo = [];
    state.redo = [];
    state.page = 0;
    state.tool = { kind: 'block', id: 1 };
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    toast(t('toast.newLevel', { w: 3200, h: 480 }));
  } catch (err) {
    toast(t('toast.openFailed', { msg: err.message }), true);
  }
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

async function saveLevel(compress = true) {
  if (!state.level) { toast(t('toast.noLevel'), true); return; }
  const text = state.level.serialize();
  const bytes = await encodeLevelFile(text, { compress });
  const name = `${baseName()}${compress ? '.smwl' : '.smwlx'}`;
  downloadBytes(name, bytes);
  toast(t('toast.saved', {
    name,
    bytes: bytes.length,
    kind: t(compress ? 'fmt.gzip' : 'fmt.plain'),
  }));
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
        const icon = iconFor(item.cat, code);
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
      const icon = iconFor(cat, code);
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
      state.selected = null;
      buildItemPane();
      renderPalette();
      updateStatus(t('toast.pickObj', { label: itemDisplayName(cat, code) }));
      closeDrawersOnMobile();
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
    input.onchange = () => {
      const old = lv.header[f.key];
      const next = f.type === 'text' ? input.value : Number(input.value);
      if (next === old) return;
      lv.setHeader(f.key, next);
      pushCommand(t('cmd.header', { label: fieldLabel(f.key) }),
        () => { lv.setHeader(f.key, old); input.value = old; afterMutation(); updateLevelInfo(); },
        () => { lv.setHeader(f.key, next); afterMutation(); updateLevelInfo(); });
      afterMutation();
      updateLevelInfo();
    };
    row.appendChild(input);
    head.appendChild(row);
  }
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
    input.value = lv.settings.has(key) ? lv.settings.get(key).value : 0;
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
  el.innerHTML = [
    t('level.fileLine', { name: escapeHtml(state.fileName || 'untitled') }),
    t('level.formatLine', { fmt: t(state.gzipped ? 'fmt.gzip' : 'fmt.plain'), enc }),
    t('level.sizeLine', { w: lv.width, h: lv.height, cw: lv.gridWidth, ch: lv.gridHeight }),
    t('level.objectsLine', { list: objects }),
    t('level.modifiedLine', { state: t(lv.dirty ? 'level.yes' : 'level.no') }),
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
  const old = lv.getSetting(key, 0);
  const next = on ? 1 : 0;
  if (old === next) return;
  lv.setSetting(key, next);
  pushCommand(t('cmd.flag', { key: settingLabel(key) }),
    () => { lv.setSetting(key, old); afterMutation(); syncLevelPane(); },
    () => { lv.setSetting(key, next); afterMutation(); syncLevelPane(); });
  afterMutation();
}

function setSettingValue(key, value) {
  const lv = state.level;
  const oldSetting = lv.settings.get(key);
  const old = oldSetting ? oldSetting.value : undefined;
  lv.setSetting(key, value);
  const newSetting = lv.settings.get(key);
  const newEntry = lv.tail.find((e) => e.kind === 'setting' && e.setting === newSetting);
  const newIndex = lv.tail.indexOf(newEntry);
  pushCommand(t('cmd.setting', { key: settingLabel(key) }),
    () => {
      if (old === undefined) {
        lv.settings.delete(key);
        const i = lv.tail.indexOf(newEntry);
        if (i >= 0) lv.tail.splice(i, 1);
      } else {
        oldSetting.value = old;
        oldSetting.dirty = false;
        lv.settings.set(key, oldSetting);
      }
      afterMutation();
      syncLevelPane();
    },
    () => {
      lv.settings.set(key, newSetting);
      if (newIndex >= 0 && !lv.tail.includes(newEntry)) {
        lv.tail.splice(Math.min(newIndex, lv.tail.length), 0, newEntry);
      }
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

/* ------------------------------------------------------------------ */
/* 物件面板                                                             */
/* ------------------------------------------------------------------ */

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
  const name = itemName(item.cat, item.code);
  const heading = state.showCode
    ? t('item.heading', { cat: catLabel(item.cat), code: codeLabel(item.cat, item.code) })
    : catLabel(item.cat);
  const shownName = name ? itemDisplayName(item.cat, item.code) : (state.showCode ? codeLabel(item.cat, item.code) : t('item.noName'));
  head.innerHTML = `<h3>${heading}</h3>
    <div class="readout">${escapeHtml(shownName)}<br>
    ${t('item.stored')} <b class="mono">${item.x}, ${item.y}</b><br>
    ${t('item.editor')} <b class="mono">${toEditor(item.cat, item.code, item.x, item.y).join(', ')}</b></div>`;
  pane.appendChild(head);

  const coordSec = document.createElement('div');
  coordSec.className = 'section';
  coordSec.innerHTML = `<h3>${t('item.position')}</h3>`;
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

  const fields = extraFields(item.cat, item.code);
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
        const oldExtra = item.extra;
        const nextValues = { ...readExtra(item.cat, item.code, oldExtra) };
        nextValues[f.key] = val;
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
  if (!lv) return;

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
  drawTerrain(lv, vx, vy, viewW, viewH);
  if (state.showGrid) drawGrid(lv, vx, vy, viewW, viewH);
  drawItems(lv, vx, vy, viewW, viewH);
  drawHover(lv);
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
  const rows = table[String(lv.header.background)] || table['1'];
  if (!rows || !rows.length) return;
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
    const x = r.xMode === 0 ? r.k : camX - parallax3 * r.k;

    const tw = size.w * xs;
    const th = size.h * ys;
    if (!(tw > 0) || !(th > 0)) continue;

    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * (r.alpha === -1 ? 1 : Math.max(0, Math.min(1, r.alpha)));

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

function drawItems(lv, vx, vy, viewW, viewH) {
  const margin = 256;
  const scale = state.view.scale;
  // 镜头控制元件（标记 34）：GM 编辑器会画出起点/终点图标和区域红框。
  // 先画所有区域（框 + 终点图标），再画物件图标，避免红框盖住图标。
  for (const item of lv.items) {
    const region = cameraRegion(item);
    if (!region) continue;
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    const rx1 = Math.max(ex + CELL, region.endX);
    const ry1 = Math.max(ey + CELL, region.endY);
    if (rx1 < vx - margin || ry1 < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
    drawCameraRegion(ex, ey, region.endX, region.endY);
  }
  for (const item of lv.items) {
    const [ex, ey] = toEditor(item.cat, item.code, item.x, item.y);
    if (ex < vx - margin || ey < vy - margin || ex > vx + viewW + margin || ey > vy + viewH + margin) continue;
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
    if (item === state.selected) {
      ctx.strokeStyle = canvasColors().accent;
      ctx.lineWidth = 2 / state.view.scale;
      ctx.setLineDash([6 / state.view.scale, 4 / state.view.scale]);
      ctx.strokeRect(Math.floor(ex / CELL) * CELL + 1, Math.floor(ey / CELL) * CELL + 1, CELL - 2, CELL - 2);
      ctx.setLineDash([]);
    }
  }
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
  const icon = iconFor(item.cat, code);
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
    const pseudo = { cat: state.tool.cat, code: state.tool.code, x: 0, y: 0 };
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

function loop() {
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
  if (cx < 0 || cy < 0 || cx >= Math.max(lv.gridWidth, Math.floor(lv.width / 32) + 1)) return;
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
  pushCommand(t('cmd.paint'),
    () => { for (const [k, v] of changes) { const [x, y] = k.split(',').map(Number); lv.setCell(x, y, v); } afterMutation(); },
    () => { for (const [k, v] of redos) { const [x, y] = k.split(',').map(Number); lv.setCell(x, y, v); } afterMutation(); });
  afterMutation();
}

function itemsInCell(cx, cy) {
  const lv = state.level;
  const out = [];
  for (const it of lv.items) {
    const [ex, ey] = toEditor(it.cat, it.code, it.x, it.y);
    if (Math.floor(ex / CELL) === cx && Math.floor(ey / CELL) === cy) out.push(it);
  }
  return out;
}

function placeObject(cat, code, cx, cy) {
  const lv = state.level;
  const editorX = cx * CELL;
  const editorY = cy * CELL;
  const [sx, sy] = toStored(cat, code, editorX, editorY);
  if (itemsInCell(cx, cy).some((it) => it.cat === cat && it.code === code)) return null;
  const item = lv.addItem({ cat, code, x: sx, y: sy, extra: '', raw: '', dirty: true });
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
  if (state.tool && state.tool.kind === 'eraser') {
    state.tool = state.toolBeforeEraser || { kind: 'block', id: 1 };
    state.toolBeforeEraser = null;
    updateStatus();
  } else {
    state.toolBeforeEraser = state.tool;
    state.tool = { kind: 'eraser' };
    updateStatus(t('toast.pickEraser'));
  }
  updateEraserButtons();
  renderPalette();
  requestRender();
}

function pickAt(cx, cy) {
  const list = itemsInCell(cx, cy);
  if (list.length) {
    const it = list[list.length - 1];
    state.tool = { kind: 'object', cat: it.cat, code: it.code };
    renderPalette();
      updateStatus(t('toast.pickedObj', { label: itemDisplayName(it.cat, it.code) }));
    closeDrawersOnMobile();
    return;
  }
  const id = state.level.cell(cx, cy);
  if (id > 0) {
    state.tool = { kind: 'block', id };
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

canvas.addEventListener('pointerdown', (e) => {
  if (!state.level) return;
  if (e.pointerType === 'touch') {
    state.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.touchPointers.size >= 2) {
      state.pinch = pinchSnapshot();
      state.stroke = null;
      state.panning = null;
      return;
    }
  }
  if (state.pinch) return;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }

  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);

  if (e.button === 1 || state.spaceDown || (e.button === 2 && e.altKey)) {
    state.panning = { x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y };
    canvas.classList.add('panning');
    return;
  }
  if (e.button === 0) {
    if (e.altKey) { pickAt(cx, cy); return; }
    if (state.tool.kind === 'eraser') {
      state.eraserCell = `${cx},${cy}`;
      eraseAt(cx, cy);
      return;
    }
    if (state.tool.kind === 'block') {
      beginStroke();
      paintCell(cx, cy, state.tool.id);
    } else if (state.tool.kind === 'object') {
      placeObject(state.tool.cat, state.tool.code, cx, cy);
    }
  } else if (e.button === 2) {
    eraseAt(cx, cy);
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
  if (state.panning) {
    const s = state.view.scale;
    state.view.x = state.panning.vx - (e.clientX - state.panning.x) / s;
    state.view.y = state.panning.vy - (e.clientY - state.panning.y) / s;
    requestRender();
    return;
  }
  const world = screenToWorld(e.clientX, e.clientY);
  const { cx, cy } = cellAt(world.x, world.y);
  if (cx !== state.hover.cx || cy !== state.hover.cy) {
    state.hover = { cx, cy };
    updateStatus();
    requestRender();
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
    placeObject(state.tool.cat, state.tool.code, cx, cy);
  }
});

function endPointer(e) {
  if (e && e.pointerType === 'touch') {
    state.touchPointers.delete(e.pointerId);
    if (state.touchPointers.size < 2) state.pinch = null;
  }
  if (state.pinch) return;
  if (state.panning) {
    state.panning = null;
    canvas.classList.remove('panning');
  }
  state.eraserCell = null;
  endStroke();
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('pointerleave', () => {
  state.hover = { cx: -1, cy: -1 };
  requestRender();
});

canvas.addEventListener('wheel', (e) => {
  if (!state.level) return;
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

$('#btn-open').onclick = () => $('#file-input').click();
$('#file-input').onchange = (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) loadFromFile(file);
  e.target.value = '';
};
$('#btn-new').onclick = newLevel;
$('#btn-save').onclick = () => saveLevel(true);
$('#btn-save-plain').onclick = () => saveLevel(false);
$('#btn-json').onclick = exportJson;
$('#btn-panorama').onclick = () => exportPanorama($('#btn-panorama'));
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
$('#btn-fit').onclick = fitView;
$('#chk-grid').onchange = (e) => { state.showGrid = e.target.checked; requestRender(); };
$('#chk-icons').onchange = (e) => { state.showIcons = e.target.checked; requestRender(); };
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
  document.title = t('app.title');
  updateThemeButton();
  buildLevelPane();
  buildEditorPane();
  buildItemPane();
  renderCheck();
  renderPalette();
  updateStatus();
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
  if (file) loadFromFile(file);
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const inField = tag === 'input' || tag === 'textarea' || tag === 'select';
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (ctrl && key === 'z') {
    // 文本框里保留原生撤销；数字框/下拉/按钮等仍交给编辑器撤销
    if (tag === 'textarea' || (tag === 'input' && (e.target.type === 'text' || e.target.type === 'search'))) return;
    e.preventDefault();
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
    saveLevel(true);
    return;
  }
  if (inField) return;
  if (e.code === 'Space') { state.spaceDown = true; canvas.classList.add('pan'); }
  if (e.key === 'Delete' && state.selected) { e.preventDefault(); deleteItem(state.selected); }
  if (e.key === 'Escape') { closeDrawers(); state.selected = null; buildItemPane(); requestRender(); }
  if (key === 'g') { state.showGrid = !state.showGrid; $('#chk-grid').checked = state.showGrid; requestRender(); }
  if (key === 'f6') { e.preventDefault(); toggleDrawBackground(); }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { state.spaceDown = false; canvas.classList.remove('pan'); }
});
window.addEventListener('blur', () => {
  state.spaceDown = false;
  canvas.classList.remove('pan');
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
document.title = t('app.title');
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
