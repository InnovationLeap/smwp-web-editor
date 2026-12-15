/**
 * eraser.js —— 橡皮擦分类的纯逻辑（不依赖 DOM，可在 Node 中测试）。
 */

/** 橡皮类型：方块 / 各物件分类 / 通道 / 删除模式（不分类）。 */
export const ERASER_MODES = ['block', 'enemy', 'scenery', 'mark', 'bonus', 'pipe', 'all'];

const CAT_BY_MODE = { enemy: 0, scenery: 1, mark: 2, bonus: 3 };

export function normalizeEraserMode(mode) {
  return ERASER_MODES.includes(mode) ? mode : 'block';
}

/** 根据进入橡皮前的工具类别，决定橡皮默认擦除分类。 */
export function eraserModeForTool(tool) {
  if (!tool || typeof tool !== 'object') return 'block';
  if (tool.kind === 'block') return 'block';
  if (tool.kind === 'pipe') return 'pipe';
  if (tool.kind === 'object') {
    if (tool.cat === 0) return 'enemy';
    if (tool.cat === 1) return 'scenery';
    if (tool.cat === 2) return 'mark';
    if (tool.cat === 3) return 'bonus';
    if (tool.cat === 4) return 'pipe';
  }
  return 'block';
}

/** 某物件是否属于该橡皮分类；block 由方块层单独处理，all 匹配所有物件。 */
export function eraserMatchesItem(mode, item) {
  if (!item) return false;
  const m = normalizeEraserMode(mode);
  if (m === 'all') return true;
  if (m === 'block') return false;
  if (m === 'pipe') return item.cat === 4;
  const cat = CAT_BY_MODE[m];
  return cat != null && item.cat === cat;
}