// Share files: what each person picked, passed between friends as a JSON file and merged here.
// Needs lib/venue-route.js (globalThis.ShinagakiVenue) on the page.
import {
  getAllBooths,
  getAllPlans,
  getBooth,
  getCachedImage,
  getPlannerPrefs,
  getSettings,
  getTeam,
  putBooth,
  putCachedImage,
  savePlannerPrefs,
  saveTeam
} from './storage.js';
import { smallImage } from './platform.js';
import { boothStatus } from './screening.js';

const KIND = 'comiket-shinagaki-share';
const VERSION = 1;
export const MAX_PEOPLE = 10;
// Pictures on these sites load by address; anything else has to travel inside the file.
const KNOWN_HOST = /^https:\/\/([\w-]+\.)*(circle\.ms|pximg\.net|twimg\.com)\//i;
const DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

// ---------- writing ----------

const adopted = (b) => (b.images || []).filter((im) => im.approved === true && im.url);

function toSharedBooth(b) {
  return {
    circleName: b.circleName || '',
    authorName: b.authorName || '',
    day: b.day || '미분류',
    hall: b.hall || '',
    space: b.space || '',
    circleUrl: b.circleUrl || '',
    items: (b.items || []).map(({ name, price }) => ({ name, price })),
    goods: (b.goods || []).map(({ cover, ...g }) => g),
    images: adopted(b).map((im) => ({ key: im.url, title: im.title || '', source: im.source || '', sourceUrl: im.sourceUrl || '' }))
  };
}

/** The user's own picks as a member entry, or null when nothing is picked. */
function ownEntry(me, plans, prefs) {
  const picked = Object.entries(plans).filter(([, p]) => p?.checked);
  return {
    ...me,
    updatedAt: Date.now(),
    picks: Object.fromEntries(
      picked.map(([id, p]) => [id, { buy: p.buy || '', marks: Object.fromEntries(Object.entries(p.marks || {}).filter(([, m]) => m.length)) }])
    ),
    route: {
      zoneOrder: prefs.zoneOrder || [],
      reversed: prefs.reversed || [],
      pins: Object.fromEntries(Object.entries(plans).filter(([, p]) => p?.pin).map(([id, p]) => [id, p.pin]))
    }
  };
}

/** Everything a friend needs: own picks, people already merged, and how the walk is divided. */
export async function buildShare(name) {
  const [team, plans, prefs, settings, own] = await Promise.all([getTeam(), getAllPlans(), getPlannerPrefs(), getSettings(), getAllBooths()]);
  team.me = { id: team.me.id || crypto.randomUUID(), name: name.trim() };
  await saveTeam(team);

  const members = [ownEntry(team.me, plans, prefs), ...team.members];
  const picked = new Set(members.flatMap((m) => Object.keys(m.picks)));
  const booths = {};
  for (const [id, b] of Object.entries(team.booths)) if (picked.has(id)) booths[id] = b;
  // Infos of booths nobody picked go along too (addresses only), so a friend can fill in missing ones.
  for (const b of own) if (picked.has(String(b.id)) || adopted(b).length) booths[b.id] = toSharedBooth(b);

  const circled = members.flatMap((m) => Object.values(m.picks).flatMap((p) => Object.keys(p.marks)));
  const local = Object.values(booths).flatMap((b) => b.images.map((im) => im.key)).filter((key) => !KNOWN_HOST.test(key));
  const images = {};
  let missing = 0;
  for (const key of new Set([...circled, ...local])) {
    const dataUrl = await smallImage(key);
    if (dataUrl) images[key] = dataUrl;
    else missing++;
  }
  const json = JSON.stringify({ kind: KIND, version: VERSION, eventCode: settings.eventCode || '', from: team.me.id, members, booths, split: prefs.split || {}, images });
  return { json, eventCode: settings.eventCode || '', booths: Object.keys(members[0].picks).length, people: members.length, missing };
}

// ---------- reading ----------
// A share file comes from someone else: keep only known fields, in the expected type and size.

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const entries = (v, max) => (isObj(v) ? Object.entries(v).filter(([k]) => k && k !== '__proto__').slice(0, max) : []);
const map = (v, max, fn) => Object.fromEntries(entries(v, max).map(([k, x]) => [k, fn(x, k)]).filter(([, x]) => x !== null));
const web = (v) => (/^https?:\/\/[^\s"'<>]+$/i.test(str(v, 2000)) ? str(v, 2000) : '');
const time = (v) => (Number.isFinite(v) && v > 0 ? Math.min(v, Date.now()) : 1);

function cleanMark(m) {
  const n = [m?.x, m?.y, m?.rx, m?.ry].map(Number);
  if (!n.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) || !n[2] || !n[3]) return null;
  const ar = Number(m.ar);
  return { x: n[0], y: n[1], rx: n[2], ry: n[3], ar: ar > 0.05 && ar < 20 ? ar : 0.7 };
}

/** Check and tidy a share file. Throws with a message meant for the user. */
export function readShare(text) {
  let raw;
  if (text.startsWith('SHINAGAKI-DEVICE')) throw new Error('내 기기끼리 옮기는 전체 데이터 파일입니다. 친구에게는 [공유 파일 만들기]로 만든 파일을 보내고 받아 주세요.');
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('공유 파일이 아니거나 파일이 손상되었습니다.');
  }
  if (raw?.kind !== KIND) throw new Error('이 프로그램에서 만든 공유 파일이 아닙니다.');
  if (raw.version > VERSION) throw new Error('더 새로운 버전에서 만든 파일입니다. 프로그램을 업데이트해 주세요.');

  const images = map(raw.images, 3000, (v) => (typeof v === 'string' && DATA_IMAGE.test(v) ? v : null));
  const usable = (key) => key.length < 2000 && (KNOWN_HOST.test(key) || key in images);
  const booths = map(raw.booths, 5000, (b) => ({
    circleName: str(b?.circleName) || '이름 없는 부스',
    authorName: str(b?.authorName),
    day: str(b?.day, 20) || '미분류',
    hall: str(b?.hall, 40),
    space: str(b?.space, 40),
    circleUrl: web(b?.circleUrl),
    items: list(b?.items, 100).map((it) => ({ name: str(it?.name), price: Number(it?.price) || 0 })).filter((it) => it.name),
    goods: list(b?.goods, 60)
      .map((g) => ({
        name: str(g?.name),
        price: Number(g?.price) || 0,
        priceText: str(g?.priceText, 40),
        size: str(g?.size, 40),
        pages: str(g?.pages, 20),
        genre: str(g?.genre, 80),
        isNew: g?.isNew === true,
        note: str(g?.note, 300),
        tags: str(g?.tags, 200)
      }))
      .filter((g) => g.name || g.note),
    images: list(b?.images, 40)
      .map((im) => ({ key: str(im?.key, 2000), title: str(im?.title), source: str(im?.source, 40), sourceUrl: web(im?.sourceUrl) }))
      .filter((im) => usable(im.key))
  }));
  const ids = (v) => list(v, 20).map((x) => str(x, 40)).filter(Boolean);
  const members = list(raw.members, MAX_PEOPLE)
    .filter((m) => isObj(m) && str(m.id, 80))
    .map((m) => ({
      id: str(m.id, 80),
      name: str(m.name, 20).trim() || '이름 없음',
      updatedAt: time(m.updatedAt),
      picks: map(m.picks, 3000, (p, id) =>
        id in booths && isObj(p)
          ? { buy: str(p.buy, 4000), marks: map(p.marks, 40, (v, key) => (usable(key) ? list(v, 60).map(cleanMark).filter(Boolean) : null)) }
          : null
      ),
      route: {
        zoneOrder: ids(m.route?.zoneOrder),
        reversed: ids(m.route?.reversed),
        pins: map(m.route?.pins, 3000, (v) => (Number(v) > 0 ? Number(v) : null))
      }
    }));
  if (!members.length) throw new Error('파일에 고른 부스가 들어 있지 않습니다.');
  const people = new Set(members.map((m) => m.id));
  const split = map(raw.split, 10, (d) =>
    isObj(d)
      ? {
          ...(Array.isArray(d.attend) ? { attend: d.attend.filter((id) => people.has(id)) } : {}),
          who: map(d.who, 3000, (w, id) => (id in booths && (w === 'each' || people.has(w)) ? w : null)),
          lock: map(d.lock, 3000, (v, id) => (v === true && id in booths ? true : null)),
          role: map(d.role, MAX_PEOPLE, (v, id) => (people.has(id) && (v === 'wall' || v === 'island') ? v : null)),
          slow: map(d.slow, 3000, (v, id) => (typeof v === 'boolean' && id in booths ? v : null)),
          updatedAt: time(d.updatedAt)
        }
      : null
  );
  const eventCode = str(raw.eventCode, 20).trim();
  return { eventCode: /^[\p{L}\p{N} _-]*$/u.test(eventCode) ? eventCode : '', members, booths, split, images };
}

// ---------- merging ----------

// Imported lists can give the same booth different ids, but a table is used by one circle a day.
function spotOf(b) {
  const p = globalThis.ShinagakiVenue.parseSpace(b.space, b.hall);
  return p?.area && b.day && b.day !== '미분류' ? [b.day, p.area, p.block, p.num, p.side].join('|') : '';
}
const isCircleMsId = (id) => /^\d{6,}$/.test(id);

function matchIds(incoming, known) {
  const bySpot = new Map(known.map(([id, b]) => [spotOf(b), id]).filter(([spot]) => spot));
  const byId = new Map(known);
  const ids = new Map();
  for (const [id, b] of Object.entries(incoming)) {
    const spot = spotOf(b);
    const same = byId.get(id);
    if (same && (isCircleMsId(id) || !spot || !spotOf(same) || spot === spotOf(same))) ids.set(id, id);
    else if (spot && bySpot.has(spot)) ids.set(id, bySpot.get(spot));
    else ids.set(id, same ? `shared_${id}` : id);
  }
  return ids;
}
const rekey = (obj, ids) => Object.fromEntries(Object.entries(obj).map(([id, v]) => [ids.get(id) ?? id, v]));

/** Booths outside the user's own list are kept only while somebody still wants them. */
function prune(team, plans) {
  const wanted = new Set([...team.members.flatMap((m) => Object.keys(m.picks)), ...Object.keys(plans).filter((id) => plans[id]?.checked)]);
  team.booths = Object.fromEntries(Object.entries(team.booths).filter(([id]) => wanted.has(id)));
}

/** Merge a file read by readShare. The user's own picks are never changed. */
export async function mergeShare(data) {
  const [team, plans, prefs, ownList] = await Promise.all([getTeam(), getAllPlans(), getPlannerPrefs(), getAllBooths()]);
  if (!team.me.id) team.me.id = crypto.randomUUID();
  const own = new Map(ownList.map((b) => [String(b.id), b]));
  const ids = matchIds(data.booths, [...own, ...Object.entries(team.booths).filter(([id]) => !own.has(id))]);

  const result = { added: [], updated: [], older: [], infoBooths: 0, splitDays: [] };
  const others = data.members.filter((m) => m.id !== team.me.id);
  if (!others.length) throw new Error('내가 만든 파일입니다. 친구가 만든 파일을 불러와 주세요.');
  for (const m of others) {
    const at = team.members.findIndex((x) => x.id === m.id);
    if (at < 0 && team.members.length + 1 >= MAX_PEOPLE) throw new Error(`나를 포함해 ${MAX_PEOPLE}명까지 합칠 수 있습니다.`);
    if (at >= 0 && team.members[at].updatedAt > m.updatedAt) {
      result.older.push(m.name);
      continue;
    }
    const entry = { ...m, picks: rekey(m.picks, ids), route: { ...m.route, pins: rekey(m.route.pins, ids) } };
    if (at < 0) {
      team.members.push(entry);
      result.added.push(m.name);
    } else {
      if (team.members[at].updatedAt < m.updatedAt) result.updated.push(m.name);
      team.members[at] = entry;
    }
  }

  for (const [key, dataUrl] of Object.entries(data.images)) {
    if (!(await getCachedImage(key))) await putCachedImage(key, dataUrl, dataUrl.slice(5, dataUrl.indexOf(';')));
  }
  for (const [fileId, b] of Object.entries(data.booths)) {
    const id = ids.get(fileId);
    if (!own.has(id)) {
      team.booths[id] = b;
    } else if (b.images.length && !adopted(own.get(id)).length) {
      if (await fillInfos(id, b.images)) result.infoBooths++;
    }
  }
  prune(team, plans);

  const people = new Set([team.me.id, ...team.members.map((m) => m.id)]);
  for (const [day, d] of Object.entries(data.split)) {
    if (d.updatedAt <= (prefs.split?.[day]?.updatedAt || 0)) continue;
    const who = Object.fromEntries(Object.entries(rekey(d.who, ids)).filter(([, w]) => w === 'each' || people.has(w)));
    prefs.split = { ...prefs.split, [day]: { ...d, who, lock: rekey(d.lock, ids), slow: rekey(d.slow, ids) } };
    if (Object.keys(who).length) result.splitDays.push(day);
  }
  await saveTeam(team);
  await savePlannerPrefs(prefs);
  return result;
}

/** Infos a friend adopted for a booth where the user has none yet. */
async function fillInfos(id, images) {
  const booth = await getBooth(id);
  if (!booth || adopted(booth).length) return false;
  booth.images = booth.images || [];
  let n = 0;
  for (const im of images) {
    const have = booth.images.find((x) => x.url === im.key);
    if (have?.decided) continue; // the user already turned this one down
    if (have) have.approved = true;
    else booth.images.push({ url: im.key, thumbUrl: im.key, source: im.source, sourceUrl: im.sourceUrl, title: im.title, confidence: 'high', reasons: ['친구가 채택한 인포'], approved: true, decided: true });
    booth.filtered = (booth.filtered || []).filter((f) => f.url !== im.key);
    n++;
  }
  if (!n) return false;
  booth.status = boothStatus(booth);
  booth.needsPrompt = false;
  await putBooth(booth);
  return true;
}

export async function removeMember(id) {
  const [team, plans, prefs] = await Promise.all([getTeam(), getAllPlans(), getPlannerPrefs()]);
  team.members = team.members.filter((m) => m.id !== id);
  prune(team, plans);
  for (const d of Object.values(prefs.split || {})) {
    if (d.attend) d.attend = d.attend.filter((x) => x !== id);
    if (d.role) delete d.role[id];
    for (const [booth, who] of Object.entries(d.who || {})) {
      if (who !== id) continue;
      delete d.who[booth];
      delete d.lock?.[booth];
    }
  }
  if (prefs.person === id) prefs.person = 'all';
  await saveTeam(team);
  await savePlannerPrefs(prefs);
}
