/**
 * fill.js —— 方块矩形填充 / 油漆桶的纯逻辑（不依赖 DOM，可在 Node 中测试）。
 */

/** 单次填充的最大格数，避免在超大地图上误触整图填充导致页面卡死。 */
export const FILL_MAX_CELLS = 100000;

/** 矩形填充/油漆桶只在当前选中方块工具时显示；模仿者不算方块工具。 */
export function shouldShowFillTools(tool) {
  return !!(tool && typeof tool === 'object' && tool.kind === 'block');
}

/**
 * 把拖拽起止格限制在方块房间内并规范化为左上/右下包含式矩形。
 * 起止均会被限制到 [0, cols-1] / [0, rows-1]；没有可用区域时返回 null。
 */
export function normalizeFillRect(x1, y1, x2, y2, cols, rows) {
  const w = Math.max(0, Math.trunc(Number(cols) || 0));
  const h = Math.max(0, Math.trunc(Number(rows) || 0));
  if (!w || !h) return null;
  const clamp = (v, max) => Math.min(max - 1, Math.max(0, Math.trunc(Number(v) || 0)));
  const ax = clamp(x1, w);
  const ay = clamp(y1, h);
  const bx = clamp(x2, w);
  const by = clamp(y2, h);
  const left = Math.min(ax, bx);
  const top = Math.min(ay, by);
  const right = Math.max(ax, bx);
  const bottom = Math.max(ay, by);
  return { x1: left, y1: top, x2: right, y2: bottom, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * 4 邻域洪水填充：从 (startX,startY) 出发，收集与起点格值相同的连通格。
 * 只考虑 [0, cols-1] × [0, rows-1] 的房间范围；达到 maxCells+1 格时返回 truncated=true 并放弃。
 * 返回 { cells: [[x, y], ...], truncated }，cells 不保证顺序。
 */
export function floodFillCells({ cols, rows, startX, startY, getCell, maxCells = FILL_MAX_CELLS } = {}) {
  const w = Math.max(0, Math.trunc(Number(cols) || 0));
  const h = Math.max(0, Math.trunc(Number(rows) || 0));
  const sx = Math.trunc(Number(startX));
  const sy = Math.trunc(Number(startY));
  if (!w || !h || typeof getCell !== 'function'
    || !Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= w || sy >= h) {
    return { cells: [], truncated: false };
  }
  const limit = Math.max(1, Math.trunc(Number(maxCells) || FILL_MAX_CELLS));
  const target = getCell(sx, sy);
  const seen = new Uint8Array(w * h);
  const stack = [[sx, sy]];
  seen[sy * w + sx] = 1;
  const cells = [];
  while (stack.length) {
    const [x, y] = stack.pop();
    cells.push([x, y]);
    if (cells.length > limit) return { cells: [], truncated: true };
    if (x > 0) {
      const i = y * w + (x - 1);
      if (!seen[i] && getCell(x - 1, y) === target) { seen[i] = 1; stack.push([x - 1, y]); }
    }
    if (x + 1 < w) {
      const i = y * w + (x + 1);
      if (!seen[i] && getCell(x + 1, y) === target) { seen[i] = 1; stack.push([x + 1, y]); }
    }
    if (y > 0) {
      const i = (y - 1) * w + x;
      if (!seen[i] && getCell(x, y - 1) === target) { seen[i] = 1; stack.push([x, y - 1]); }
    }
    if (y + 1 < h) {
      const i = (y + 1) * w + x;
      if (!seen[i] && getCell(x, y + 1) === target) { seen[i] = 1; stack.push([x, y + 1]); }
    }
  }
  return { cells, truncated: false };
}
