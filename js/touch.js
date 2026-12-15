/** 触摸单指操作在确认不是双指缩放前先延迟；移动超过该距离才视为拖动。 */
export const TOUCH_INTENT_SLOP = 10;

/**
 * 判断延迟的触摸操作是否应开始执行。
 * pointerCount 为当前按在画布上的手指数量（包含正在抬起的那一指）。
 * 两指及以上绝不提交，避免捏合缩放时落子。
 */
export function shouldCommitTouchIntent(intent, {
  pointerCount,
  ended = false,
  x = 0,
  y = 0,
  slop = TOUCH_INTENT_SLOP,
} = {}) {
  if (!intent) return false;
  if (pointerCount !== 1) return false;
  if (ended) return true;
  return Math.hypot(x - intent.x, y - intent.y) >= slop;
}

/**
 * 精细摆放是否作用于当前工具。
 * 方块笔刷（含自动配对）、橡皮擦和单点物件都改为松手确认；
 * 通道、区域（鱼/镜头/流体区域）、选区和平移仍使用各自的手势。
 */
export function isFineTouchPlacement({
  mode,
  tool,
  panMode = false,
  selectionActive = false,
  fluidType = 0,
} = {}) {
  if (mode !== 'fine' || panMode || selectionActive || !tool) return false;
  if (tool.kind === 'block' || tool.kind === 'eraser') return true;
  if (tool.kind !== 'object') return false;
  if (tool.cat === 0 && (tool.code === 40 || tool.code === 41)) return false;
  if (tool.cat === 2 && tool.code === 34) return false;
  if (tool.cat === 2 && tool.code === 32 && Number(fluidType) === 2) return false;
  return true;
}

/**
 * 计算触摸放大镜应显示的世界上方窗口边长。
 * 窗口默认最多覆盖 3x3 格，同时尽量保持至少 minMagnification 倍于当前视图的放大倍率。
 */
export function touchLoupeWorldSize({
  scale,
  loupeSize = 128,
  cell = 32,
  maxCells = 3,
  minMagnification = 1.5,
} = {}) {
  const s = Math.max(0.001, Number(scale) || 1);
  const cellsAcross = Math.max(1, Math.min(maxCells, loupeSize / (cell * s * minMagnification)));
  return cellsAcross * cell;
}
