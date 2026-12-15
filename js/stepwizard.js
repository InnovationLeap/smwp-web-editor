/** 分步放置（探照灯 20 / 金飞龟 39 / 跳乌龟 35）的纯计算辅助。 */

/** 分步参数面板可选的调节步进。 */
export const WIZARD_STEP_OPTIONS = Object.freeze([1, 4, 8, 16, 32]);

/** 把步进值归一化为可选项；未知值回退到 fallback。 */
export function normalizeWizardStep(value, fallback = 1) {
  const n = Number(value);
  return WIZARD_STEP_OPTIONS.includes(n) ? n : fallback;
}

/** 返回不小于 min 的最小 step 倍数（用于数字框把步进基点对齐到 0）。 */
export function firstStepMultiple(min, step) {
  const s = normalizeWizardStep(step);
  const base = Number(min) || 0;
  return Math.ceil(base / s) * s;
}

/** 把值吸附到 [min,max] 内最接近的 step 倍数。 */
export function quantizeStepValue(value, min, max, step) {
  const s = normalizeWizardStep(step);
  const lo = Number(min) || 0;
  const hi = Number.isFinite(Number(max)) ? Number(max) : lo;
  const first = firstStepMultiple(lo, s);
  const last = Math.floor(hi / s) * s;
  if (first > last) return clampStepValue(lo, lo, hi);
  const v = Number(value);
  const raw = Number.isFinite(v) ? v : first;
  return clampStepValue(Math.round(raw / s) * s, first, last);
}

/** 键盘方向步进：移动到指定方向的下一个 step 倍数；该方向没有有效倍数时保持当前值。 */
export function stepRangeValue(value, min, max, step, direction) {
  const s = normalizeWizardStep(step);
  const lo = Number(min) || 0;
  const hi = Number.isFinite(Number(max)) ? Number(max) : lo;
  const first = firstStepMultiple(lo, s);
  const last = Math.floor(hi / s) * s;
  const current = clampStepValue(value, lo, hi);
  if (first > last) return current;
  if (direction > 0) {
    let next = Math.ceil(current / s) * s;
    if (next <= current + 1e-9) next += s;
    return next <= last ? next : current;
  }
  let prev = Math.floor(current / s) * s;
  if (prev >= current - 1e-9) prev -= s;
  return prev >= first ? prev : current;
}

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

/**
 * 花瓣探照灯半径变化（GM82 o_roto / o_edenemyblock 预览）：
 * 从初始半径 initial 出发，每帧移动 |radiusSpeed| 像素，在 0..maxRadius 间往返；
 * radiusSpeed 为负时初始方向向内，为 0 或 maxRadius<=0 时保持初始半径。
 */
export function petalRadiusAt(initial, maxRadius, radiusSpeed, frames) {
  const r0 = Math.max(0, Math.min(999, Math.trunc(Number(initial) || 0)));
  const maxR = Math.max(0, Math.min(999, Math.trunc(Number(maxRadius) || 0)));
  if (maxR <= 0) return r0;
  const speed = Math.abs(Number(radiusSpeed) || 0);
  if (speed <= 0) return Math.min(r0, maxR);
  const f = Math.max(0, Number(frames) || 0);
  if (f === 0) return r0;
  const dir = (Number(radiusSpeed) || 0) < 0 ? -1 : 1;
  const period = 2 * maxR;
  const x = r0 + dir * speed * f;
  const m = ((x % period) + period) % period;
  return m <= maxR ? m : period - m;
}
