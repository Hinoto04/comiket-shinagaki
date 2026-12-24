// Service-worker-safe image fetcher with optional OffscreenCanvas resizing + base64 embedding
import { getCachedImage, putCachedImage } from './storage.js';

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

/**
 * Fetch an image URL (with DNR handling i.pximg.net Referer), optionally resize via OffscreenCanvas,
 * cache in IndexedDB, and return { dataUrl, mime }.
 */
export async function fetchAndCacheImage(url, options = {}) {
  const { maxWidth = 1600, jpegQuality = 0.86, forceRefresh = false } = options;
  if (!url) return null;
  if (url.startsWith('data:')) return { dataUrl: url, mime: url.slice(5).split(';')[0] || 'image/png' };

  if (!forceRefresh) {
    const cached = await getCachedImage(url);
    if (cached) return { dataUrl: cached, mime: cached.slice(5).split(';')[0] || 'image/jpeg' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      credentials: url.includes('circle.ms') ? 'include' : 'omit',
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    let blob = await res.blob();
    if (!blob.type.startsWith('image/')) {
      throw new Error(`Not an image (${blob.type})`);
    }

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
    await putCachedImage(url, dataUrl, mime);
    return { dataUrl, mime };
  } finally {
    clearTimeout(timer);
  }
}
