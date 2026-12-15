/*
 * settings-panels.js —— 关卡设置面板 / 编辑器设置 / 快捷键 / 保存历史 / 关卡尺寸向导
 *
 * 关卡基本信息与设置、编辑器设置、快捷键重绑、保存历史列表与 F7 尺寸调整向导。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureSettingsPanels(ctx) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { MAX_HISTORY_LIMIT, clearHistory, getHistoryEntry, listHistory } from './history.js';
import { getLang, setLang, t, tMobile } from './i18n.js';
import {
  KEY_ACTIONS, bindingLabel, eventToBinding, findBindingConflict,
  listBindingConflicts, makeDefaultBindings, normalizeBindings, reservedReason,
} from './keyconfig.js';
import { CURRENT_VERSION, HEADER_FIELDS, Level, resizeLevel } from './level.js';
import { EXTRA_LIGHT_BITS, countLitBits, normalizeLightString, toggleLightBitInString } from './lighting.js';

let $, KEYBINDINGS_KEY, afterMutation, buildItemPane, cancelPendingClick, catLabel, clearScenePreview, currentTheme, downloadBytes, exportPanorama, fieldLabel, fitView, hideInfoPreview, isMobileTouchUi, openBackgroundPicker, openBgmPicker, openModal, openWaterDialog, pushCommand, refreshCheck, renderPalette, renderPlaceWizardPanel, renderRecentBar, requestRender, resetSelectionState, saveLevel, setAutosolid, setColorAssist, setCompressSave, setDrawBackground, setHistoryLimit, setObjOffset, setPanoramaOption, setPixelCanvas, setShowCode, setShowGrid, setShowSolid, setShowWater, setTheme, state, toast, updateDeleteModeUI, updateFillUI, updateImitatorUI, updateStatus, updateUndoButtons;

export function configureSettingsPanels(deps) {
  ({
    $, KEYBINDINGS_KEY, afterMutation, buildItemPane, cancelPendingClick,
    catLabel, clearScenePreview, currentTheme, downloadBytes, exportPanorama,
    fieldLabel, fitView, hideInfoPreview, isMobileTouchUi, openBackgroundPicker,
    openBgmPicker, openModal, openWaterDialog, pushCommand, refreshCheck,
    renderPalette, renderPlaceWizardPanel, renderRecentBar, requestRender, resetSelectionState,
    saveLevel, setAutosolid, setColorAssist, setCompressSave, setDrawBackground,
    setHistoryLimit, setObjOffset, setPanoramaOption, setPixelCanvas, setShowCode,
    setShowGrid, setShowSolid, setShowWater, setTheme, state,
    toast, updateDeleteModeUI, updateFillUI, updateImitatorUI, updateStatus,
    updateUndoButtons,
  } = deps);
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

export {
  FLAGS, WEATHER, WEATHER_RANGES, FLUID, rangeControl, getLightString,
  toggleLightBit, applyLevelFromEditedText, openLevelCodeDialog, levelFoldSection, buildLevelPane, buildEditorPane,
  loadKeyBindings, saveKeyBindings, actionLabel, setKeyStatus, matchesKey, handleKeyCapture,
  resetKeyBindings, buildKeySection, updateLevelInfo, escapeHtml, settingLabel, setSettingChecked,
  setSettingValue, syncLevelPane, historyRenderSeq, renderHistoryList, rebuildAfterGeometry, openResizeDialog,
};
