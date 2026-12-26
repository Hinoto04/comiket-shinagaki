// Is an account found by name really this circle's? Authors write their booth number into their display
// name and link their other pages, and reuse the same drawings; any of these settles it.
import './venue-route.js';
import { extractCircleMsId, extractPixivUserId } from './scoring.js';
import { SAME_PICTURE, samePicture } from './image-match.js';
import { loadPicture } from './image-fetcher.js';

const nfkc = (s) => String(s || '').normalize('NFKC');

/** '東7【B34a】', '西2さ47a', 'ネ-43b' … in free text, compared with the booth's own place. */
export function mentionsSpace(text, booth) {
  const p = globalThis.ShinagakiVenue.parseSpace(booth.space, booth.hall);
  if (!p) return false;
  const latin = /[a-z]/i.test(p.block);
  const re = new RegExp(
    `(?:([東西南北])\\s?\\d{0,3}\\s?(?:ホール|地区|館|홀)?[\\s"“”「『【\\[(]*)?${p.block}["“”」』]?\\s?[-‐‑–—−ー]?\\s?0?${p.num}(?!\\d)\\s?(ab|a|b)?(?![a-z])`,
    'gi'
  );
  for (const [, area, side = ''] of nfkc(text).matchAll(re)) {
    if (area ? p.area && area !== p.area : latin) continue; // "A12" alone could be anything
    if (side && p.side && ![...side].some((c) => p.side.includes(c.toLowerCase()))) continue;
    return true;
  }
  return false;
}

const bare = (s) => nfkc(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Display names carry event notes and emoji, so containing the pen name is enough. */
export function sameName(shown, name) {
  const all = bare(shown);
  const first = bare(nfkc(shown).split(/[@/|【「(]/)[0]);
  // '작가명/ペンネーム' lists several names
  return [name, ...nfkc(name).split(/[/|()・,、]/)].map(bare).some((n) => {
    const least = /^[a-z0-9]*$/.test(n) ? 3 : 2;
    return n.length >= least ? all.includes(n) : n.length > 0 && first === n;
  });
}

/** Text that is the same whoever reads it. Returns the reason, or ''. */
export function textEvidence(booth, account) {
  if (mentionsSpace(`${account.name} ${account.bio}`, booth)) return '프로필에 같은 부스 위치';
  const pages = (account.links || []).join(' ');
  const uids = (booth.links?.pixiv || []).map(extractPixivUserId).filter(Boolean);
  if (uids.some((id) => new RegExp(`pixiv\\.net/(?:[a-z]+/)?users/${id}(?!\\d)`).test(pages))) return '프로필의 pixiv 주소가 같음';
  const circle = extractCircleMsId(booth.circleUrl);
  if (circle && new RegExp(`circle\\.ms/(?:Perma/)?Circle/${circle}(?!\\d)`, 'i').test(pages)) return '프로필의 circle.ms 주소가 같음';
  if ((account.posts || []).some((p) => mentionsSpace(p.text, booth))) return '글에 같은 부스 위치';
  return '';
}

/** known: pictures of the circle (circle cut, pixiv avatar…); shown: pictures of the account. */
export async function sharesPicture(known, shown) {
  const load = async (urls) => (await Promise.all([...new Set(urls.filter(Boolean))].map(loadPicture))).filter(Boolean);
  const [a, b] = await Promise.all([load(known), load(shown)]);
  for (const x of a) for (const y of b) if (samePicture(x, y) >= SAME_PICTURE) return true;
  return false;
}
