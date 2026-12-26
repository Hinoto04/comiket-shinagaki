// What differs between the Chrome extension and the phone app (app/). Everything else is shared.
import { getCachedImage } from './storage.js';

export const isExtension = Boolean(globalThis.chrome?.runtime?.id);
const ask = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);

/** A copy small enough to send in a chat, or null. */
export async function smallImage(url) {
  // Done in the service worker: browsers put off image encoding in a tab that is not in front.
  if (isExtension) return (await ask({ type: 'SHARE_IMAGE', url }))?.dataUrl || null;
  const { smallCopy } = await import('./image-fetcher.js');
  return smallCopy(url).catch(() => null);
}

/** The stored image as it is. The extension downloads it first when needed; a web page is not allowed to. */
export async function fullImage(url, options) {
  const cached = await getCachedImage(url);
  if (cached || !isExtension || !/^https?:/.test(url)) return cached;
  return (await ask({ type: 'FETCH_SINGLE_IMAGE', url, options }))?.dataUrl || null;
}

/** The collector rewrites whole booth records, so nothing else may change them while it runs. */
export async function isCollecting() {
  return isExtension && Boolean((await ask({ type: 'GET_STATE' }))?.state?.running);
}

/** Tell other open pages of the extension that booths changed. */
export function announceBooths() {
  if (isExtension) ask({ type: 'PROGRESS_UPDATE', boothsUpdated: true });
}

let saver = null;
/** The phone app hands files over through its own sheet (send / save). */
export function setFileSaver(fn) {
  saver = fn;
}

export async function saveFile(blob, filename) {
  if (saver) return saver(blob, filename);
  const url = URL.createObjectURL(blob);
  await chrome.downloads.download({ url, filename, saveAs: true });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
