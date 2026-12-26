// Decides whether a collected image is a booth info sheet (お品書き).
//
// 1. The title decides what is collected: authors post their sheet as お品書き/おしながき or with the
//    event code (C109), so a post without either is not looked at.
// 2. The layout only removes what does not belong inside such a post: covers, sample pages, icons.
// 3. On X there is no title and the words are often only in the picture, so there a recent post
//    without either can still pass on its layout alone, with a much higher bar.

/** Raise when the rules change, so images judged by older rules are judged again. */
export const FILTER_VERSION = 2;

// 作品書き下ろし / 商品書... contain 品書 without meaning a sheet
const SHEET = /(?<![作商製])品書|おしながき|しながき|シナガキ|頒布物?(?:一覧|リスト)|shinagaki|시나가키|품목표|가격표/i;
// "the sheet comes later" / "the sheet is in another post": the attached image is probably something else
const SHEET_ELSEWHERE =
  /(?:品書き?|しながき|shinagaki)[^。\n!！]{0,14}(?:後日|近日|のち?ほど|後ほど|準備中|作成中|制作中|製作中|まだ|未定|追って|お待ち|間に合|リプ|ツリー|固定|引用|リンク|プロフ)/i;
const NOT_A_SHEET =
  /サンプル|sample|試し読み|本文|表紙|カバー|進捗|ラフ|下書き|線画|落書き|らくがき|rkgk|\bwip\b|skeb|コミッション|commission|アイコン|ヘッダー|サークルカット|ファンアート|fan\s?art|漫画|マンガ|まんが|当選|落選/i;
// Words of someone selling at the event, though the sheet itself is not named
const SELLING =
  /新刊|既刊|頒布|スペース|搬入|委託|コミケ|コミックマーケット|[冬夏]コミ|[1-4]日目|[東西南]\s?\d?\s?(?:ホール)?\s?["“]?[ぁ-んァ-ヶA-Za-z]["”]?\s?[-‐–]?\s?\d{2}/i;
const OTHER_EVENT =
  /コミティア|comitia|例大祭|紅楼夢|comic\s?1(?!\d)|砲雷撃戦|歌姫庭園|ボーマス|文学フリマ|技術書典|サンクリ|コミックシティ|スパコミ|comic\s?city|j\.?\s?garden|webコミ|エアコミケ|(?<![a-z0-9])cf\s?\d{2,3}|(?<![a-z0-9])m3[-\s]\d{4}/i;
const COMIKET = /コミケ|コミックマーケット|冬コミ|夏コミ|comiket|코미케/i;
const COMIKET_NO =
  /(?:(?<![a-z0-9])c|コミケット?|コミックマーケット|[冬夏]コミ|comiket|코미케)\s?(\d{2,3})(?!\d)/gi;

const DAY_MS = 24 * 60 * 60 * 1000;
const clean = (s) => String(s || '').normalize('NFKC');

function comiketNumbers(text) {
  return [...text.matchAll(COMIKET_NO)].map((m) => Number(m[1])).filter((n) => n >= 70 && n < 200);
}

/** 'C109' -> 109, or null when the event is not a Comiket. */
export function comiketNumber(eventCode) {
  const m = clean(eventCode).trim().match(/^c\s?(\d{2,3})$/i);
  return m ? Number(m[1]) : null;
}

/**
 * Judge a post by its words. `title` is the post's own title (or the tweet text), `body` the longer
 * description. Returns { ok, level, thisEvent, reason }; level is
 *   'sheet'     the post says it is the sheet
 *   'mention'   the sheet is mentioned, but announced for later, in another post or only in the body
 *   'event'     only the event code matches
 *   'look'      no word matches; only with `imagesDecide`, and the picture has to prove itself
 */
export function readTitle({ title = '', body = '', tags = [], eventCode = '', postedAt = null, recencyDays = 60, imagesDecide = false }) {
  const head = clean([title, ...(tags || [])].join(' '));
  const all = `${head} ${clean(body)}`;
  const no = comiketNumber(eventCode);
  const code = clean(eventCode).trim().toLowerCase();
  const numbers = comiketNumbers(all);
  const isThisEvent = no ? numbers.includes(no) : Boolean(code) && all.toLowerCase().includes(code);
  const inHead = SHEET.test(head);

  const ts = typeof postedAt === 'number' ? postedAt : Date.parse(postedAt || '');
  const isOld = !Number.isNaN(ts) && Date.now() - ts > recencyDays * DAY_MS;

  if (!inHead && !SHEET.test(all) && !isThisEvent) {
    if (imagesDecide && !Number.isNaN(ts) && !isOld && !numbers.length && !OTHER_EVENT.test(all) && !NOT_A_SHEET.test(all)) {
      return { ok: true, level: 'look', thisEvent: false, plain: SELLING.test(all), reason: '글에는 표기가 없지만 인포 양식' };
    }
    return { ok: false, level: null, reason: `제목에 お品書き${code ? `·${eventCode.trim()}` : ''} 표기 없음` };
  }
  if (!isThisEvent) {
    // A sheet without this event's code: make sure it is not for another event
    const other = no ? numbers.filter((n) => n < no) : [];
    if (other.length && !numbers.some((n) => n > no)) {
      return { ok: false, level: null, reason: `다른 행사(C${Math.max(...other)})` };
    }
    const event = all.match(OTHER_EVENT);
    if (event && !COMIKET.test(all.replace(/エアコミケ/g, ''))) {
      return { ok: false, level: null, reason: `다른 행사(${event[0]})` };
    }
    if (isOld) {
      return { ok: false, level: null, reason: `오래된 글(${Math.round((Date.now() - ts) / DAY_MS)}일 전)` };
    }
  }
  if (inHead) {
    const elsewhere = SHEET_ELSEWHERE.test(clean(title));
    return { ok: true, level: elsewhere ? 'mention' : 'sheet', thisEvent: isThisEvent, reason: elsewhere ? '제목에 お品書き 언급' : '제목에 お品書き' };
  }
  if (SHEET.test(all)) return { ok: true, level: 'mention', thisEvent: isThisEvent, reason: '설명에 お品書き 언급' };
  return { ok: true, level: 'event', thisEvent: true, plain: !NOT_A_SHEET.test(clean(title)), reason: `제목에 ${eventCode.trim()}` };
}

/** Order to open posts in. Once one is adopted, posts that rank lower only bring covers and samples. */
export const verdictRank = (v) => (v.level === 'sheet' ? (v.thisEvent ? 0 : 1) : { mention: 2, event: 3, look: 4 }[v.level]);

/* ---------- layout ---------- */

const LONG_SIDE = 512;
export const analysisSize = (w, h) => {
  const s = Math.min(1, LONG_SIDE / Math.max(w, h));
  return [Math.max(8, Math.round(w * s)), Math.max(8, Math.round(h * s))];
};

function transpose(L, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = L[y * w + x];
  return out;
}

function halve(L, w, h) {
  const W = w >> 1;
  const H = h >> 1;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 2 * y * w + 2 * x;
      out[y * W + x] = (L[i] + L[i + 1] + L[i + w] + L[i + w + 1]) >> 2;
    }
  }
  return out;
}

/** Boxes that look like a line of text: many strokes side by side, filling a long low rectangle. */
function textLines(L, w, h) {
  const gap = 9;
  const edge = new Uint8Array(w * h);
  const smear = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -99;
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (Math.abs(L[i + 1] - L[i - 1]) <= 42) continue;
      edge[i] = 1;
      smear[i] = 1;
      if (x - last <= gap) for (let k = last; k < x; k++) smear[y * w + k] = 1;
      last = x;
    }
  }
  const seen = new Uint8Array(w * h);
  const stack = [];
  const boxes = [];
  for (let p = 0; p < w * h; p++) {
    if (!smear[p] || seen[p]) continue;
    seen[p] = 1;
    stack.push(p);
    let [x0, x1, y0, y1, area, ink] = [w, 0, h, 0, 0, 0];
    while (stack.length) {
      const q = stack.pop();
      const x = q % w;
      const y = (q / w) | 0;
      area++;
      ink += edge[q];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && smear[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (x < w - 1 && smear[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (y > 0 && smear[q - w] && !seen[q - w]) { seen[q - w] = 1; stack.push(q - w); }
      if (y < h - 1 && smear[q + w] && !seen[q + w]) { seen[q + w] = 1; stack.push(q + w); }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bh < 4 || bh > 40 || bw < 16 || bw < bh * 2) continue;
    const box = bw * bh;
    if (area / box < 0.6 || ink / box < 0.16 || ink / box > 0.75) continue;
    boxes.push({ x: x0, y: y0, w: bw, h: bh });
  }
  return boxes;
}

const coverage = (boxes, w, h) => boxes.reduce((s, b) => s + b.w * b.h, 0) / (w * h);

/** Share of a 6x6 grid that holds text: a sheet has text all over, a cover only a title. */
function spread(boxes, w, h, step) {
  const cells = new Set();
  for (const b of boxes) {
    for (let x = b.x; x < b.x + b.w; x += step) cells.add((((x / w) * 6) | 0) + 10 * (((b.y / h) * 6) | 0));
  }
  return cells.size / 36;
}

/** Share of rows holding a long straight edge (item frames, dividers). */
function ruledRows(L, w, h) {
  let rows = 0;
  for (let y = 1; y < h - 1; y++) {
    let run = 0;
    let best = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      run = Math.abs(L[i + w] - L[i - w]) > 22 ? run + 1 : 0;
      if (run > best) best = run;
    }
    if (best > w * 0.14) rows++;
  }
  return rows / h;
}

// Logistic model fitted on 1,389 labelled images (421 sheets; covers, illustrations, icons, manga
// pages, goods photos, sketches, circle cuts). Order follows layoutFeatures().
const BIAS = -2.3575;
const WEIGHTS = [
  0.416, 7.9515, 0.3907, -1.7305, 4.5563, -2.2904, 6.2267, 6.3581, 2.2366, 0.3091, -3.9335,
  0.4019, 3.5415, 0.0114, -2.3573, 0.9565, -0.6566, 0.7829, -7.4759, -0.1472
];

/** A page of running text: small lines, each across most of the page (a column, when vertical). */
const PROSE_LINES = 8; // of 421 sheets none had more than 5
const isProse = (across, down, w, h) =>
  across.filter((b) => b.w > w * 0.5 && b.h <= 12).length >= PROSE_LINES ||
  down.filter((b) => b.w > h * 0.3 && b.h <= 12).length >= PROSE_LINES;

function layoutFeatures(rgba, w, h) {
  const n = w * h;
  const L = new Uint8Array(n);
  let [sat, white, coloured] = [0, 0, 0];
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = rgba[j];
    const g = rgba[j + 1];
    const b = rgba[j + 2];
    L[i] = (r * 77 + g * 150 + b * 29) >> 8;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    sat += max - min;
    if (min > 235) white++;
    if (max - min > 40) coloured++;
  }
  let [flat, blocks] = [0, 0];
  for (let y = 0; y + 8 <= h; y += 8) {
    for (let x = 0; x + 8 <= w; x += 8) {
      let [min, max] = [255, 0];
      for (let k = 0; k < 8; k++) {
        for (let m = 0; m < 8; m++) {
          const v = L[(y + k) * w + x + m];
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      blocks++;
      if (max - min < 14) flat++;
    }
  }
  const T = transpose(L, w, h);
  const across = textLines(L, w, h);
  const down = textLines(T, h, w);
  // Half size, for headings and prices in large type
  const [w2, h2] = [w >> 1, h >> 1];
  const L2 = halve(L, w, h);
  const bigAcross = textLines(L2, w2, h2);
  const bigDown = textLines(transpose(L2, w2, h2), h2, w2);
  const rows = Math.sqrt(ruledRows(L, w, h));
  const down20 = Math.sqrt(Math.min(down.length, 20));
  const mono = coloured / n < 0.05 ? 1 : 0;
  const features = [
    Math.sqrt(Math.min(across.length, 30)),
    Math.sqrt(coverage(across, w, h)),
    down20,
    Math.sqrt(coverage(down, w, h)),
    spread(across, w, h, 8),
    flat / blocks,
    rows,
    Math.sqrt(ruledRows(T, h, w)),
    sat / n / 255,
    white / n,
    Math.min(w / h, h / w),
    Math.sqrt(Math.min(bigAcross.length, 20)),
    Math.sqrt(coverage(bigAcross, w2, h2)),
    Math.sqrt(Math.min(bigDown.length, 20)),
    Math.sqrt(coverage(bigDown, w2, h2)),
    spread(bigAcross, w2, h2, 4),
    mono,
    Math.sqrt(coloured / n),
    mono * rows, // black and white with frames: manga pages
    mono * down20
  ];
  return { features, prose: isProse(across, down, w, h) };
}

/**
 * fit: 0..1, how much the picture is laid out like a sheet (lines of text and frames all over it).
 * prose: a page of running text, which also has text all over but is a book page.
 */
export function readLayout(rgba, w, h) {
  const { features, prose } = layoutFeatures(rgba, w, h);
  const s = features.reduce((sum, v, i) => sum + v * WEIGHTS[i], BIAS);
  return { fit: 1 / (1 + Math.exp(-s)), prose };
}

/* ---------- verdict per image ---------- */

// The clearer the title, the less the layout has to prove. [keep, adopt without asking]
const LIMITS = {
  sheet: [0.25, 0.25],
  mention: [0.3, 0.6],
  event: [0.3, 0.7],
  sample: [0.6, Infinity], // C109 + サンプル, 表紙, 漫画...: never adopted without asking
  look: [0.6, 0.9], // nothing but selling words
  lookOnly: [0.8, Infinity] // no words at all: could be any poster or price list
};
const limitsFor = ({ level, plain }) => LIMITS[level === 'event' && !plain ? 'sample' : level === 'look' && !plain ? 'lookOnly' : level];

/**
 * Judge the images of one post. Each look is { fit, prose, width, height } or null when the image
 * could not be opened. Returns [{ keep, approve, reason }] in the same order.
 */
export function judgeImages(verdict, looks, { checkLayout = true } = {}) {
  const isSheet = verdict.level === 'sheet';
  const [keepAt, approveAt] = limitsFor(verdict);
  const no = (reason) => ({ keep: false, approve: false, reason });
  const yes = (approve) => ({ keep: true, approve, reason: verdict.reason });

  const ruledOut = looks.map((look) => {
    if (!look) return null;
    const [short, long] = [Math.min(look.width, look.height), Math.max(look.width, look.height)];
    if (short < 200 || long < 300) return `작은 이미지(${look.width}×${look.height})`;
    if (long / short > 3.4) return '띠 모양 배너';
    return checkLayout && look.prose ? '본문 페이지' : null;
  });
  let best = -1;
  looks.forEach((look, k) => {
    if (look && !ruledOut[k] && (best < 0 || look.fit > looks[best].fit)) best = k;
  });
  // Next to an unmistakable sheet, half-likely pictures are its covers and goods photos
  const bar = Math.max(keepAt, best >= 0 && looks[best].fit >= 0.9 ? 0.5 : 0);

  return looks.map((look, k) => {
    if (ruledOut[k]) return no(ruledOut[k]);
    if (verdict.level === 'look' && (!look || !checkLayout)) return no(verdict.reason);
    if (!look || !checkLayout) return yes(isSheet);
    // The title says this post is the sheet, so its most likely picture stays whatever it looks like
    if (isSheet && k === best) return yes(look.fit >= 0.12);
    if (look.fit < bar) return no('품목·가격 글이 없는 그림');
    return yes(look.fit >= approveAt);
  });
}
