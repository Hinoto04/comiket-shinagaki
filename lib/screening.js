// Puts collected images through the info filter and files them on the booth:
// booth.images   — info sheets (adopted, or candidates to look at)
// booth.filtered — what the filter took out, with the reason, so a wrong call can be undone
import { FILTER_VERSION, judgeImages, readTitle } from './info-filter.js';
import { inspectImage } from './image-fetcher.js';

const MAX_FILTERED = 60;

/** Changes whenever the same image could be judged differently. */
export const ruleKey = (settings) =>
  [FILTER_VERSION, (settings.eventCode || '').trim().toUpperCase(), settings.filter?.checkLayout === false ? 0 : 1].join(':');

export function titleVerdict(post, settings) {
  return readTitle({
    ...post,
    eventCode: settings.eventCode || '',
    recencyDays: settings.pixiv?.recencyDays ?? 60,
    imagesDecide: post.source === 'x' && settings.filter?.checkLayout !== false
  });
}

export const hasAdopted = (booth) => (booth.images || []).some((i) => i.approved === true);

export function boothStatus(booth) {
  const images = booth.images || [];
  if (hasAdopted(booth)) return 'found';
  if ((booth.items || []).length > 0) return 'manual';
  return images.length > 0 ? 'candidate' : 'missing';
}

/** circle.ms picture addresses that stop working after an hour or two. */
export const isSignedUrl = (url) => /^https:\/\/[^?]+\?(?:.*&)?sig=/.test(url || '');

const SITE_PART = /\.circle\.ms\/(?:common|assets)\/|\.blob\.core\.windows\.net\/bunner\/|\/Spa\/CachedImage\/\d+\/[12]\//i;

/**
 * Take away pictures of circle.ms pages that older versions listed although they are no candidates:
 * covers of registered items (their addresses have expired), buttons, adverts and circle cuts.
 */
export function dropSiteParts(booth, markedUrls = new Set()) {
  const junk = (im) =>
    /^circle\.ms/.test(im.source || '') && !im.decided && im.approved !== true && !markedUrls.has(im.url) && (isSignedUrl(im.url) || SITE_PART.test(im.url));
  const before = (booth.images || []).length;
  booth.images = (booth.images || []).filter((im) => !junk(im));
  booth.filtered = (booth.filtered || []).filter((im) => !junk(im));
  if (booth.images.length === before) return;
  booth.status = boothStatus(booth);
  booth.needsPrompt = booth.status === 'missing' || booth.status === 'candidate';
}

function sortImages(images) {
  images.sort(
    (a, b) => Number(b.approved === true) - Number(a.approved === true) || (b.fit ?? 1) - (a.fit ?? 1)
  );
}

function drop(booth, image, reason, rule) {
  const { cachedDataUrl, ...rest } = image;
  booth.filtered = [{ ...rest, approved: false, reason, rule }, ...(booth.filtered || []).filter((f) => f.url !== image.url)]
    .slice(0, MAX_FILTERED);
}

async function look(images, checkLayout) {
  if (!checkLayout) return images.map(() => null);
  return Promise.all(images.map((im) => inspectImage(im)));
}

function stamp(image, result, seen, rule) {
  const out = { ...image, reasons: [result.reason], confidence: result.approve ? 'high' : 'medium', approved: result.approve, rule };
  delete out.reason;
  if (seen) out.fit = Math.round(seen.fit * 100) / 100;
  return out;
}

/**
 * Judge the images of one post and file them on the booth. Images already on the booth are left as
 * they are. Returns { kept, adopted, dropped }, counting the ones already there. Pictures from posts
 * without any matching word are not listed when dropped: that would be the author's whole timeline.
 * With adopt: false everything stays a candidate for the user to decide.
 */
export async function screenPost(booth, images, verdict, settings, { limit = Infinity, adopt = true } = {}) {
  booth.images = Array.isArray(booth.images) ? booth.images : [];
  const rule = ruleKey(settings);
  const checkLayout = settings.filter?.checkLayout !== false;
  const have = new Map(booth.images.map((i) => [i.url, i]));
  const gone = new Set((booth.filtered || []).filter((f) => f.rule === rule).map((f) => f.url));
  const known = images.filter((i) => have.has(i.url));
  const fresh = images.filter((i) => i.url && !have.has(i.url) && !gone.has(i.url));
  const count = { kept: known.length, adopted: known.filter((i) => have.get(i.url).approved === true).length, dropped: 0 };
  if (!fresh.length) return count;

  if (!verdict.ok) {
    for (const im of fresh) drop(booth, im, verdict.reason, rule);
    count.dropped = fresh.length;
    return count;
  }

  const seen = await look(fresh, checkLayout);
  const results = judgeImages(verdict, seen, { checkLayout }).map((r) => (adopt ? r : { ...r, approve: false }));
  const quiet = verdict.level === 'look';
  const kept = [];
  fresh.forEach((im, i) => {
    if (results[i].keep) {
      kept.push(stamp(im, results[i], seen[i], rule));
      return;
    }
    if (quiet) return;
    drop(booth, seen[i] ? { ...im, fit: Math.round(seen[i].fit * 100) / 100 } : im, results[i].reason, rule);
    count.dropped++;
  });
  sortImages(kept);
  const room = Math.max(0, limit);
  for (const im of kept.slice(0, room)) {
    booth.images.push(im);
    booth.filtered = (booth.filtered || []).filter((f) => f.url !== im.url);
    count.kept++;
    if (im.approved) count.adopted++;
  }
  for (const im of kept.slice(room)) {
    drop(booth, im, '이미지 수 제한을 넘음', rule);
    count.dropped++;
  }
  sortImages(booth.images);
  return count;
}

/** The words an already stored image came with. */
function storedVerdict(im, settings) {
  const tags = im.tags || (im.reasons || []);
  const post = { postedAt: im.postedAt || null };
  if (im.source === 'x') return titleVerdict({ ...post, source: 'x', title: im.caption || '' }, settings);
  if (im.source === 'pixiv') {
    return titleVerdict({ ...post, title: String(im.title || '').replace(/ \(\d+\/\d+\)$/, ''), body: im.caption, tags }, settings);
  }
  if (im.labelled || im.confidence === 'high') return { ok: true, level: 'sheet', reason: '제목에 お品書き' };
  return titleVerdict({ ...post, title: im.title || '' }, settings);
}

/**
 * Judge what is already on the booth again. Left alone: images added by hand, images the user
 * adopted or rejected themselves, and images with circles drawn on them.
 * Returns { removed, restored }.
 */
export async function refilterBooth(booth, settings, markedUrls = new Set()) {
  dropSiteParts(booth, markedUrls);
  const rule = ruleKey(settings);
  const checkLayout = settings.filter?.checkLayout !== false;
  const images = booth.images;
  // Before `decided` was recorded, automatic adoption always came with confidence 'high'
  const users = (im) =>
    im.source === 'manual' || im.decided || markedUrls.has(im.url) || (im.approved === true && im.confidence !== 'high');
  const todo = [
    ...images.filter((im) => im.rule !== rule && !users(im)).map((im) => ({ im, was: 'kept' })),
    ...(booth.filtered || []).filter((im) => im.rule !== rule).map((im) => ({ im, was: 'filtered' }))
  ];
  const result = { removed: 0, restored: 0 };
  if (!todo.length) return result;

  const posts = new Map();
  for (const t of todo) {
    const key = t.im.source === 'circle.ms' ? t.im.url : `${t.im.source} ${t.im.sourceUrl || t.im.url}`;
    if (!posts.has(key)) posts.set(key, []);
    posts.get(key).push(t);
  }

  for (const post of posts.values()) {
    const verdict = storedVerdict(post[0].im, settings);
    if (!verdict.ok) {
      for (const { im, was } of post) {
        drop(booth, im, verdict.reason, rule);
        if (was === 'kept') result.removed++;
      }
      continue;
    }
    const seen = await look(post.map((t) => t.im), checkLayout);
    judgeImages(verdict, seen, { checkLayout }).forEach((r, i) => {
      const { im, was } = post[i];
      const fit = seen[i] ? Math.round(seen[i].fit * 100) / 100 : im.fit;
      if (!r.keep) {
        drop(booth, { ...im, fit }, r.reason, rule);
        if (was === 'kept') result.removed++;
      } else if (was === 'kept') {
        // Judging again never changes what the user sees as adopted or not
        Object.assign(im, { rule, fit });
      } else {
        booth.filtered = booth.filtered.filter((f) => f.url !== im.url);
        images.push({ ...stamp(im, r, seen[i], rule), tags: im.tags || im.reasons });
        result.restored++;
      }
    });
  }
  const out = new Set((booth.filtered || []).map((f) => f.url));
  booth.images = images.filter((im) => !out.has(im.url));
  sortImages(booth.images);
  if (result.removed || result.restored) {
    booth.status = boothStatus(booth);
    booth.needsPrompt = booth.status === 'missing' || booth.status === 'candidate';
  }
  return result;
}
