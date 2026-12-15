/*
 * dialogs.js —— 跳跃高度 / 滚屏 / 场景控制弹窗与场景预览
 *
 * 跳跃高度、自动滚屏、场景控制参数弹窗与场景预览开关（含同格联动值辅助）。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureDialogs(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t } from './i18n.js';
import { buildItemPane, paramValueError } from './item-pane.js';
import { extraFields, readExtra, writeExtra } from './items.js';
import { bgDisplayName, drawBackgroundThumb } from './media-pickers.js';
import { itemEditorCell } from './rules.js';
import {
  WEATHER, WEATHER_RANGES, settingLabel, syncLevelPane,
} from './settings-panels.js';

let MANIFEST, afterMutation, buildToolExtra, finishPlaceWizard, openModal, placeObject, pushCommand, requestRender, state, toast;

export function configureDialogs(deps) {
  ({
    MANIFEST, afterMutation, buildToolExtra, finishPlaceWizard, openModal,
    placeObject, pushCommand, requestRender, state, toast,
  } = deps);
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

export {
  autoLinkedValue, clearScenePreview, openAutoscrollDialog, openAutoscrollPlaceDialog, openJumpHeightDialog, openSceneControlDialog,
  toggleScenePreview,
};
