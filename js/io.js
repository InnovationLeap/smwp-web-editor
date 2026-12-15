/*
 * io.js —— 关卡读取、新建与保存
 *
 * 打开/新建/读取文件与句柄、保存/另存/导出 JSON、旧文件备份与保存历史记录。
 * 从 app.js 拆出的独立模块：应用级依赖由 app.js 组合根通过 configureIo(deps) 注入，
 * 纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */

import { clearScenePreview } from './dialogs.js';
import { addHistoryEntry } from './history.js';
import { t } from './i18n.js';
import { buildItemPane } from './item-pane.js';
import {
  Level, blankLevelText, decodeLevelFile, encodeLevelFile,
} from './level.js';
import { renderPalette } from './palette.js';
import { resetSelectionState } from './selection.js';
import {
  buildLevelPane, renderHistoryList, syncLevelPane, updateLevelInfo,
} from './settings-panels.js';

let $, cancelPendingClick, confirmModal, fitView, refreshCheck, renderPlaceWizardPanel, state, toast, updateDeleteModeUI, updateFillUI, updateImitatorUI, updateStatus, updateUndoButtons;

export function configureIo(deps) {
  ({
    $, cancelPendingClick, confirmModal, fitView, refreshCheck,
    renderPlaceWizardPanel, state, toast, updateDeleteModeUI, updateFillUI,
    updateImitatorUI, updateStatus, updateUndoButtons,
  } = deps);
}

function isDirtyLevel() {
  return !!(state.level && state.level.dirty);
}

async function confirmDiscard(actionLabel) {
  if (!isDirtyLevel()) return true;
  return confirmModal(t('confirm.discard', { action: actionLabel }), {
    okLabel: t('confirm.discardOk'),
    danger: true,
  });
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

async function loadBytes(bytes, name, { fileHandle = null } = {}) {
  try {
    const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    const { text, encoding, gzipped } = await decodeLevelFile(copy, name);
    const level = Level.parse(text, name);
    cancelPendingClick();
    clearScenePreview();
    state.level = level;
    state.level.encoding = encoding;
    state.fileName = name;
    state.encoding = encoding;
    state.gzipped = gzipped;
    state.fileHandle = fileHandle || null;
    state.savedToFile = null;
    state.originalBytes = copy;
    state.originalName = name;
    const ver = level.settings.has('version') ? Number(level.settings.get('version').value) : null;
    state.originalIsOld = ver == null || !Number.isFinite(ver) || ver <= 1712;
    state.backupDone = false;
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
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    updateDeleteModeUI();
    updateImitatorUI();
    toast(t('toast.opened', {
      name,
      fmt: t(gzipped ? 'fmt.gzip' : 'fmt.plain'),
      enc: encoding === 'gb18030' ? t('enc.gb18030') : t('enc.utf8'),
    }));
    return true;
  } catch (err) {
    console.error(err);
    toast(t('toast.openFailed', { msg: err.message }), true);
    return false;
  }
}

function newLevel() {
  try {
    cancelPendingClick();
    const level = Level.parse(blankLevelText(), 'New Level.smwl');
    clearScenePreview();
    state.level = level;
    state.fileName = 'New Level.smwl';
    state.encoding = 'utf-8';
    state.gzipped = true;
    state.fileHandle = null;
    state.savedToFile = null;
    state.originalBytes = null;
    state.originalName = '';
    state.originalIsOld = false;
    state.backupDone = false;
    state.selected = null;
    state.undo = [];
    state.redo = [];
    state.tool = { kind: 'block', id: 1 };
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
    $('#hint').classList.add('hidden');
    fitView();
    buildLevelPane();
    buildItemPane();
    renderPalette();
    refreshCheck();
    updateUndoButtons();
    updateStatus();
    updateDeleteModeUI();
    updateImitatorUI();
    toast(t('toast.newLevel', { w: 3200, h: 480 }));
  } catch (err) {
    toast(t('toast.openFailed', { msg: err.message }), true);
  }
}

async function requestNewLevel() {
  if (!(await confirmDiscard(t('action.new')))) return;
  newLevel();
}

function loadFromHandle(handle) {
  return handle.getFile().then((file) => file.arrayBuffer()).then((buf) => loadBytes(new Uint8Array(buf), handle.name, { fileHandle: handle }));
}

/** 打开按钮：优先 File System Access API（保留可写句柄），否则回退隐藏 file input */
async function requestOpenLevel() {
  if (!(await confirmDiscard(t('action.open')))) return;
  if (typeof window.showOpenFilePicker === 'function') {
    try {
      const handles = await window.showOpenFilePicker({
        multiple: false,
        types: [{
          description: t('open.fileType'),
          accept: { 'application/octet-stream': ['.smwl', '.mfl', '.smwlx'] },
        }],
      });
      if (handles && handles[0]) await loadFromHandle(handles[0]);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('showOpenFilePicker failed; falling back to file input', err);
    }
  }
  $('#file-input').click();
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

function normalizeSaveMode(mode) {
  if (mode === false) return 'smwlx';
  if (mode === true || mode == null) return 'gzip';
  if (mode === 'gzip' || mode === 'smwl-plain' || mode === 'smwlx') return mode;
  return 'gzip';
}

function saveModeExtension(mode) {
  return mode === 'smwlx' ? '.smwlx' : '.smwl';
}

function shouldBackupOld() {
  return !!(state.level && state.originalIsOld && !state.backupDone && state.originalBytes && state.originalBytes.length);
}

function backupOriginalIfNeeded() {
  if (!shouldBackupOld()) return null;
  const base = state.originalName || state.fileName || 'untitled.smwl';
  const backupName = base + '.bak.smwl';
  downloadBytes(backupName, state.originalBytes);
  state.backupDone = true;
  return backupName;
}

function recordSaveHistory(name, bytes, format) {
  if (state.historyLimit <= 0) return;
  addHistoryEntry({ name, format, bytes, limit: state.historyLimit })
    .then(() => { if (typeof renderHistoryList === 'function') renderHistoryList(); })
    .catch((err) => console.warn('save history unavailable:', err));
}

/** 保存/导出关卡。
 * mode: 'gzip'（压缩 .smwl）| 'smwl-plain'（明文 .smwl，压缩关闭时）| 'smwlx'（明文 .smwlx）
 * 兼容旧调用：true= gzip，false= smwlx。
 * 优先 File System Access API 写回已选文件；不可用时回退浏览器下载。
 */
async function saveLevel(mode = 'gzip', { saveAs = false } = {}) {
  if (!state.level) { toast(t('toast.noLevel'), true); return false; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  mode = normalizeSaveMode(mode);
  if (state.saving) return false;
  state.saving = true;
  try {
    const text = state.level.serialize();
    const bytes = await encodeLevelFile(text, { compress: mode === 'gzip' });
    const ext = saveModeExtension(mode);
    const kind = t(mode === 'gzip' ? 'fmt.gzip' : 'fmt.plain');
    let wrote = false;
    let name = '';
    let backupName = null;
    let handle = state.fileHandle;
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        if (saveAs || !handle) {
          handle = await window.showSaveFilePicker({
            suggestedName: baseName() + ext,
            types: [{
              description: t('save.fileType'),
              accept: { 'application/octet-stream': [ext] },
            }],
          });
        }
        if (handle) {
          if (typeof handle.queryPermission === 'function') {
            let perm = await handle.queryPermission({ mode: 'readwrite' });
            if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
              perm = await handle.requestPermission({ mode: 'readwrite' });
            }
            if (perm !== 'granted') throw new DOMException('write permission denied', 'NotAllowedError');
          }
          backupName = backupOriginalIfNeeded();
          const writable = await handle.createWritable();
          await writable.write(bytes);
          await writable.close();
          state.fileHandle = handle;
          wrote = true;
          name = handle.name || (baseName() + ext);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
        console.warn('File System Access save failed; falling back to download', err);
        if (wrote) throw err;
        handle = null;
      }
    }
    if (!wrote) {
      state.fileHandle = null;
      name = baseName() + ext;
      backupName = backupOriginalIfNeeded();
      downloadBytes(name, bytes);
    }
    state.fileName = name;
    state.gzipped = mode === 'gzip';
    state.encoding = 'utf-8';
    state.level.encoding = 'utf-8';
    state.savedToFile = wrote;
    state.level.dirty = false;
    updateLevelInfo();
    updateStatus();
    recordSaveHistory(name, bytes, mode);
    const backupNote = backupName ? ' · ' + t('toast.backup', { name: backupName }) : '';
    if (wrote) {
      toast(t('toast.savedFile', { name, bytes: bytes.length, kind }) + backupNote);
    } else {
      toast(t('toast.saved', { name, bytes: bytes.length, kind }) + backupNote);
    }
    return true;
  } catch (err) {
    console.error(err);
    toast(t('toast.saveFailed', { msg: err.message }), true);
    return false;
  } finally {
    state.saving = false;
  }
}

function saveCurrent() {
  return saveLevel(state.compressSave ? 'gzip' : 'smwl-plain');
}

function exportJson() {
  if (!state.level) { toast(t('toast.noLevel'), true); return; }
  if (state.scenePreview) { clearScenePreview(); syncLevelPane(); }
  const json = JSON.stringify(state.level.toJSON(), null, 2);
  downloadBytes(`${baseName()}.json`, new TextEncoder().encode(json), 'application/json');
  toast(t('toast.json'));
}


export {
  backupOriginalIfNeeded, baseName, confirmDiscard, downloadBytes, exportJson, isDirtyLevel,
  loadBytes, loadFromFile, loadFromHandle, newLevel, normalizeSaveMode, recordSaveHistory,
  requestNewLevel, requestOpenLevel, saveCurrent, saveLevel, saveModeExtension, shouldBackupOld,
};
