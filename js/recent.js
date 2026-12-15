/** 最近使用物品列表的纯数据逻辑（排序、去重、固定、容量与载入净化）。 */

export const RECENT_LIMIT = 10;

/** 生成条目唯一键；运输桥按桥类型区分。 */
export function recentEntryKey(entry) {
  if (!entry || typeof entry !== 'object') return '';
  if (entry.kind === 'block') return `b:${entry.id}`;
  if (entry.kind === 'pipe') return 'p:pipe';
  if (entry.kind === 'object') {
    const base = `o:${entry.cat}:${entry.code}`;
    return entry.cat === 2 && entry.code === 25 ? `${base}:${entry.bridgeType ?? 0}` : base;
  }
  return '';
}

/** 校验并规范化单个条目；无效条目返回 null。 */
export function normalizeRecentEntry(entry, { isValidObject } = {}) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.kind === 'block') {
    const id = Math.trunc(Number(entry.id));
    return Number.isInteger(id) && id > 0 ? { kind: 'block', id } : null;
  }
  if (entry.kind === 'pipe') return { kind: 'pipe' };
  if (entry.kind === 'object') {
    const cat = Math.trunc(Number(entry.cat));
    const code = Math.trunc(Number(entry.code));
    if (isValidObject && !isValidObject(cat, code)) return null;
    const out = { kind: 'object', cat, code };
    if (cat === 2 && code === 25) {
      out.bridgeType = Math.max(0, Math.min(5, Math.trunc(Number(entry.bridgeType)) || 0));
    }
    return out;
  }
  return null;
}

/** 净化从 localStorage 读出的 recent/pinned 数据，并去除重复项。 */
export function normalizeRecentState(data, { isValidObject, limit = RECENT_LIMIT } = {}) {
  const rawPinned = Array.isArray(data && data.pinned) ? data.pinned : [];
  const rawRecent = Array.isArray(data && data.recent) ? data.recent : [];
  const pinned = [];
  const pinnedKeys = new Set();
  for (const raw of rawPinned) {
    const entry = normalizeRecentEntry(raw, { isValidObject });
    const key = recentEntryKey(entry);
    if (!entry || !key || pinnedKeys.has(key)) continue;
    pinnedKeys.add(key);
    pinned.push(entry);
  }
  const recent = [];
  const recentKeys = new Set();
  for (const raw of rawRecent) {
    const entry = normalizeRecentEntry(raw, { isValidObject });
    const key = recentEntryKey(entry);
    if (!entry || !key || pinnedKeys.has(key) || recentKeys.has(key)) continue;
    recentKeys.add(key);
    recent.push(entry);
    if (recent.length >= limit) break;
  }
  return { pinned, recent };
}

/** 记录一次使用：重复项提到最前，超过 limit 的旧项被挤出；已固定条目不进入近期列表。 */
export function recordRecentUsage({ recent = [], pinned = [], entry, limit = RECENT_LIMIT } = {}) {
  const key = recentEntryKey(entry);
  if (!key) return { recent, pinned, changed: false };
  if (pinned.some((item) => recentEntryKey(item) === key)) return { recent, pinned, changed: false };
  const nextRecent = recent.filter((item) => recentEntryKey(item) !== key);
  nextRecent.unshift(entry);
  if (nextRecent.length > limit) nextRecent.length = limit;
  return { recent: nextRecent, pinned, changed: true };
}

/** 长按固定/取消固定：固定条目脱离近期容量，取消固定后回到近期列表最前。 */
export function toggleRecentPin({ recent = [], pinned = [], entry, limit = RECENT_LIMIT } = {}) {
  const key = recentEntryKey(entry);
  if (!key) return { recent, pinned, pinnedNow: false, changed: false };
  const pinnedIndex = pinned.findIndex((item) => recentEntryKey(item) === key);
  if (pinnedIndex >= 0) {
    const nextPinned = pinned.filter((_, index) => index !== pinnedIndex);
    const nextRecent = recent.filter((item) => recentEntryKey(item) !== key);
    nextRecent.unshift(entry);
    if (nextRecent.length > limit) nextRecent.length = limit;
    return { recent: nextRecent, pinned: nextPinned, pinnedNow: false, changed: true };
  }
  const nextRecent = recent.filter((item) => recentEntryKey(item) !== key);
  const nextPinned = [entry, ...pinned.filter((item) => recentEntryKey(item) !== key)];
  return { recent: nextRecent, pinned: nextPinned, pinnedNow: true, changed: true };
}

/** 判断某个最近条目是否就是当前工具（用于高亮）。 */
export function recentEntryMatchesTool(entry, tool, bridgeType = 0) {
  if (!entry || !tool) return false;
  if (entry.kind === 'block') return tool.kind === 'block' && Number(tool.id) === Number(entry.id);
  if (entry.kind === 'pipe') return tool.kind === 'pipe';
  if (entry.kind === 'object') {
    if (tool.kind !== 'object' || Number(tool.cat) !== Number(entry.cat) || Number(tool.code) !== Number(entry.code)) return false;
    if (Number(entry.cat) === 2 && Number(entry.code) === 25) {
      return Number(entry.bridgeType ?? 0) === Number(bridgeType ?? 0);
    }
    return true;
  }
  return false;
}