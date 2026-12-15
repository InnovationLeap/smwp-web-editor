/** 镜头平移的纯计算辅助（三次缓入缓出）。 */

/** 三次缓入缓出；输入会被夹到 0..1。 */
export function easeInOutCubic(t) {
  const x = Math.max(0, Math.min(1, Number(t) || 0));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** 用三次缓动在 from 与 to 之间插值位置。 */
export function interpolateCubic(from, to, t) {
  const k = easeInOutCubic(t);
  return {
    x: from.x + (to.x - from.x) * k,
    y: from.y + (to.y - from.y) * k,
  };
}

/**
 * 缩放范围 0.05..4，并把 100% 设为停靠点：
 * 从 <1 放大到 >=1、或从 >1 缩小到 <=1 时，精确落在 1（100%），方便滚轮/按钮/捏合回到 1:1；
 * 从正好 100% 继续放大或缩小则正常离开。无效值回退到 prev。
 */
export function snapZoomScale(prev, next, min = 0.05, max = 4) {
  const p = Number.isFinite(Number(prev)) ? Number(prev) : 1;
  const raw = Number(next);
  if (!Number.isFinite(raw)) return Math.max(min, Math.min(max, p));
  const clamped = Math.max(min, Math.min(max, raw));
  if ((p < 1 && clamped >= 1) || (p > 1 && clamped <= 1)) return 1;
  return Math.abs(clamped - 1) < 1e-9 ? 1 : clamped;
}
