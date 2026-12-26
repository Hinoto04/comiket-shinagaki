// Service-worker-safe image fetcher with optional OffscreenCanvas resizing + base64 embedding
import { getCachedImage, putCachedImage } from './storage.js';
import { analysisSize, readLayout } from './info-filter.js';
import { preparePicture } from './image-match.js';

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function fetchImageBlob(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      credentials: url.includes('circle.ms') ? 'include' : 'omit',
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) throw new Error(`Not an image (${blob.type})`);
    return blob;
  } finally {
    clearTimeout(timer);
  }
}

/** Smaller copy of the whole picture, enough to judge its layout. */
function lightUrl(img) {
  if (/^https:\/\/pbs\.twimg\.com\/media\//.test(img.url)) {
    const u = new URL(img.url);
    u.searchParams.set('name', 'small');
    return u.href;
  }
  // pixiv "small" keeps the whole picture; its other thumbnails are cropped squares
  if (/i\.pximg\.net\/c\/540x540_70\/img-master\//.test(img.thumbUrl || '')) return img.thumbUrl;
  return img.url;
}

/** A picture ready for comparing with others (image-match.js), or null when it cannot be loaded. */
export async function loadPicture(url) {
  try {
    const cached = await getCachedImage(url);
    const bitmap = await createImageBitmap(cached ? await (await fetch(cached)).blob() : await fetchImageBlob(lightUrl({ url })));
    const k = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const [w, h] = [Math.max(8, Math.round(bitmap.width * k)), Math.max(8, Math.round(bitmap.height * k))];
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return preparePicture(ctx.getImageData(0, 0, w, h).data, w, h);
  } catch {
    return null;
  }
}

/**
 * Open an image and measure how much it is laid out like a sheet.
 * Returns { fit, prose, width, height }, or null when it cannot be loaded.
 */
export async function inspectImage(img) {
  try {
    const cached = await getCachedImage(img.url);
    const light = lightUrl(img);
    let blob;
    if (cached) blob = await (await fetch(cached)).blob();
    else blob = await fetchImageBlob(light).catch((err) => {
      if (light === img.url) throw err;
      return fetchImageBlob(img.url);
    });
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const [w, h] = analysisSize(width, height);
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return { ...readLayout(ctx.getImageData(0, 0, w, h).data, w, h), width, height };
  } catch {
    return null;
  }
}

/**
 * Fetch an image URL (with DNR handling i.pximg.net Referer), optionally resize via OffscreenCanvas,
 * cache in IndexedDB, and return { dataUrl, mime }. key: the name to store it under, when not the URL.
 */
export async function fetchAndCacheImage(url, options = {}) {
  const { maxWidth = 1600, jpegQuality = 0.86, forceRefresh = false, key = url } = options;
  if (!url) return null;
  if (url.startsWith('data:')) return { dataUrl: url, mime: url.slice(5).split(';')[0] || 'image/png' };

  if (!forceRefresh) {
    const cached = await getCachedImage(key);
    if (cached) return { dataUrl: cached, mime: cached.slice(5).split(';')[0] || 'image/jpeg' };
  }

  let blob = await fetchImageBlob(url);

  // Resize large images in MV3 Service Worker using createImageBitmap + OffscreenCanvas
  if (
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    maxWidth > 0 &&
    blob.size > 180 * 1024 &&
    blob.type !== 'image/gif'
  ) {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > maxWidth || blob.size > 700 * 1024) {
        const scale = Math.min(1, maxWidth / bitmap.width);
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        const resized = await canvas.convertToBlob({ type: 'image/jpeg', quality: jpegQuality });
        if (resized && resized.size < blob.size) {
          blob = resized;
        }
      }
      bitmap.close();
    } catch {
      // Keep original blob if resize fails
    }
  }

  const buf = await blob.arrayBuffer();
  const mime = blob.type || 'image/jpeg';
  const dataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
  await putCachedImage(key, dataUrl, mime);
  return { dataUrl, mime };
}

/** A copy small enough to send in a chat, still readable. Run in a worker, not in a page. */
export async function smallCopy(url) {
  const dataUrl = (await getCachedImage(url)) || (/^https?:/.test(url) ? (await fetchAndCacheImage(url))?.dataUrl : null);
  if (!dataUrl) return null;
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const k = Math.min(1, 1280 / bitmap.width);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
    // Safari cannot write WebP and hands back a much larger PNG instead
    if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    const small = `data:${blob.type};base64,${arrayBufferToBase64(await blob.arrayBuffer())}`;
    return small.length < dataUrl.length ? small : dataUrl;
  } catch {
    return dataUrl;
  }
}
