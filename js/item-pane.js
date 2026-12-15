/*
 * item-pane.js —— 物件属性面板与物件选择/删除
 *
 * 物件（含通道）属性参数编辑、物品库/属性面板切换、选中/定位/删除物件以及同格删改辅助。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureItemPane(ctx) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t, tMobile } from './i18n.js';
import {
  codeLabel, extraFields, itemName, readExtra,
  toEditor, writeExtra,
} from './items.js';
import {
  COORD_MAX, COORD_MIN, isValidCoordValue, pipeEditorPos,
  pipeStoredY, sortedPassages,
} from './level.js';

let $, WEATHER_RANGES, afterMutation, catLabel, clearScenePreview, escapeHtml, isValidImitatorBlock, itemDisplayName, openAutoscrollDialog, openJumpHeightDialog, openSceneControlDialog, paramLabel, pushCommand, rangeControl, rememberInfoBrickText, requestRender, restoreItemState, snapshotItemState, stage, state, syncLevelPane, toast, toggleScenePreview, updateStatus, updateZoomLabel;

export function configureItemPane(deps) {
  ({
    $, WEATHER_RANGES, afterMutation, catLabel, clearScenePreview,
    escapeHtml, isValidImitatorBlock, itemDisplayName, openAutoscrollDialog, openJumpHeightDialog,
    openSceneControlDialog, paramLabel, pushCommand, rangeControl, rememberInfoBrickText,
    requestRender, restoreItemState, snapshotItemState, stage, state,
    syncLevelPane, toast, toggleScenePreview, updateStatus, updateZoomLabel,
  } = deps);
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

export {
  pipeEditorState, applyPipeEditorState, paramValueError, itemPositionError, buildItemPane, buildTrackSection,
  buildParamToolsSection, focusItem, deleteItem, removeItemsAndSetCell, selectItem,
};
