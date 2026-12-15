/*
 * sw.js —— 图片资源 Service Worker 缓存
 *
 * 只缓存图片（assets/、img/ 与浏览器 Image 请求），不缓存 HTML/JS/CSS；
 * 代码更新继续依靠 index.html 的 ?v= 查询串。
 * assets/ 或 img/ 下的图片有改动时递增 IMAGE_CACHE_VERSION，激活时会删除旧缓存。
 */
const IMAGE_CACHE_VERSION = 'v1';
const IMAGE_CACHE = 'smwp-images-' + IMAGE_CACHE_VERSION;
const IMAGE_PATH_RE = /\/(?:assets|img)\/[^?#]+\.(?:png|jpe?g|gif|webp|bmp|svg)$/i;

function isImageUrl(url) {
  return url.origin === self.location.origin && IMAGE_PATH_RE.test(url.pathname);
}

function isImageRequest(request) {
  if (request.method !== 'GET') return false;
  let url;
  try { url = new URL(request.url); } catch { return false; }
  if (url.origin !== self.location.origin) return false;
  return request.destination === 'image' || IMAGE_PATH_RE.test(url.pathname);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('smwp-images-') && key !== IMAGE_CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!isImageRequest(request)) return;
  event.respondWith((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        try { await cache.put(request, response.clone()); } catch { /* 忽略写入失败 */ }
      }
      return response;
    } catch (err) {
      return (await cache.match(request)) || Response.error();
    }
  })());
});

// 首屏在 Service Worker 接管前已加载的图片：由页面发送 URL 列表补进缓存。
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'smwp-cache-images' || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    for (const raw of data.urls) {
      let url;
      try { url = new URL(raw, self.location.href); } catch { continue; }
      if (!isImageUrl(url)) continue;
      if (await cache.match(url.href)) continue;
      try {
        const response = await fetch(url.href);
        if (response && response.ok) await cache.put(url.href, response);
      } catch { /* 忽略：下次访问重新尝试 */ }
    }
  })());
});
