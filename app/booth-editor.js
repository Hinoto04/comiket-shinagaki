// Add or correct a booth on the phone: place, name, note and info pictures (e.g. a screenshot of a late post).
import { DAY_ORDER } from '../lib/constants.js';
import { boothStatus } from '../lib/screening.js';
import { deleteBooth, deletePlan, getBooth, getCachedImage, getTeam, mergeBoothRecord, putBooth, putCachedImage } from '../lib/storage.js';
import { h } from '../ui/dom.js';
import { openSheet } from './sheet.js';

const MAX_WIDTH = 1600;

/** Phone photos are far larger than needed to read an info. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_WIDTH / img.naturalWidth);
    const canvas = h('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    throw new Error(`${file.name}: 열 수 없는 이미지입니다.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The user's own record of a booth. One that only a friend had becomes the user's once it is edited. */
async function recordOf(id) {
  if (!id) return { ...mergeBoothRecord(null, { id: `phone_${Date.now().toString(36)}`, circleName: ' ' }), circleName: '' };
  const own = await getBooth(id);
  if (own) return own;
  const b = (await getTeam()).booths[id];
  return {
    ...mergeBoothRecord(null, { ...b, id }),
    items: b.items || [],
    images: b.images.map((im) => ({ url: im.key, thumbUrl: '', source: im.source, sourceUrl: im.sourceUrl, title: im.title, confidence: 'high', approved: true, decided: true }))
  };
}

/** id: a booth, or null for a new one. changed() runs after something was saved. */
export async function editBooth(id, changed) {
  const booth = await recordOf(id);
  const field = (label, node) => h('label', null, label, node);
  const text = (value, placeholder, type = 'text') => {
    const input = h('input', { type, placeholder, autocomplete: 'off' });
    input.value = value || '';
    return input;
  };
  const day = h('select', null, [...new Set([...DAY_ORDER, booth.day])].map((d) => h('option', { value: d }, d)));
  day.value = booth.day;
  const space = text(booth.space, '예: 東ア-01a');
  const name = text(booth.circleName, '서클명');
  const author = text(booth.authorName, '작가명');
  const memo = h('textarea', { rows: '2' });
  memo.value = booth.memo || '';

  // Adopted infos and new pictures; tapping one marks it to be taken out when saving
  const photos = h('div', { class: 'app-photos' });
  const added = [];
  const out = new Set();
  function drawPhotos() {
    const shown = [...added.map((a) => ({ key: a.url, src: a.dataUrl })), ...(booth.images || []).filter((im) => im.approved === true).map((im) => ({ key: im.url }))];
    photos.replaceChildren(
      ...shown.map(({ key, src }) => {
        const img = h('img', { alt: '인포' });
        if (src) img.src = src;
        else getCachedImage(key).then((d) => (img.src = d || key));
        const toggle = () => {
          if (!out.delete(key)) out.add(key);
          drawPhotos();
        };
        return h('button', { type: 'button', class: out.has(key) ? 'out' : '', 'aria-pressed': String(out.has(key)), onclick: toggle }, img, h('span', null, out.has(key) ? '되돌리기' : '빼기'));
      })
    );
  }
  drawPhotos();
  const error = h('p', { class: 'bad', role: 'alert' });
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  picker.onchange = async () => {
    error.textContent = '';
    for (const [i, file] of [...picker.files].entries()) {
      try {
        added.push({ url: `local://${booth.id}/${Date.now()}_${i}`, title: file.name, dataUrl: await shrink(file) });
      } catch (err) {
        error.textContent = err.message;
      }
    }
    picker.value = '';
    drawPhotos();
  };

  async function save() {
    const kept = added.filter((a) => !out.has(a.url));
    if (!name.value.trim() && !space.value.trim()) {
      error.textContent = '서클명이나 부스 위치를 적어 주세요.';
      return;
    }
    saveBtn.disabled = true;
    try {
      for (const a of kept) await putCachedImage(a.url, a.dataUrl, 'image/jpeg');
      const latest = { ...((await getBooth(booth.id)) || booth) };
      latest.day = day.value;
      latest.space = space.value.trim();
      latest.circleName = name.value.trim() || `부스 ${latest.space}`;
      latest.authorName = author.value.trim();
      latest.memo = memo.value.trim();
      latest.images = [
        ...kept.map(({ url, title }) => ({ url, thumbUrl: '', source: 'manual', sourceUrl: '', title, score: 10, confidence: 'high', approved: true, decided: true })),
        ...(latest.images || []).map((im) => (out.has(im.url) ? { ...im, approved: false, decided: true } : im))
      ];
      latest.status = boothStatus(latest);
      latest.needsPrompt = latest.status === 'missing' || latest.status === 'candidate';
      await putBooth(latest);
    } catch (err) {
      saveBtn.disabled = false;
      error.textContent = err.name === 'QuotaExceededError' ? '휴대폰 저장 공간이 부족합니다.' : err.message;
      return;
    }
    close();
    await changed();
  }

  const saveBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: save }, '저장');
  const close = openSheet([
    h('h2', null, id ? booth.circleName : '부스 추가'),
    h(
      'div',
      { class: 'app-form' },
      h('div', { class: 'pl-row' }, h('button', { type: 'button', class: 'pl-btn', onclick: () => picker.click() }, '📷 인포 사진 추가'), picker),
      photos,
      h('div', { class: 'two' }, field('일차', day), field('부스 위치', space)),
      field('서클명', name),
      field('작가명', author),
      field('메모', memo),
      error
    ),
    h(
      'div',
      { class: 'app-actions' },
      saveBtn,
      h('button', { type: 'button', class: 'pl-btn', onclick: () => close() }, '취소'),
      id && (await getBooth(id))
        ? h(
            'button',
            {
              type: 'button',
              class: 'pl-btn app-danger',
              onclick: async () => {
                if (!confirm(`'${booth.circleName}' 부스를 목록에서 지울까요? 동그라미와 살 물건도 지워집니다.`)) return;
                await deleteBooth(id);
                await deletePlan(id);
                close();
                await changed();
              }
            },
            '부스 지우기'
          )
        : null
    )
  ]);
}
