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
 * 方块笔刷（含自动配对）、橡皮擦和物件都改为松手确认；
 * 区域物件在精细模式下使用两次松手（起点、尾部）完成；通道/选区/平移仍使用各自的手势。
 * 选区移动（含复制模式拖动）也走精细模式：显示放大镜并跟手预览，松手才提交；
 * 选区框选仍使用原手势。
 */
export function isFineTouchPlacement({
  mode,
  tool,
  panMode = false,
  selectionActive = false,
  selectionMove = false,
  fillActive = false,
} = {}) {
  if (mode !== 'fine' || panMode || fillActive || !tool) return false;
  if (selectionActive) return !!selectionMove;
  if (tool.kind === 'block' || tool.kind === 'eraser') return true;
  return tool.kind === 'object';
}

/**
 * 计算触摸放大镜应显示的世界上方窗口边长。
 * 窗口默认最多覆盖 5x5 格，同时尽量保持至少 minMagnification 倍于当前视图的放大倍率。
 */
export function touchLoupeWorldSize({
  scale,
  loupeSize = 128,
  cell = 32,
  maxCells = 5,
  minMagnification = 1.5,
} = {}) {
  const s = Math.max(0.001, Number(scale) || 1);
  const cellsAcross = Math.max(1, Math.min(maxCells, loupeSize / (cell * s * minMagnification)));
  return cellsAcross * cell;
}
