/*
 * music.js —— BGM 选择器的本地自定义音乐包（IndexedDB）与文件排序辅助
 *
 * 浏览器不能直接读取 SMWP 的 Data/Custom 目录，因此由用户选择本地音乐包目录/音频文件；
 * 音频字节存入 IndexedDB，按 ListConfig.ini 的顺序（无清单则按文件名）作为自定义曲目 627+ 序号。
 */

const DB_NAME = 'smwp-music';
const DB_VERSION = 1;
const STORE = 'pack';
const KEY = 'custom';

const AUDIO_EXT = /\.(mp3|ogg|wav|mod|it|xm|s3m|flac|m4a|aac)$/i;

export function isAudioFileName(name) {
  return AUDIO_EXT.test(String(name || ''));
}

/** ListConfig.ini：每行一个文件名，去空行与 BOM */
export function parseListConfig(text) {
  return String(text || '').replace(/^\ufeff/, '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** 按 ListConfig 列表顺序排序音频文件；未列出的音频按文件名补在末尾 */
export function orderCustomMusicFiles(files) {
  const list = [...files];
  const config = list.find((f) => String(f.name).toLowerCase() === 'listconfig.ini');
  const audio = list.filter((f) => isAudioFileName(f.name));
  if (!config) return audio.sort((a, b) => a.name.localeCompare(b.name));
  const names = parseListConfig(config.text);
  const used = new Set();
  const ordered = [];
  for (const name of names) {
    let idx = audio.findIndex((f) => f.name === name && !used.has(f));
    if (idx < 0) idx = audio.findIndex((f) => f.name.toLowerCase() === name.toLowerCase() && !used.has(f));
    if (idx >= 0) { used.add(audio[idx]); ordered.push(audio[idx]); }
  }
  for (const f of audio) if (!used.has(f)) ordered.push(f);
  return ordered;
}

function hasIDB() { return typeof indexedDB !== 'undefined'; }

function openDb() {
  return new Promise((resolve, reject) => {
    if (!hasIDB()) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/** 保存自定义音乐包：tracks = [{name,type,data:ArrayBuffer}] */
export async function saveCustomMusicPack(pack, tracks) {
  if (!hasIDB()) throw new Error('IndexedDB unavailable');
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ key: KEY, pack: String(pack || 'Custom'), tracks: tracks || [], updatedAt: Date.now() });
    await txDone(tx);
  } finally { db.close(); }
}

export async function loadCustomMusicPack() {
  if (!hasIDB()) return null;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(KEY);
    const result = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
    });
    return result;
  } finally { db.close(); }
}

export async function clearCustomMusicPack() {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    await txDone(tx);
  } finally { db.close(); }
}
