// Pixiv ajax client for finding shinagaki (お品書き) artworks from user profile or direct artwork URLs
import { sleep, jitter } from './constants.js';
import { extractPixivUserId, extractPixivArtworkId } from './scoring.js';
import { titleVerdict } from './screening.js';
import { verdictRank } from './info-filter.js';

async function fetchPixivJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    if (res.status === 429) {
      const err = new Error('pixiv 요청 제한(429)이 감지되었습니다.');
      err.code = 'RATE_LIMIT';
      throw err;
    }
    if (!res.ok) {
      const err = new Error(`pixiv HTTP ${res.status}`);
      err.code = `HTTP_${res.status}`;
      throw err;
    }
    const json = await res.json();
    if (json.error) {
      throw new Error(json.message || 'pixiv API error');
    }
    return json.body;
  } finally {
    clearTimeout(timer);
  }
}

/** Titles and tags of a user's newest works, read in one request instead of one per work. */
async function listRecentWorks(uid, count) {
  const profile = await fetchPixivJson(`https://www.pixiv.net/ajax/user/${uid}/profile/all`);
  const ids = [...Object.keys(profile?.illusts || {}), ...Object.keys(profile?.manga || {})]
    .filter((id) => /^\d+$/.test(id))
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, count);
  const works = [];
  for (let i = 0; i < ids.length; i += 48) {
    const query = ids.slice(i, i + 48).map((id) => `ids%5B%5D=${id}`).join('&');
    const body = await fetchPixivJson(
      `https://www.pixiv.net/ajax/user/${uid}/profile/illusts?${query}&work_category=illustManga&is_first_page=0`
    );
    for (const w of Object.values(body?.works || {})) {
      if (w?.id) works.push({ id: String(w.id), title: w.title || '', tags: w.tags || [], postedAt: w.createDate || null });
    }
  }
  return works;
}

/** The author's own link to X and a few of their pictures, for recognising the same author elsewhere. */
export async function readAuthorProfile(uid) {
  const user = await fetchPixivJson(`https://www.pixiv.net/ajax/user/${uid}?full=1`);
  return { xUrl: user?.social?.twitter?.url || '', avatar: user?.imageBig || user?.image || '' };
}

async function readWork(id) {
  const d = await fetchPixivJson(`https://www.pixiv.net/ajax/illust/${id}`);
  return {
    id: String(id),
    title: d?.title || '',
    tags: (d?.tags?.tags || []).map((t) => t.tag).filter(Boolean),
    description: stripHtml(d?.description || ''),
    postedAt: d?.uploadDate || d?.createDate || null,
    pageCount: Number(d?.pageCount || 1),
    isR18: Boolean(d?.xRestrict && d.xRestrict > 0),
    urls: d?.urls || {}
  };
}

const MAX_WORKS_OPENED = 5;

/**
 * Look for info sheets among a booth's pixiv links (user profile and/or direct artwork links).
 * Works are picked by title and tags; `screen(images, verdict, { limit })` files the images on the booth.
 * Returns { status: 'found'|'candidate'|'missing'|'skipped', kept, detail }
 */
export async function collectFromPixiv(booth, settings, screen, onLog = () => {}) {
  const pixivLinks = booth.links?.pixiv || [];
  if (pixivLinks.length === 0) return { kept: 0, status: 'skipped', detail: 'pixiv 링크 없음' };

  const opts = settings.pixiv || {};
  const maxPages = opts.maxPagesPerWork ?? 4;
  const delayMs = opts.delayMs ?? 750;
  const preferOriginal = Boolean(opts.preferOriginal);
  const recentAfter = Date.now() - (opts.recencyDays ?? 60) * 24 * 60 * 60 * 1000;

  const works = new Map();
  const opened = new Map();
  const open = async (id) => {
    if (opened.has(id)) return opened.get(id);
    let work = null;
    try {
      work = await readWork(id);
    } catch (err) {
      if (err.code === 'RATE_LIMIT') throw err;
      onLog('warn', `[pixiv] 작품 조회 실패 (id=${id}): ${err.message}`, booth.id);
    }
    opened.set(id, work);
    await sleep(jitter(delayMs));
    return work;
  };

  for (const uid of new Set(pixivLinks.map(extractPixivUserId).filter(Boolean))) {
    try {
      for (const w of await listRecentWorks(uid, opts.titleScanWorks ?? 48)) works.set(w.id, w);
      await sleep(jitter(delayMs));
    } catch (err) {
      if (err.code === 'RATE_LIMIT') throw err;
      onLog('warn', `[pixiv] 작품 목록 조회 실패 (${booth.circleName}, uid=${uid}): ${err.message}`, booth.id);
    }
  }
  for (const id of new Set(pixivLinks.map(extractPixivArtworkId).filter(Boolean))) {
    const work = works.has(id) ? null : await open(id);
    if (work) works.set(id, work);
  }
  if (works.size === 0) return { kept: 0, status: 'missing', detail: '조회 가능한 pixiv 작품 없음' };

  const newest = [...works.values()].sort((a, b) => Number(b.id) - Number(a.id));
  const judge = (w) => titleVerdict({ title: w.title, tags: w.tags, body: w.description, postedAt: w.postedAt }, settings);
  let matches = newest.map((w) => ({ id: w.id, verdict: judge(w) })).filter((m) => m.verdict.ok);

  // Nothing in the titles: the event may be named only in the description of a new work
  if (matches.length === 0) {
    for (const w of newest.filter((n) => Date.parse(n.postedAt) > recentAfter).slice(0, 4)) {
      const work = await open(w.id);
      const verdict = work && judge(work);
      if (verdict?.ok) matches.push({ id: w.id, verdict });
    }
  }
  if (matches.length === 0) {
    return { kept: 0, status: 'missing', detail: `최근 ${works.size}개 작품 중 제목이 맞는 것 없음` };
  }
  matches = matches
    .sort((a, b) => verdictRank(a.verdict) - verdictRank(b.verdict))
    .slice(0, MAX_WORKS_OPENED);

  const total = { kept: 0, adopted: 0, dropped: 0 };
  let worksKept = 0;
  let adoptedRank = Infinity;
  for (const { id, verdict } of matches) {
    if (worksKept >= 2 || verdictRank(verdict) > adoptedRank) break;
    const work = await open(id);
    if (!work) continue;

    let pages = [];
    if (work.pageCount > 1) {
      try {
        const list = await fetchPixivJson(`https://www.pixiv.net/ajax/illust/${id}/pages`);
        pages = (Array.isArray(list) ? list : []).map((p, i) => ({ ...p, no: i + 1 }));
        // The sheet can sit behind sample pages, so look further when the title promises one
        const first = verdict.level === 'sheet' ? Math.max(maxPages, 10) : maxPages;
        pages = [...pages.slice(0, first), ...(verdict.level === 'sheet' ? pages.slice(first).slice(-2) : [])];
        await sleep(jitter(delayMs));
      } catch (err) {
        if (err.code === 'RATE_LIMIT') throw err;
        onLog('warn', `[pixiv] 멀티페이지 조회 실패 (id=${id}): ${err.message}`, booth.id);
      }
    }
    if (pages.length === 0) pages = [{ urls: work.urls }];

    const images = pages
      .map((p) => ({
        url: (preferOriginal ? p?.urls?.original || p?.urls?.regular : p?.urls?.regular || p?.urls?.original) || '',
        thumbUrl: p?.urls?.small || p?.urls?.regular || '',
        source: 'pixiv',
        sourceUrl: `https://www.pixiv.net/artworks/${id}`,
        title: p.no ? `${work.title} (${p.no}/${work.pageCount})` : work.title,
        caption: work.description.slice(0, 240),
        tags: work.tags.slice(0, 15),
        postedAt: work.postedAt,
        isR18: work.isR18
      }))
      .filter((im) => im.url);
    const r = await screen(images, verdict, { limit: maxPages });
    if (r.kept > 0) worksKept++;
    if (r.adopted > 0) adoptedRank = verdictRank(verdict);
    for (const k of Object.keys(total)) total[k] += r[k];
  }

  return {
    kept: total.kept,
    status: total.adopted ? 'found' : total.kept ? 'candidate' : 'missing',
    detail: `최근 ${works.size}개 작품 중 제목 일치 ${matches.length}건 / 인포 ${total.kept}장${total.dropped ? ` (거름 ${total.dropped}장)` : ''}`
  };
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
