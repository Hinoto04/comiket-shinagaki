// IndexedDB wrapper for unlimited storage of booths, settings, logs, and cached images
import { DEFAULT_SETTINGS } from './constants.js';

const DB_NAME = 'comiket_shinagaki_db';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('booths')) {
        db.createObjectStore('booths', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('images')) {
        db.createObjectStore('images', { keyPath: 'url' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txPromise(storeName, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store, tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      })
  );
}

export async function getAllBooths() {
  return txPromise('booths', 'readonly', (store) => store.getAll());
}

export async function getBooth(id) {
  return txPromise('booths', 'readonly', (store) => store.get(String(id)));
}

export async function putBooth(booth) {
  const normalized = {
    ...booth,
    id: String(booth.id),
    updatedAt: Date.now()
  };
  await txPromise('booths', 'readwrite', (store) => store.put(normalized));
  return normalized;
}

/** keepTime: records merged from another device keep the time they were really changed. */
export async function putManyBooths(booths, { keepTime = false } = {}) {
  return txPromise('booths', 'readwrite', (store) => {
    const now = Date.now();
    for (const booth of booths) {
      store.put({ ...booth, id: String(booth.id), updatedAt: (keepTime && booth.updatedAt) || now });
    }
  });
}

export async function deleteBooth(id) {
  return txPromise('booths', 'readwrite', (store) => store.delete(String(id)));
}

export async function clearAllBooths() {
  return txPromise('booths', 'readwrite', (store) => store.clear());
}

// Shopping plan (checked booths + circled items). Kept outside the booth record on purpose: the
// collector rewrites whole booth records, which would drop marks made while it is running.
const PLAN_PREFIX = 'plan:';
const planRange = () => IDBKeyRange.bound(PLAN_PREFIX, `${PLAN_PREFIX}\uffff`);

export async function getAllPlans() {
  const rows = await txPromise('meta', 'readonly', (store) => store.getAll(planRange()));
  return Object.fromEntries((rows || []).map((r) => [r.key.slice(PLAN_PREFIX.length), r.value]));
}

export async function savePlan(boothId, plan) {
  await txPromise('meta', 'readwrite', (store) => store.put({ key: PLAN_PREFIX + boothId, value: plan }));
}

export async function deletePlan(boothId) {
  await txPromise('meta', 'readwrite', (store) => store.delete(PLAN_PREFIX + boothId));
}

export async function clearAllPlans() {
  await txPromise('meta', 'readwrite', (store) => store.delete(planRange()));
}

export async function getPlannerPrefs() {
  const row = await txPromise('meta', 'readonly', (store) => store.get('plannerPrefs'));
  return row?.value || {};
}

export async function savePlannerPrefs(prefs) {
  await txPromise('meta', 'readwrite', (store) => store.put({ key: 'plannerPrefs', value: prefs }));
}

// People whose share files were merged. Kept apart from the user's own booths and plan, so taking
// someone out leaves the user's own list as it was. Images live in the common image cache.
// { me: { id, name }, members: [{ id, name, updatedAt, picks, route }], booths: { [id]: booth not in the user's own list } }
export async function getTeam() {
  const row = await txPromise('meta', 'readonly', (store) => store.get('team'));
  return { me: { id: '', name: '' }, members: [], booths: {}, ...row?.value };
}

export async function saveTeam(team) {
  await txPromise('meta', 'readwrite', (store) => store.put({ key: 'team', value: team }));
}

/** Forget everyone else and how the walk was divided. The user's own name stays. */
export async function clearTeam() {
  const { me } = await getTeam();
  await saveTeam({ me, members: [], booths: {} });
  const { split, done, routes, person, ...prefs } = await getPlannerPrefs();
  await savePlannerPrefs(prefs);
}

export async function getSettings() {
  const row = await txPromise('meta', 'readonly', (store) => store.get('settings'));
  if (!row || !row.value) return structuredClone(DEFAULT_SETTINGS);
  return deepMerge(structuredClone(DEFAULT_SETTINGS), row.value);
}

export async function saveSettings(partialOrFull) {
  const current = await getSettings();
  const merged = deepMerge(current, partialOrFull);
  await txPromise('meta', 'readwrite', (store) =>
    store.put({ key: 'settings', value: merged, updatedAt: Date.now() })
  );
  return merged;
}

export async function getLogs() {
  const row = await txPromise('meta', 'readonly', (store) => store.get('logs'));
  return Array.isArray(row?.value) ? row.value : [];
}

export async function appendLog(level, message, boothId = null) {
  const logs = await getLogs();
  logs.push({
    ts: Date.now(),
    level,
    message,
    boothId
  });
  const trimmed = logs.slice(-400);
  await txPromise('meta', 'readwrite', (store) =>
    store.put({ key: 'logs', value: trimmed, updatedAt: Date.now() })
  );
  return trimmed[trimmed.length - 1];
}

export async function clearLogs() {
  await txPromise('meta', 'readwrite', (store) =>
    store.put({ key: 'logs', value: [], updatedAt: Date.now() })
  );
}

export async function getCachedImage(url) {
  if (!url) return null;
  const row = await txPromise('images', 'readonly', (store) => store.get(url));
  return row?.dataUrl || null;
}

export async function hasCachedImage(url) {
  return Boolean(await txPromise('images', 'readonly', (store) => store.count(url)));
}

export async function putCachedImage(url, dataUrl, mime = 'image/jpeg') {
  if (!url || !dataUrl) return;
  await txPromise('images', 'readwrite', (store) =>
    store.put({ url, dataUrl, mime, updatedAt: Date.now() })
  );
}

export async function getAllCachedImages() {
  const rows = await txPromise('images', 'readonly', (store) => store.getAll());
  const map = new Map();
  for (const r of rows || []) {
    if (r?.url && r?.dataUrl) map.set(r.url, r.dataUrl);
  }
  return map;
}

export async function clearCachedImages() {
  return txPromise('images', 'readwrite', (store) => store.clear());
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const out = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') {
      out[k] = deepMerge(target[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// Merge newly imported booth summaries with existing enriched booths without losing collected images/memos
export function mergeBoothRecord(existing, incoming) {
  if (!existing) {
    return {
      id: String(incoming.id),
      circleName: incoming.circleName || `부스 ${incoming.id}`,
      authorName: incoming.authorName || '',
      day: normalizeDayLabel(incoming.day || incoming.dayRaw || ''),
      dayRaw: incoming.dayRaw || incoming.day || '',
      hall: incoming.hall || '',
      space: incoming.space || '',
      genre: incoming.genre || '',
      colorTag: incoming.colorTag ? String(incoming.colorTag) : '',
      circleUrl: incoming.circleUrl || '',
      circleCutUrl: incoming.circleCutUrl || '',
      memo: incoming.memo || '',
      circleComment: incoming.circleComment || '',
      isR18: Boolean(incoming.isR18),
      links: {
        x: dedupeStrings(incoming.links?.x || []),
        pixiv: dedupeStrings(incoming.links?.pixiv || []),
        other: dedupeStrings(incoming.links?.other || [])
      },
      images: [], // { url, thumbUrl, source: 'circle.ms'|'pixiv'|'x'|'manual', sourceUrl, title, score, confidence, approved, cachedDataUrl }
      items: [], // Gemini-imported or manual item list: { name, price, type, note }
      goods: incoming.goods || [], // registered on circle.ms: { name, price, priceText, size, pages, genre, isNew, note, tags, cover }
      status: 'pending',
      attempts: {}, // { circleMs: { status, detail, ts }, pixiv: ..., x: ... }
      lastError: '',
      needsPrompt: false,
      visited: false,
      budgetYen: 0
    };
  }

  const incomingDay = incoming.day ? normalizeDayLabel(incoming.day) : '';
  const hasRealIncomingDay = incomingDay && incomingDay !== '미분류';

  return {
    ...existing,
    circleName: incoming.circleName && !incoming.circleName.startsWith('부스 ')
      ? incoming.circleName
      : existing.circleName || incoming.circleName,
    authorName: incoming.authorName || existing.authorName,
    day: hasRealIncomingDay ? incomingDay : existing.day || '미분류',
    dayRaw: (incoming.dayRaw && incoming.dayRaw !== '미분류') ? incoming.dayRaw : existing.dayRaw,
    hall: incoming.hall || existing.hall,
    space: incoming.space || existing.space,
    genre: incoming.genre || existing.genre,
    colorTag: incoming.colorTag ? String(incoming.colorTag) : existing.colorTag,
    circleUrl: incoming.circleUrl || existing.circleUrl,
    circleCutUrl: incoming.circleCutUrl || existing.circleCutUrl,
    circleComment: incoming.circleComment || existing.circleComment,
    isR18: existing.isR18 || Boolean(incoming.isR18),
    memo: existing.memo || incoming.memo || '',
    goods: incoming.goods?.length ? incoming.goods : existing.goods || [],
    links: {
      x: dedupeStrings([...(existing.links?.x || []), ...(incoming.links?.x || [])]),
      pixiv: dedupeStrings([...(existing.links?.pixiv || []), ...(incoming.links?.pixiv || [])]),
      other: dedupeStrings([...(existing.links?.other || []), ...(incoming.links?.other || [])])
    }
  };
}

export function normalizeDayLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return '미분류';
  if (/^[1１]일차$|^1日目$|^１日目$|^day\s*1$|^1$/i.test(s) || /1日目|１日目|1일차/.test(s)) return '1일차';
  if (/^[2２]일차$|^2日目$|^２日目$|^day\s*2$|^2$/i.test(s) || /2日目|２日目|2일차/.test(s)) return '2일차';
  if (/^[3３]일차$|^3日目$|^３日目$|^day\s*3$|^3$/i.test(s) || /3日目|３日目|3일차/.test(s)) return '3일차';
  if (/^[4４]일차$|^4日目$|^４日目$|^day\s*4$|^4$/i.test(s) || /4日目|４日目|4일차/.test(s)) return '4일차';
  const tueStart = { 火: '1일차', 水: '2일차', 木: '3일차' }[s.replace(/曜日?$/, '')]; // C107, C109
  if (tueStart) return tueStart;
  if (s === '土' || s === '土曜日') return '1일차';
  if (s === '日' || s === '日曜日') return '2일차';
  if (s === '月' || s === '月曜日') return '3일차';
  return s;
}

export function dedupeStrings(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr || []) {
    const v = String(item || '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}
