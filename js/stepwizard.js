/** 分步放置（探照灯 20 / 金飞龟 39 / 跳乌龟 35）的纯计算辅助。 */

/** 由物件中心格与目标格计算轨道半径（像素，向下取整，上限 999）与初始角度（0..359）。 */
export function orbitFromCells(cx, cy, tx, ty) {
  const dx = (tx - cx) * 32;
  const dy = (ty - cy) * 32;
  const radius = Math.max(0, Math.min(999, Math.floor(Math.hypot(dx, dy))));
  let angle = Math.round((Math.atan2(-dy, dx) * 180) / Math.PI);
  angle = ((angle % 360) + 360) % 360;
  return { radius, angle };
}

/** 跳乌龟目标格必须在物件上方；返回 1..999 的高度，否则返回 null。 */
export function jumpHeightFromCells(objCy, targetCy) {
  if (targetCy >= objCy) return null;
  return Math.max(1, Math.min(999, (objCy - targetCy) * 32));
}

/** GM82 探照灯速度滚轮：在 1..360 环绕。 */
export function wrapSpinSpeed(value, delta) {
  let v = Math.trunc(Number(value) || 0) + Math.trunc(Number(delta) || 0);
  if (v <= 0) v += 360;
  if (v > 360) v -= 360;
  return v;
}

/** 把数值夹取为范围内的整数。 */
export function clampStepValue(value, min, max) {
  const v = Math.trunc(Number(value) || 0);
  return Math.max(min, Math.min(max, v));
}
