/*
 * media-pickers.js —— 背景选择页 / BGM 选择、试听与自定义音乐包
 *
 * PAL-04/PAL-05：背景缩略图与选择弹窗、BGM 选择/试听/暂停、自定义音乐包导入与清理。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureMediaPickers(ctx) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { getLang, t, tMobile } from './i18n.js';
import {
  clearCustomMusicPack, isAudioFileName, loadCustomMusicPack, orderCustomMusicFiles,
  saveCustomMusicPack,
} from './music.js';

let MANIFEST, commitHeaderValue, getBackgroundImage, openModal, state, toast, waitForImage;

export function configureMediaPickers(deps) {
  ({
    MANIFEST, commitHeaderValue, getBackgroundImage, openModal, state,
    toast, waitForImage,
  } = deps);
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
        label.textContent = bgDisplayName(id) + (state.showCode ? ' (#' + id + ')' : '');
        card.appendChild(label);
        card.title = bgDisplayName(id) + (state.showCode ? ' #' + id : '');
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
    el.textContent = tMobile(state.bgmAudio.paused ? 'bgm.statusPaused' : 'bgm.statusPlaying', { name: state.bgmPreviewName });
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
  pauseBtn.textContent = tMobile('bgm.stopToggle');
  pauseBtn.title = tMobile('bgm.stopToggleHint');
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
      toast(t(state.showCode ? 'bgm.loaded' : 'bgm.loadedNoCode', { n: tracks.length, pack }));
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
      state.bgmIdleText = tMobile('bgm.customHint');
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
        const label = e.title + (state.showCode ? '  #' + e.id : '');
        listEl.appendChild(makeTrackButton(label, e.id, null, e.title, false));
      }
    }
    refreshBgmStatusText();
  };

  const actions = [
    {
      label: t(state.showCode ? 'bgm.noMusic' : 'bgm.noMusicNoCode'),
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

export {
  bgDisplayName, drawBackgroundThumb, openBackgroundPicker, guessAudioMime, refreshCustomMusic, refreshBgmStatusText,
  stopBgmPreview, playCustomBgm, toggleBgmPreviewPause, openBgmPicker,
};
