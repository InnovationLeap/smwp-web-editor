/*
 * history.js —— 保存时自动保留的临时副本（IndexedDB）
 *
 * 用于对齐 GM8 的 temp 自动副本能力：每次成功保存后把输出字节存入 IndexedDB，
 * 只保留最近 N 份（可在编辑器设置里调整，0 = 不保留）。与撤销栈、当前打开的文件互不干扰。
 */

const DB_NAME = 'smwp-editor';
const DB_VERSION = 1;
const STORE = 'saveHistory';

/** 临时副本默认保留份数与可配置上限。 */
export const DEFAULT_HISTORY_LIMIT = 100;
export const MAX_HISTORY_LIMIT = 100;

function hasIDB() {
  return typeof indexedDB !== 'undefined';
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!hasIDB()) { reject(new Error('IndexedDB unavailable')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (err) { reject(err); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('time', 'time');
      }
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

function requestResult(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

async function allEntries(db) {
  const tx = db.transaction(STORE, 'readonly');
  const rows = await requestResult(tx.objectStore(STORE).getAll());
  return rows.sort((a, b) => b.time - a.time || b.id - a.id);
}

/** 新增一份保存副本并裁剪到 limit；返回 { stored, count, pruned } */
export async function addHistoryEntry({ name, format, bytes, limit = DEFAULT_HISTORY_LIMIT }) {
  if (!hasIDB()) return { stored: false, count: 0, pruned: 0, reason: 'no-indexeddb' };
  const max = Math.max(0, Math.trunc(Number(limit) || 0));
  if (max === 0) return { stored: false, count: 0, pruned: 0, reason: 'disabled' };
  const db = await openDb();
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.add({
      name: String(name || 'untitled'),
      format: String(format || 'smwl'),
      time: Date.now(),
      size: bytes.length,
      bytes: buf,
    });
    const done = txDone(tx);
    await done;
    const entries = await allEntries(db);
    let pruned = 0;
    if (entries.length > max) {
      const remove = entries.slice(max);
      const tx2 = db.transaction(STORE, 'readwrite');
      const store2 = tx2.objectStore(STORE);
      for (const entry of remove) store2.delete(entry.id);
      await txDone(tx2);
      pruned = remove.length;
    }
    return { stored: true, count: Math.min(entries.length, max), pruned };
  } finally {
    db.close();
  }
}

/** 列出最近的保存副本（按时间倒序，不含 bytes 可传 withBytes 控制） */
export async function listHistory(limit = 20, { withBytes = false } = {}) {
  if (!hasIDB()) return [];
  const db = await openDb();
  try {
    const entries = await allEntries(db);
    const out = entries.slice(0, Math.max(0, limit));
    return out.map((e) => (withBytes ? { ...e } : { id: e.id, name: e.name, format: e.format, time: e.time, size: e.size }));
  } finally {
    db.close();
  }
}

/** 把历史副本裁剪到 limit；返回删除数量 */
export async function pruneHistory(limit = DEFAULT_HISTORY_LIMIT) {
  if (!hasIDB()) return 0;
  const max = Math.max(0, Math.trunc(Number(limit) || 0));
  const db = await openDb();
  try {
    const entries = await allEntries(db);
    const remove = entries.slice(max);
    if (!remove.length) return 0;
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const entry of remove) store.delete(entry.id);
    await txDone(tx);
    return remove.length;
  } finally {
    db.close();
  }
}

export async function clearHistory() {
  if (!hasIDB()) return 0;
  const db = await openDb();
  try {
    const count = (await allEntries(db)).length;
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await txDone(tx);
    return count;
  } finally {
    db.close();
  }
}

export async function getHistoryEntry(id) {
  if (!hasIDB()) return null;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readonly');
    return await requestResult(tx.objectStore(STORE).get(id));
  } finally {
    db.close();
  }
}
