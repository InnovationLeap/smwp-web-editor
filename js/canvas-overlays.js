/*
 * canvas-overlays.js —— 自动配对按钮、悬停/越界提示与画布滚动条
 *
 * EDIT-12 的自动配对组合按钮与连续摆放、悬停/滚轮预览、存储上限警告与滚动条维护。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureCanvasOverlays(ctx) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { AUTOPAIR_GROUPS, autopairCheckFor, autopairChoiceValid, autopairPlan } from './autopair.js';
import { t } from './i18n.js';
import { isValidObjectPlacement, placementEditorPos, readExtra, storageLimitGuideLines } from './items.js';

let $, CELL, MANIFEST, UI_FONT, afterMutation, blockDisplayName, buildToolExtra, canvasColors, ctx, drawBlock85Overlay, drawObjectIcon, drawPlaceholder, drawScrollViewportFrame, getImage, nowMs, pushCommand, requestRender, stage, state, toast;

export function configureCanvasOverlays(deps) {
  ({
    $, CELL, MANIFEST, UI_FONT, afterMutation,
    blockDisplayName, buildToolExtra, canvasColors, ctx, drawBlock85Overlay,
    drawObjectIcon, drawPlaceholder, drawScrollViewportFrame, getImage, nowMs,
    pushCommand, requestRender, stage, state, toast,
  } = deps);
}

export function setCanvasOverlaysCanvasContext(next) {
  ctx = next;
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

export {
  currentAutopairCheck, drawAutopairMini, syncAutopairUI, applyAutopairAt, autopairDragTo, finishAutopairDrag,
  drawAutopairHover, drawHover, triggerStorageLimitWarning, drawStorageLimitWarning, scrollbarEls, ensureScrollbars,
  updateScrollbars,
};
