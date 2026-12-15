/*
 * place-wizard.js —— 分步放置向导与探照灯/火焰预览
 *
 * 探照灯 20 / 跳乌龟 35 / 金飞龟 39 的分步放置、悬浮参数面板、镜头过渡与探照灯预览。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configurePlaceWizard(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { triggerStorageLimitWarning } from './canvas-overlays.js';
import { t, tMobile } from './i18n.js';
import {
  codeLabel, isValidObjectPlacement, readExtra, writeExtra,
} from './items.js';
import { COORD_MAX, COORD_MIN } from './level.js';
import { placementConflict } from './rules.js';
import {
  WIZARD_STEP_OPTIONS, clampStepValue, firstStepMultiple, jumpHeightFromCells,
  normalizeWizardStep, orbitFromCells, petalRadiusAt, quantizeStepValue,
  stepRangeValue, wrapSpinSpeed,
} from './stepwizard.js';

let $, CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT, WIZARD_STEP_KEY, buildToolExtra, canvas, ctx, drawObjectIcon, drawPanoSprite, drawPlaceholder, isMobileTouchUi, itemDisplayName, placeObject, requestRender, stage, state, toast;

export function configurePlaceWizard(deps) {
  ({
    $, CELL, PROP_TEXT_FILL, PROP_TEXT_OUTLINE, UI_FONT,
    WIZARD_STEP_KEY, buildToolExtra, canvas, ctx, drawObjectIcon,
    drawPanoSprite, drawPlaceholder, isMobileTouchUi, itemDisplayName, placeObject,
    requestRender, stage, state, toast,
  } = deps);
}

export function setPlaceWizardCanvasContext(next) {
  ctx = next;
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


export {
  VIEW_PAN_MS, addWizardCheck, adjustPlaceWizardWheel, cancelFlameWizard, cancelPlaceWizard, drawFlamePillars,
  drawFlameWizardPreview, drawPlaceWizardPreview, drawWizardLabel, finishPlaceWizard, flameDirFromPoint, handleFlameLeftClick,
  handleStepToolLeftClick, isStepToolCode, nowMs, panWizardIntoFreeArea, persistPlaceWizardDefaults, placeWizardAnimated,
  renderPlaceWizardPanel, setPlaceWizardStep, startPlaceWizard, startViewPan, stepWizardHint, stepWizardHintKey,
  stepWizardHintParams,
};
