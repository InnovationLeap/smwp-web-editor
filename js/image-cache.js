/*
 * image-cache.js —— 图片资源 Service Worker 缓存
 *
 * 加载过的本站图片补进 Service Worker 缓存与缓存初始化。
 * 从 app.js 拆出的独立模块，无应用级依赖；纯数据/格式工具直接从对应模块 import，本模块不反向 import app.js。
 */


/* ------------------------------------------------------------------ */
/* 图片资源缓存：Service Worker 缓存已加载的图片，后续访问直接命中缓存       */
/* ------------------------------------------------------------------ */

const IMAGE_ASSET_PATH_RE = /\/(?:assets|img)\//;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg)$/i;

/** 当前页面已经加载过的本站图片 URL（用于把 Service Worker 接管前的图片补进缓存）。 */
function loadedImageAssetUrls() {
  const urls = new Set();
  if (typeof performance === 'undefined' || !performance.getEntriesByType) return [];
  for (const entry of performance.getEntriesByType('resource')) {
    try {
      const url = new URL(entry.name, location.href);
      if (url.origin !== location.origin) continue;
      if (!IMAGE_ASSET_PATH_RE.test(url.pathname) || !IMAGE_EXT_RE.test(url.pathname)) continue;
      urls.add(url.href);
    } catch { /* ignore */ }
  }
  return [...urls];
}

function initImageCache() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  const askWarm = (registration) => {
    if (!registration || !registration.active) return;
    const urls = loadedImageAssetUrls();
    if (urls.length) registration.active.postMessage({ type: 'smwp-cache-images', urls });
  };
  navigator.serviceWorker.register('./sw.js').then((registration) => {
    navigator.serviceWorker.ready.then((readyRegistration) => {
      const reg = readyRegistration || registration;
      // 首次打开时，页面在 SW 接管前已经发出的图片请求不会被 fetch 事件看到，这里补进缓存。
      askWarm(reg);
      if (document.readyState === 'complete') {
        setTimeout(() => askWarm(reg), 800);
      } else {
        window.addEventListener('load', () => {
          askWarm(reg);
          setTimeout(() => askWarm(reg), 800);
        }, { once: true });
      }
    }).catch(() => {});
  }).catch(() => {});
}

export {
  IMAGE_ASSET_PATH_RE, IMAGE_EXT_RE, initImageCache, loadedImageAssetUrls,
};
