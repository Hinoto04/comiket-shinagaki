// Everything on this device — booths, infos, notes, picks, route, merged friends — as one file for the
// user's own other devices. Friends get the share file of lib/team.js instead.
//
// Layout: a 40-byte first line, a JSON header, then the images one after another as they are.
// Images are read out of the file one at a time, so even hundreds of infos fit in a phone's memory.
import {
  getAllBooths,
  getAllPlans,
  getPlannerPrefs,
  getSettings,
  getTeam,
  hasCachedImage,
  putCachedImage,
  putManyBooths,
  savePlan,
  savePlannerPrefs,
  saveSettings,
  saveTeam
} from './storage.js';
import { fullImage } from './platform.js';
import { boothStatus, hasAdopted } from './screening.js';

const MAGIC = 'SHINAGAKI-DEVICE';
const VERSION = 1;
const FIRST_LINE = 40;
const IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/;

// ---------- writing ----------

const adopted = (b) => (b.images || []).filter((im) => im.approved === true && im.url);

/** Thumbnails of hand-added images repeat the whole picture; the picture itself is in the file anyway. */
const lean = ({ cachedDataUrl, ...im }) => (/^data:/.test(im.thumbUrl || '') ? { ...im, thumbUrl: '' } : im);

/** Pictures worth carrying: infos the planner shows, circled ones, and circle cuts where there is no info. */
function wantedImages(booths, plans, team) {
  const infos = new Set();
  const cuts = new Set();
  for (const b of booths) {
    if (hasAdopted(b)) adopted(b).forEach((im) => infos.add(im.url));
    else if (b.circleCutUrl) cuts.add(b.circleCutUrl);
    for (const g of b.goods || []) if (g.cover) cuts.add(g.cover);
  }
  for (const b of Object.values(team.booths)) b.images.forEach((im) => infos.add(im.key));
  const picks = [...Object.values(plans), ...team.members.flatMap((m) => Object.values(m.picks))];
  for (const p of picks) for (const [key, marks] of Object.entries(p.marks || {})) if (marks.length) infos.add(key);
  return { infos, cuts };
}

/** Returns { blob, eventCode, booths, images, missing }, or null when there is nothing to carry. */
export async function buildTransfer(onProgress = () => {}) {
  const [booths, plans, prefs, team, settings] = await Promise.all([getAllBooths(), getAllPlans(), getPlannerPrefs(), getTeam(), getSettings()]);
  if (!booths.length && !team.members.length) return null;
  if (!team.me.id) {
    // Friends must see the user's devices as one person
    team.me.id = crypto.randomUUID();
    await saveTeam(team);
  }

  const { infos, cuts } = wantedImages(booths, plans, team);
  const images = [];
  const parts = [];
  let missing = 0;
  let n = 0;
  for (const key of new Set([...infos, ...cuts])) {
    onProgress(++n, infos.size + cuts.size);
    const dataUrl = await fullImage(key, { maxWidth: settings.images.maxWidth, jpegQuality: settings.images.jpegQuality });
    const blob = dataUrl && (await (await fetch(dataUrl)).blob());
    if (blob && IMAGE_TYPE.test(blob.type)) {
      images.push({ key, type: blob.type, size: blob.size });
      parts.push(blob);
    } else if (infos.has(key)) {
      missing++;
    }
  }

  const header = new Blob([
    JSON.stringify({
      eventCode: settings.eventCode || '',
      eventTitle: settings.eventTitle || '',
      booths: booths.map((b) => ({ ...b, images: (b.images || []).map(lean), filtered: (b.filtered || []).map(lean) })),
      plans,
      prefs,
      team,
      images
    })
  ]);
  const firstLine = `${`${MAGIC} ${VERSION} ${header.size}`.padEnd(FIRST_LINE - 1)}\n`;
  return {
    blob: new Blob([firstLine, header, ...parts], { type: 'application/octet-stream' }),
    eventCode: settings.eventCode || '',
    booths: booths.length,
    images: images.length,
    missing
  };
}

// ---------- reading ----------

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const obj = (v) => (isObj(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const address = (v) => (/^(https?|local):\/\//i.test(v || '') ? String(v) : '');
const cleanImage = (im) => ({ ...im, url: address(im.url), thumbUrl: address(im.thumbUrl), sourceUrl: address(im.sourceUrl) });
const cleanImages = (v) => list(v).map(cleanImage).filter((im) => im.url);

/** Open a file made by buildTransfer. Only the header is read here. Throws with a message meant for the user. */
export async function readTransfer(file) {
  const [magic, version, size] = (await file.slice(0, FIRST_LINE).text()).trim().split(' ');
  if (magic !== MAGIC) {
    const friend = (await file.slice(0, 200).text()).includes('comiket-shinagaki-share');
    throw new Error(friend ? '친구에게 보내는 공유 파일입니다. [같이 가기]에서 불러와 주세요.' : '전체 데이터 파일(.shinagaki)이 아닙니다.');
  }
  if (Number(version) > VERSION) throw new Error('더 새로운 버전에서 만든 파일입니다. 프로그램을 업데이트해 주세요.');
  let offset = FIRST_LINE + Number(size);
  let head;
  try {
    head = JSON.parse(await file.slice(FIRST_LINE, offset).text());
  } catch {
    throw new Error('파일이 끝까지 저장되지 않았습니다. 드라이브에 올리거나 내려받는 일이 끝났는지 확인해 주세요.');
  }
  const images = list(head.images)
    .map(({ key, type, size: bytes }) => {
      const at = offset;
      offset += Number(bytes) || 0;
      return { key: address(key), type, read: () => file.slice(at, at + bytes, type) };
    })
    .filter((im) => im.key && IMAGE_TYPE.test(im.type));
  if (offset > file.size) throw new Error('파일이 끝까지 저장되지 않았습니다. 드라이브에 올리거나 내려받는 일이 끝났는지 확인해 주세요.');

  const team = obj(head.team);
  return {
    eventCode: typeof head.eventCode === 'string' ? head.eventCode.trim() : '',
    eventTitle: typeof head.eventTitle === 'string' ? head.eventTitle : '',
    booths: list(head.booths)
      .filter((b) => b.id)
      .map((b) => ({
        ...b,
        id: String(b.id),
        circleUrl: address(b.circleUrl),
        circleCutUrl: address(b.circleCutUrl),
        images: cleanImages(b.images),
        filtered: cleanImages(b.filtered),
        items: list(b.items),
        goods: list(b.goods).map((g) => ({ ...g, cover: address(g.cover) }))
      })),
    plans: obj(head.plans),
    prefs: obj(head.prefs),
    team: {
      me: { id: String(team.me?.id || ''), name: String(team.me?.name || '') },
      members: list(team.members).filter((m) => m.id && isObj(m.picks)),
      booths: Object.fromEntries(
        Object.entries(obj(team.booths)).map(([id, b]) => [
          id,
          { ...b, circleUrl: address(b.circleUrl), images: list(b.images).map((im) => ({ ...im, key: address(im.key), sourceUrl: address(im.sourceUrl) })).filter((im) => im.key) }
        ])
      )
    },
    images
  };
}

// ---------- merging ----------
// The same person changes both sides (infos on the PC, circles and visits on the phone), so the two
// are joined booth by booth, and where both changed the same thing the later change stays.

const later = (a, b) => ((a?.updatedAt || 0) > (b?.updatedAt || 0) ? a : b);
const join = (a, b) => [...new Set([...(a || []), ...(b || [])])];

function mergeBooth(mine, theirs) {
  const now = later(mine, theirs);
  const old = now === mine ? theirs : mine;
  const before = new Map((old.images || []).map((im) => [im.url, im]));
  const gone = new Set((now.filtered || []).map((im) => im.url));
  const have = new Set((now.images || []).map((im) => im.url));
  const images = [
    ...(now.images || []).map((im) => {
      const was = before.get(im.url);
      if (!was) return im;
      // Adopting on one device must not be lost because something else changed later on the other
      const keep = !im.decided && (was.decided || was.approved === true) ? { approved: was.approved, decided: was.decided } : {};
      return { ...im, ...keep, thumbUrl: im.thumbUrl || was.thumbUrl || '' };
    }),
    ...(old.images || []).filter((im) => !have.has(im.url) && !gone.has(im.url))
  ];
  const booth = {
    ...old,
    ...now,
    images,
    items: now.items?.length ? now.items : old.items || [],
    goods: now.goods?.length ? now.goods : old.goods || [],
    memo: now.memo || old.memo || '',
    links: { x: join(now.links?.x, old.links?.x), pixiv: join(now.links?.pixiv, old.links?.pixiv), other: join(now.links?.other, old.links?.other) },
    visited: Boolean(now.visited || old.visited)
  };
  if (images.length !== (now.images || []).length || hasAdopted(booth) !== hasAdopted(now)) {
    booth.status = boothStatus(booth);
    booth.needsPrompt = booth.status === 'missing' || booth.status === 'candidate';
  }
  return booth;
}

function mergePrefs(mine, theirs) {
  const out = { ...theirs, ...mine };
  if ((theirs.routeAt || 0) >= (mine.routeAt || 0)) {
    for (const k of ['zoneOrder', 'reversed', 'routes', 'routeAt']) if (theirs[k] !== undefined) out[k] = theirs[k];
  }
  out.split = { ...theirs.split };
  for (const [day, d] of Object.entries(mine.split || {})) out.split[day] = out.split[day] ? later(d, out.split[day]) : d;
  out.done = { ...theirs.done };
  for (const [who, ids] of Object.entries(mine.done || {})) {
    out.done[who] = { ...out.done[who] };
    for (const [id, on] of Object.entries(ids)) out.done[who][id] = on || Boolean(out.done[who][id]);
  }
  return out;
}

/** The devices got separate ids before they first met: keep the one in the file. */
function renamePerson(prefs, from, to) {
  if (!from || !to || from === to) return;
  if (prefs.person === from) prefs.person = to;
  for (const d of Object.values(prefs.split || {})) {
    if (d.attend) d.attend = d.attend.map((id) => (id === from ? to : id));
    if (d.role?.[from]) d.role = { ...d.role, [to]: d.role[from] };
    for (const [booth, who] of Object.entries(d.who || {})) if (who === from) d.who[booth] = to;
  }
  if (prefs.done?.[from]) prefs.done[to] = { ...prefs.done[from], ...prefs.done[to] };
}

const asDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('파일을 읽지 못했습니다. 다시 골라 주세요.'));
    r.readAsDataURL(blob);
  });

/** Join a file read by readTransfer with what is on this device. Returns { booths, added, images }. */
export async function mergeTransfer(data, onProgress = () => {}) {
  const [booths, plans, prefs, team] = await Promise.all([getAllBooths(), getAllPlans(), getPlannerPrefs(), getTeam()]);

  // Pictures first: if the storage runs out, nothing else has been changed yet.
  let images = 0;
  for (const [i, im] of data.images.entries()) {
    onProgress(i + 1, data.images.length);
    if (await hasCachedImage(im.key)) continue;
    try {
      await putCachedImage(im.key, await asDataUrl(im.read()), im.type);
    } catch (err) {
      if (err?.name === 'QuotaExceededError') throw new Error('저장 공간이 부족해 이미지를 모두 담지 못했습니다. 공간을 비운 뒤 같은 파일을 다시 불러오면 이어서 담습니다.');
      throw err;
    }
    images++;
  }

  const mine = new Map(booths.map((b) => [String(b.id), b]));
  await putManyBooths(data.booths.map((b) => (mine.has(b.id) ? mergeBooth(mine.get(b.id), b) : b)), { keepTime: true });
  for (const [id, plan] of Object.entries(data.plans)) {
    if (isObj(plan) && (!plans[id] || later(plans[id], plan) === plan)) await savePlan(id, { ...plan, marks: obj(plan.marks) });
  }

  const me = { id: data.team.me.id || team.me.id, name: data.team.me.name || team.me.name };
  renamePerson(prefs, team.me.id, me.id);
  await savePlannerPrefs(mergePrefs(prefs, data.prefs));
  const members = new Map(data.team.members.map((m) => [m.id, m]));
  for (const m of team.members) members.set(m.id, members.has(m.id) ? later(m, members.get(m.id)) : m);
  members.delete(me.id);
  await saveTeam({ me, members: [...members.values()], booths: { ...team.booths, ...data.team.booths } });
  await saveSettings({ ...(data.eventCode ? { eventCode: data.eventCode } : {}), ...(data.eventTitle ? { eventTitle: data.eventTitle } : {}) });
  return { booths: data.booths.length, added: data.booths.filter((b) => !mine.has(b.id)).length, images };
}
