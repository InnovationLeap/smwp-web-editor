/*
 * navigation.js —— 滚屏与检查点跳转
 *
 * 方向键滚屏、检查点列表与 PgUp/PgDn 跳转。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureNavigation(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t } from './i18n.js';
import { selectItem } from './item-pane.js';
import { toEditor } from './items.js';

let requestRender, stage, state, toast, updateStatus, updateZoomLabel;

export function configureNavigation(deps) {
  ({
    requestRender, stage, state, toast, updateStatus,
    updateZoomLabel,
  } = deps);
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


export {
  SCROLL_KEY_DIRS, applyScrollStep, checkpointPoints, jumpCheckpoint,
};
