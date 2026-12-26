// Does one picture appear in another one, resized or cropped? Used to tell whether an account found by
// name belongs to the circle: authors reuse the same drawing as circle cut, avatar and post.
// It recognises the same drawing, not the same style.

const COARSE = 40; // long side while searching
const FINE = 160; // long side while confirming

/** Average down to w x h. */
function resize(src, w, h) {
  const out = new Float32Array(w * h);
  const [sx, sy] = [src.w / w, src.h / h];
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.floor(y * sy), Math.max(Math.floor(y * sy) + 1, Math.floor((y + 1) * sy))];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.floor(x * sx), Math.max(Math.floor(x * sx) + 1, Math.floor((x + 1) * sx))];
      let sum = 0;
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += src.L[Math.min(v, src.h - 1) * src.w + Math.min(u, src.w - 1)];
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { L: out, w, h };
}
const fitTo = (src, long) => {
  const k = long / Math.max(src.w, src.h);
  return resize(src, Math.max(4, Math.round(src.w * k)), Math.max(4, Math.round(src.h * k)));
};
function middle(src, share) {
  const [w, h] = [Math.round(src.w * share), Math.round(src.h * share)];
  const [x0, y0] = [(src.w - w) >> 1, (src.h - h) >> 1];
  const L = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) L[y * w + x] = src.L[(y + y0) * src.w + x + x0];
  return { L, w, h };
}

/** Correlation of a template with the area of `field` at (x, y); 1 = same picture. */
function correlate(t, field, x, y) {
  const n = t.w * t.h;
  let [st, sf, stt, sff, stf] = [0, 0, 0, 0, 0];
  for (let j = 0; j < t.h; j++) {
    let p = (y + j) * field.w + x;
    for (let i = j * t.w, end = i + t.w; i < end; i++, p++) {
      const [a, b] = [t.L[i], field.L[p]];
      st += a;
      sf += b;
      stt += a * a;
      sff += b * b;
      stf += a * b;
    }
  }
  const [vt, vf] = [stt - (st * st) / n, sff - (sf * sf) / n];
  if (vt / n < 200 || vf / n < 200) return 0; // nearly blank areas match anything
  return (stf - (st * sf) / n) / Math.sqrt(vt * vf);
}

/** Best place and size for `piece` inside a prepared picture. */
function search(piece, field) {
  const f = field.coarse;
  let best = { score: 0 };
  const largest = Math.min(f.w / piece.w, f.h / piece.h);
  for (let k = largest; Math.min(piece.w, piece.h) * k >= 10; k /= 1.12) {
    const t = resize(piece, Math.max(8, Math.floor(piece.w * k)), Math.max(8, Math.floor(piece.h * k)));
    for (let y = 0; y + t.h <= f.h; y++) {
      for (let x = 0; x + t.w <= f.w; x++) {
        const score = correlate(t, f, x, y);
        if (score > best.score) best = { score, x: x / f.w, y: y / f.h, w: t.w / f.w };
      }
    }
  }
  if (best.score < 0.75) return best.score;
  // Look again at the best spot with more detail, where chance resemblances fall apart
  const g = field.fine;
  let fine = 0;
  for (const s of [0.94, 0.97, 1, 1.03, 1.06]) {
    const w = Math.round(best.w * g.w * s);
    const t = resize(piece, w, Math.round((w * piece.h) / piece.w));
    const r = 4;
    for (let y = Math.max(0, Math.round(best.y * g.h) - r); y <= Math.round(best.y * g.h) + r && y + t.h <= g.h; y++) {
      for (let x = Math.max(0, Math.round(best.x * g.w) - r); x <= Math.round(best.x * g.w) + r && x + t.w <= g.w; x++) {
        fine = Math.max(fine, correlate(t, g, x, y));
      }
    }
  }
  return fine;
}

/** Get a picture ready for comparing. rgba: canvas pixels, about 256 px on the long side. */
export function preparePicture(rgba, w, h) {
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
  const fine = fitTo({ L, w, h }, FINE);
  return { fine, coarse: fitTo(fine, COARSE), centre: middle(fine, 0.6) };
}

/** How surely one of two prepared pictures appears in the other, 0..1. */
export function samePicture(a, b) {
  let best = 0;
  for (const [piece, field] of [[a, b], [b, a]]) {
    for (const part of [piece.fine, piece.centre]) best = Math.max(best, search(part, field));
  }
  return best;
}

/** Above this the two show the same drawing. */
export const SAME_PICTURE = 0.85; // of 835 pairs from different authors none reached 0.76
