// Runs the extension's collector (background/service-worker.js) inside the Android app, by giving it the
// few chrome.* functions it uses. Tabs are pages the app keeps open (SiteTabs.java); requests to
// circle.ms, pixiv and the picture servers are answered by the app (SiteFetcher.java).
import { ask, onEvent } from './shell.js';

const listeners = new Set();
const updated = new Set();

/** Like in the extension: everyone hears it, the first answer counts. */
function sendMessage(message) {
  return new Promise((resolve) => {
    const waits = [...listeners].map((fn) => fn(message, {}, resolve));
    if (!waits.includes(true)) resolve(undefined);
  });
}

globalThis.chrome = {
  runtime: {
    sendMessage,
    onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) }
  },
  offscreen: { hasDocument: async () => true }, // this page can parse HTML itself
  scripting: { executeScript: ({ target }) => ask('tab.inject', { tab: target.tabId }) },
  tabs: {
    create: ({ url }) => ask('tab.create', { url, desktop: /^https:\/\/[\w-]+\.circle\.ms\//.test(url) }),
    get: (tab) => ask('tab.get', { tab }),
    update: (tab, { url }) => ask('tab.update', { tab, url }),
    remove: (tab) => ask('tab.remove', { tab }),
    sendMessage: (tab, message) => ask('tab.message', { tab, message }),
    onUpdated: { addListener: (fn) => updated.add(fn), removeListener: (fn) => updated.delete(fn) }
  }
};
onEvent((e) => {
  if (e.event === 'tab') for (const fn of [...updated]) fn(e.id, { status: e.status, url: e.url });
  if (e.event === 'said') sendMessage(e.message);
});

// The app follows redirects itself; the collector needs to know where it ended up (e.g. at a login page).
const load = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const res = await load(...args);
  const at = res.headers.get('X-Final-Url');
  if (at) Object.defineProperty(res, 'url', { value: at });
  return res;
};

await import('../../content/goods.js');
await Promise.all([import('../../offscreen/parser.js'), import('../../background/service-worker.js')]);

export const collector = {
  ask: sendMessage,
  /** fn(update) hears the collector's progress. */
  onProgress: (fn) => listeners.add((m) => void (m?.type === 'PROGRESS_UPDATE' && fn(m))),
  onScroll: (fn) => listeners.add((m) => void (m?.type === 'SCAN_SCROLL_PROGRESS' && fn(m)))
};
