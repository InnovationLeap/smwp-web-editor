/*
 * status.js —— 底部状态栏的纯逻辑（不依赖 DOM，可在 Node 中测试）
 */

/**
 * 当前模式：摆放 / 平移 / 选区 / 删除 / 矩形填充 / 油漆桶。
 * 界面中平移、选区、删除互斥；这里保留优先级以便调用方只传状态。
 * 选区时返回 selectionMode（大写，如 ANY），供状态栏显示「选区模式 · ANY」。
 */
export function statusModeState({ panMode = false, selectionActive = false, selectionMode = 'any', deleteMode = false, fillMode = null } = {}) {
  if (panMode) return { key: 'pan', selectionMode: null };
  if (selectionActive) return { key: 'select', selectionMode: String(selectionMode || 'any').toUpperCase() };
  if (deleteMode) return { key: 'delete', selectionMode: null };
  if (fillMode === 'rect') return { key: 'fillRect', selectionMode: null };
  if (fillMode === 'bucket') return { key: 'fillBucket', selectionMode: null };
  return { key: 'place', selectionMode: null };
}
