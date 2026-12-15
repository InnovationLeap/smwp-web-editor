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
