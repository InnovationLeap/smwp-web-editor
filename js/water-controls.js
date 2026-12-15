/*
 * water-controls.js —— 水位调整弹窗与水位快捷操作
 *
 * 水位输入弹窗、+/- 与 Shift+↑↓ 快捷调整、连续调整合并为一次撤销，以及水位会话收尾。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureWaterControls(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t, tMobile } from './i18n.js';
import { syncLevelPane } from './settings-panels.js';

let afterMutation, commitHeaderValue, fieldLabel, openModal, pushCommand, requestRender, state, toast, updateStatus;

export function configureWaterControls(deps) {
  ({
    afterMutation, commitHeaderValue, fieldLabel, openModal, pushCommand,
    requestRender, state, toast, updateStatus,
  } = deps);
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

export {
  applyWaterDelta, finishWaterSession, openWaterDialog, waterKeyDelta,
};
