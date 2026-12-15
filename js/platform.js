/** 判断当前是否移动端平台（UA Client Hints 优先，其次 UA / iPadOS 触屏特征）。 */
export function detectMobilePlatform({ mobile, userAgent = '', maxTouchPoints = 0 } = {}) {
  // UA Client Hints 的 mobile=true 可直接确认；false 不代表没有触屏（平板通常为 false），继续看 UA。
  if (mobile === true) return true;
  const ua = String(userAgent || '');
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Windows Phone|HarmonyOS|OpenHarmony|\bMobile\b/i.test(ua)) return true;
  // iPadOS 13+ 可伪装成 Macintosh；触点数 > 1 时按移动平台处理
  if (/Macintosh/i.test(ua) && Number(maxTouchPoints) > 1) return true;
  return false;
}
