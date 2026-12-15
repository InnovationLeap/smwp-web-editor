/*
 * palette.js —— 调色板、最近使用与变体栏
 *
 * 方块/物件调色板渲染、图标层、最近使用栏、变体栏与工具选择。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configurePalette(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { t, tMobile } from './i18n.js';
import { buildItemPane } from './item-pane.js';
import {
  iconFor, isValidPlaceableObject, paletteBlockSlots, paletteIconScale,
  paletteSlots,
} from './items.js';
import { lightBitForItem } from './lighting.js';
import {
  RECENT_LIMIT, normalizeRecentState, recentEntryKey, recentEntryMatchesTool,
  recordRecentUsage, toggleRecentPin,
} from './recent.js';
import { getLightString, toggleLightBit } from './settings-panels.js';

let $, CELL, MANIFEST, RECENT_CELL, RECENT_ITEMS_KEY, SHEET_URL, SPRITE_BASE, blockDisplayName, changeToolVariant, closeDrawersOnMobile, currentBridgeStyle, currentBridgeType, currentVariantValues, getImage, getVariantValue, itemDisplayName, markToolSelected, openFluidPlaceDialog, requestRender, setShowSolid, state, toast, updateEraserButtons, updateStatus, variantBarLabel, variantOptionLabel, variantSpecsFor;

export function configurePalette(deps) {
  ({
    $, CELL, MANIFEST, RECENT_CELL, RECENT_ITEMS_KEY,
    SHEET_URL, SPRITE_BASE, blockDisplayName, changeToolVariant, closeDrawersOnMobile,
    currentBridgeStyle, currentBridgeType, currentVariantValues, getImage, getVariantValue,
    itemDisplayName, markToolSelected, openFluidPlaceDialog, requestRender, setShowSolid,
    state, toast, updateEraserButtons, updateStatus, variantBarLabel,
    variantOptionLabel, variantSpecsFor,
  } = deps);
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

export {
  applyBlockPaletteIcon, applyBridgePaletteIcon, applyFishAreaPaletteIcon, applyObjectPaletteIcon, applyPipePaletteIcon, applyRecentEntryIcon,
  bindRecentItemPress, keepPaletteOpenForVariants, loadRecentPrefs, paletteIconLayer, recentEntryFromTool, recentEntryName,
  recordRecentTool, renderPalette, renderPaletteKeepScroll, renderRecentBar, renderVariantBar, saveRecentPrefs,
  selectBridgeTool, selectPipeTool, selectRecentTool, swallowNextRecentClick, syncRecentBarHeight, toggleRecentPinEntry,
};
