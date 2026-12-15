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
