import { COLOR_TAG_MAP, DAY_ORDER, STATUS_LABELS } from '../lib/constants.js';
import {
  getAllBooths,
  getBooth,
  putBooth,
  putManyBooths,
  deleteBooth,
  clearAllBooths,
  getSettings,
  saveSettings,
  getLogs,
  clearLogs,
  getAllCachedImages,
  clearCachedImages,
  putCachedImage,
  deletePlan,
  clearAllPlans,
  clearTeam,
  mergeBoothRecord,
  dedupeStrings
} from '../lib/storage.js';
import { compareBoothsBySpace, decodeText, parseImportedText } from '../lib/scoring.js';
import { boothStatus, hasAdopted } from '../lib/screening.js';
import { generateGeminiPrompts, parseGeminiJsonResponse } from '../lib/prompt-generator.js';
import { exportReport } from '../lib/export-report.js';

let booths = [];
let settings = null;
let cachedImages = new Map();
let activeDay = 'all';
let viewMode = 'review'; // 'review' | 'viewer'
let editingBoothId = null;
const openFiltered = new Set(); // booths whose filtered-out images are unfolded

// Lightbox state
let lbItems = [];
let lbIndex = 0;

const el = (id) => document.getElementById(id);

async function init() {
  settings = await getSettings();
  await reloadData();
  await loadLogs();
  bindEvents();
  const stateRes = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (stateRes?.state) applyRunState(stateRes.state);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'PROGRESS_UPDATE') {
      if (msg.state) applyRunState(msg.state);
      if (msg.log) appendLogLine(msg.log);
      if (msg.boothsUpdated) {
        reloadData();
        return;
      }
      if (msg.updatedBooth) {
        const idx = booths.findIndex((b) => String(b.id) === String(msg.updatedBooth.id));
        if (idx >= 0) booths[idx] = msg.updatedBooth;
        else booths.push(msg.updatedBooth);
        renderSummary();
        renderDayTabs();
        renderGrid();
      }
    }
  });
}

async function reloadData() {
  booths = (await getAllBooths()).sort(compareBoothsBySpace);
  cachedImages = await getAllCachedImages();
  renderSummary();
  renderDayTabs();
  renderGrid();
}

function renderSummary() {
  renderCollectScope();
  el('stTotal').textContent = booths.length;
  el('stFound').textContent = booths.filter((b) => b.status === 'found').length;
  el('stManual').textContent = booths.filter((b) => b.status === 'manual').length;
  el('stCand').textContent = booths.filter((b) => b.status === 'candidate').length;
  el('stMiss').textContent = booths.filter((b) => b.status === 'missing' || b.status === 'error').length;
  el('stCache').textContent = cachedImages.size;
}

function renderDayTabs() {
  const days = [...new Set(booths.map((b) => b.day || '미분류'))].sort((a, b) => {
    const ia = DAY_ORDER.indexOf(a);
    const ib = DAY_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const tabs = [{ key: 'all', label: '전체', count: booths.length }];
  for (const d of days) {
    tabs.push({ key: d, label: d, count: booths.filter((b) => (b.day || '미분류') === d).length });
  }
  el('dayTabs').innerHTML = tabs
    .map(
      (t) =>
        `<button class="tab ${activeDay === t.key ? 'active' : ''}" data-day="${esc(t.key)}">${esc(t.label)} (${t.count})</button>`
    )
    .join('');
  el('dayTabs')
    .querySelectorAll('.tab')
    .forEach((btn) => {
      btn.onclick = () => {
        activeDay = btn.dataset.day;
        renderDayTabs();
        renderGrid();
      };
    });
}

function getFilteredBooths() {
  const q = el('searchInput').value.trim().toLowerCase();
  const st = el('statusFilter').value;
  return booths.filter((b) => {
    if (activeDay !== 'all' && (b.day || '미분류') !== activeDay) return false;
    if (st === 'found' && b.status !== 'found') return false;
    if (st === 'candidate' && b.status !== 'candidate') return false;
    if (st === 'manual' && b.status !== 'manual') return false;
    if (st === 'pending' && b.status !== 'pending') return false;
    if (st === 'missing' && b.status !== 'missing' && b.status !== 'error') return false;
    if (st === 'prompt' && !(b.needsPrompt || b.status === 'missing' || b.status === 'candidate' || b.status === 'error')) return false;
    if (q) {
      const hay = [b.circleName, b.authorName, b.space, b.day, b.memo, b.circleComment, ...(b.goods || []).map((g) => `${g.name} ${g.tags}`)]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderGrid() {
  const isViewer = viewMode === 'viewer';
  el('boothGrid').style.display = isViewer ? 'none' : 'grid';
  el('viewerGrid').style.display = isViewer ? 'grid' : 'none';
  el('viewerStats').style.display = isViewer ? 'flex' : 'none';
  el('unapproveAllBtn').style.display = isViewer ? 'none' : 'inline-flex';
  el('refilterBtn').style.display = isViewer ? 'none' : 'inline-flex';
  el('statusFilter').style.display = isViewer ? 'none' : 'inline-block';

  if (isViewer) {
    renderViewerGrid();
    return;
  }

  const list = getFilteredBooths();
  el('emptyBox').style.display = booths.length === 0 ? 'block' : 'none';
  if (booths.length > 0 && list.length === 0) {
    el('boothGrid').innerHTML = '<div class="empty-box" style="grid-column:1/-1;">검색/필터 조건에 맞는 부스가 없습니다.</div>';
    return;
  }

  el('boothGrid').innerHTML = list
    .map((b) => {
      const st = STATUS_LABELS[b.status] || STATUS_LABELS.pending;
      const color = COLOR_TAG_MAP[b.colorTag];
      const cutSrc = cachedImages.get(b.circleCutUrl) || b.circleCutUrl || '';
      const cutHtml = cutSrc
        ? `<img class="cut previewable" src="${esc(cutSrc)}" data-preview-src="${esc(cutSrc)}" data-preview-meta="${esc(`${b.circleName} · 서클컷`)}" data-lb-single="${esc(cutSrc)}" data-lb-title="${esc(`${b.circleName} (서클컷)`)}" data-lb-url="${esc(b.circleUrl)}" alt="cut" loading="lazy" />`
        : `<div class="cut-empty">CUT</div>`;

      const links = [];
      if (b.circleUrl) links.push(`<a href="${esc(b.circleUrl)}" target="_blank" rel="noopener">circle.ms</a>`);
      (b.links?.x || []).slice(0, 1).forEach((u) => links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">X</a>`));
      (b.links?.pixiv || []).slice(0, 1).forEach((u) => links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">pixiv</a>`));
      (b.links?.other || []).slice(0, 1).forEach((u) => links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">외부</a>`));

      const attemptBits = [];
      if (b.attempts?.circleMs) attemptBits.push(`circle.ms: ${b.attempts.circleMs.detail || b.attempts.circleMs.status}`);
      if (b.attempts?.pixiv) attemptBits.push(`pixiv: ${b.attempts.pixiv.detail || b.attempts.pixiv.status}`);
      if (b.attempts?.x) attemptBits.push(`X: ${b.attempts.x.detail || b.attempts.x.status}`);

      const imgsHtml = (b.images || []).length
        ? `<div class="img-strip">
            ${b.images
              .map((im, idx) => {
                const src = cachedImages.get(im.url) || im.thumbUrl || im.url;
                const fullSrc = cachedImages.get(im.url) || im.url || src;
                const on = im.approved === true;
                const metaLabel = imageMeta(im);
                return `<div class="thumb-item ${on ? 'approved' : 'rejected'}">
                  <img class="previewable" src="${esc(src)}" data-preview-src="${esc(fullSrc)}" data-preview-meta="${esc(metaLabel)}" data-lb-booth="${esc(b.id)}" data-lb-idx="${idx}" loading="lazy" alt="${esc(im.title || '')}" />
                  <div class="thumb-meta">
                    <span>${esc(im.source)}</span>
                    <button class="thumb-btn ${on ? 'on' : ''}" data-toggle-img="${esc(b.id)}" data-idx="${idx}">${on ? '✓ 채택됨' : '채택'}</button>
                  </div>
                </div>`;
              })
              .join('')}
          </div>`
        : '';

      const itemsHtml = goodsHtml(b) + filteredHtml(b) + ((b.items || []).length
        ? `<div class="items-mini"><strong>품목 ${b.items.length}개:</strong> ${b.items
            .slice(0, 4)
            .map((it) => `${esc(it.name)}(${it.price ? '¥' + it.price.toLocaleString() : '-'})`)
            .join(', ')}${b.items.length > 4 ? ' ...' : ''}</div>`
        : '');

      return `<article class="bcard">
        <div class="bcard-head">
          ${cutHtml}
          <div class="binfo">
            <div class="badges">
              <span class="badge day">${color ? `<span class="dot" style="background:${color.hex}"></span>` : ''}${esc(b.day || '미분류')}</span>
              ${b.space ? `<span class="badge space">${esc(b.space)}</span>` : ''}
              <span class="badge ${st.badge}">${st.emoji} ${st.label}</span>
            </div>
            <h3 class="bname">${esc(b.circleName)}</h3>
            ${b.authorName ? `<div class="bauthor">${esc(b.authorName)}</div>` : ''}
            <div class="blinks">${links.join(' · ') || '<span style="color:var(--muted)">링크 없음</span>'}</div>
          </div>
        </div>
        ${attemptBits.length ? `<div class="attempts">${esc(attemptBits.join(' | '))}</div>` : ''}
        ${imgsHtml}
        ${accountsHtml(b)}
        ${itemsHtml}
        <div class="bfoot">
          <label class="chk"><input type="checkbox" data-flag-prompt="${esc(b.id)}" ${b.needsPrompt ? 'checked' : ''} /> Gemini 대상</label>
          <div style="display:flex;gap:5px;">
            <button class="btn small" data-recollect="${esc(b.id)}">재수집</button>
            <button class="btn small" data-edit="${esc(b.id)}">편집/이미지추가</button>
          </div>
        </div>
      </article>`;
    })
    .join('');

  // Bind card actions
  el('boothGrid').querySelectorAll('[data-toggle-img]').forEach((btn) => {
    btn.onclick = async () => {
      await toggleBoothImageApproval(btn.dataset.toggleImg, Number(btn.dataset.idx));
    };
  });

  el('boothGrid').querySelectorAll('[data-filtered]').forEach((d) => {
    d.ontoggle = () => (d.open ? openFiltered.add(d.dataset.filtered) : openFiltered.delete(d.dataset.filtered));
  });
  el('boothGrid').querySelectorAll('[data-account]').forEach((btn) => {
    btn.onclick = () => decideAccount(btn.dataset.booth, btn.dataset.account, btn.dataset.same === '1');
  });
  el('boothGrid').querySelectorAll('[data-restore-img]').forEach((btn) => {
    btn.onclick = () => restoreFilteredImage(btn.dataset.restoreImg, btn.dataset.url);
  });

  bindPreviewAndLightbox(el('boothGrid'));

  el('boothGrid').querySelectorAll('[data-flag-prompt]').forEach((chk) => {
    chk.onchange = async () => {
      const b = await getBooth(chk.dataset.flagPrompt);
      if (!b) return;
      b.needsPrompt = chk.checked;
      await putBooth(b);
      const local = booths.find((x) => String(x.id) === String(b.id));
      if (local) local.needsPrompt = chk.checked;
    };
  });

  el('boothGrid').querySelectorAll('[data-recollect]').forEach((btn) => {
    btn.onclick = async () => {
      await chrome.runtime.sendMessage({
        type: 'START_COLLECTION',
        options: { boothIds: [btn.dataset.recollect] }
      });
    };
  });

  el('boothGrid').querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = () => openEditModal(btn.dataset.edit);
  });
}

function renderViewerGrid() {
  const q = el('searchInput').value.trim().toLowerCase();
  const approvedBooths = booths.filter((b) => {
    if (activeDay !== 'all' && (b.day || '미분류') !== activeDay) return false;
    const hasApproved = (b.images || []).some((i) => i.approved === true);
    const hasItems = (b.items || []).length > 0;
    if (!hasApproved && !hasItems) return false;
    if (q) {
      const hay = [
        b.circleName, b.authorName, b.space, b.day, b.memo,
        ...(b.items || []).map((it) => `${it.name} ${it.note}`),
        ...(b.goods || []).map((g) => `${g.name} ${g.note} ${g.tags}`)
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalApprovedImages = booths.reduce(
    (s, b) => s + (b.images || []).filter((i) => i.approved === true).length,
    0
  );
  const totalVisited = approvedBooths.filter((b) => b.visited).length;
  const totalBudget = approvedBooths.reduce((s, b) => {
    const itemSum = (b.items || []).reduce((acc, it) => acc + (Number(it.price) || 0), 0);
    return s + (Number(b.budgetYen) || itemSum || 0);
  }, 0);

  el('viewerStats').innerHTML = [
    ['표시 중인 부스', approvedBooths.length],
    ['채택된 이미지', `${totalApprovedImages}장`],
    ['방문 완료', `${totalVisited} / ${approvedBooths.length}`],
    ['예상 합계', `¥${totalBudget.toLocaleString()}`]
  ].map(([k, v]) => `<span class="v-pill">${k} <strong>${v}</strong></span>`).join('');

  el('emptyBox').style.display = 'none';
  if (approvedBooths.length === 0) {
    el('viewerGrid').innerHTML = `<div class="empty-box" style="grid-column:1/-1;">
      <h3>채택된 인포 이미지가 아직 없습니다</h3>
      <p><strong>[🛠️ 후보 검토]</strong> 모드에서 이미지에 마우스를 올려 확인한 뒤, 진짜 인포(お品書き)만 <strong>[채택]</strong> 버튼을 눌러 담아보세요.</p>
    </div>`;
    return;
  }

  el('viewerGrid').innerHTML = approvedBooths
    .map((b) => {
      const color = COLOR_TAG_MAP[b.colorTag];
      const cutSrc = cachedImages.get(b.circleCutUrl) || b.circleCutUrl || '';
      const cutHtml = cutSrc
        ? `<img class="cut previewable" src="${esc(cutSrc)}" data-preview-src="${esc(cutSrc)}" data-preview-meta="${esc(`${b.circleName} · 서클컷`)}" data-lb-single="${esc(cutSrc)}" data-lb-title="${esc(`${b.circleName} (서클컷)`)}" data-lb-url="${esc(b.circleUrl)}" alt="cut" loading="lazy" />`
        : `<div class="cut-empty">CUT</div>`;
      const approvedEntries = (b.images || [])
        .map((im, idx) => ({ im, idx }))
        .filter(({ im }) => im.approved === true);
      const itemSum = (b.items || []).reduce((acc, it) => acc + (Number(it.price) || 0), 0);
      const budget = Number(b.budgetYen) || itemSum || 0;

      const links = [];
      if (b.circleUrl) links.push(`<a href="${esc(b.circleUrl)}" target="_blank" rel="noopener">circle.ms</a>`);
      (b.links?.x || []).slice(0, 1).forEach((u) => links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">X</a>`));
      (b.links?.pixiv || []).slice(0, 1).forEach((u) => links.push(`<a href="${esc(u)}" target="_blank" rel="noopener">pixiv</a>`));

      const galleryHtml = approvedEntries.length
        ? `<div class="vcard-gallery ${approvedEntries.length === 1 ? 'single' : ''}">
            ${approvedEntries
              .map(({ im, idx }) => {
                const src = cachedImages.get(im.url) || im.url || im.thumbUrl;
                const meta = `${im.source}${im.title ? ` · ${im.title}` : ''}`;
                return `<div class="vcard-img-box">
                  <img class="previewable" src="${esc(src)}" data-preview-src="${esc(src)}" data-preview-meta="${esc(meta)}" data-lb-booth="${esc(b.id)}" data-lb-idx="${idx}" loading="lazy" alt="${esc(im.title || '')}" />
                </div>`;
              })
              .join('')}
          </div>`
        : '';

      const itemsTableHtml = ((b.items || []).length
        ? `<table class="items-table"><thead><tr><th>품목</th><th>구분</th><th class="price">가격</th></tr></thead><tbody>
            ${b.items
              .map((it) => `<tr><td>${esc(it.name)}${it.note ? ` <span style="color:var(--muted)">(${esc(it.note)})</span>` : ''}</td><td>${esc(it.type || '-')}</td><td class="price">${it.price ? '¥' + Number(it.price).toLocaleString() : '-'}</td></tr>`)
              .join('')}
          </tbody></table>`
        : '') + goodsHtml(b, true);

      return `<article class="vcard ${b.visited ? 'visited' : ''}">
        <div class="bcard-head">
          ${cutHtml}
          <div class="binfo">
            <div class="badges">
              <span class="badge day">${color ? `<span class="dot" style="background:${color.hex}"></span>` : ''}${esc(b.day || '미분류')}</span>
              ${b.space ? `<span class="badge space">${esc(b.space)}</span>` : ''}
            </div>
            <h3 class="bname">${esc(b.circleName)}</h3>
            ${b.authorName ? `<div class="bauthor">${esc(b.authorName)}</div>` : ''}
            <div class="blinks">${links.join(' · ')}</div>
          </div>
        </div>
        ${galleryHtml}
        ${itemsTableHtml}
        <div class="vcard-foot">
          <div class="vcard-foot-row">
            <label class="chk"><input type="checkbox" data-v-visited="${esc(b.id)}" ${b.visited ? 'checked' : ''} /> 방문 완료</label>
            <label style="font-size:0.76rem;color:var(--muted);">예산 ¥ <input type="number" min="0" step="100" data-v-budget="${esc(b.id)}" value="${budget}" style="width:92px;text-align:right;" /></label>
          </div>
          <textarea class="vcard-memo" data-v-memo="${esc(b.id)}" placeholder="메모 (구매 품목, 제한 등)">${esc(b.memo || '')}</textarea>
        </div>
      </article>`;
    })
    .join('');

  bindPreviewAndLightbox(el('viewerGrid'));

  el('viewerGrid').querySelectorAll('[data-v-visited]').forEach((chk) => {
    chk.onchange = async () => {
      const b = await getBooth(chk.dataset.vVisited);
      if (!b) return;
      b.visited = chk.checked;
      await putBooth(b);
      const local = booths.find((x) => String(x.id) === String(b.id));
      if (local) local.visited = b.visited;
      chk.closest('.vcard').classList.toggle('visited', b.visited);
      renderViewerGrid();
    };
  });
  el('viewerGrid').querySelectorAll('[data-v-budget]').forEach((inp) => {
    inp.onchange = async () => {
      const b = await getBooth(inp.dataset.vBudget);
      if (!b) return;
      b.budgetYen = Number(inp.value) || 0;
      await putBooth(b);
      const local = booths.find((x) => String(x.id) === String(b.id));
      if (local) local.budgetYen = b.budgetYen;
      renderViewerGrid();
    };
  });
  el('viewerGrid').querySelectorAll('[data-v-memo]').forEach((ta) => {
    ta.onchange = async () => {
      const b = await getBooth(ta.dataset.vMemo);
      if (!b) return;
      b.memo = ta.value;
      await putBooth(b);
      const local = booths.find((x) => String(x.id) === String(b.id));
      if (local) local.memo = b.memo;
    };
  });
}

const imageMeta = (im) =>
  [im.source, im.fit != null ? `인포 양식 ${Math.round(im.fit * 100)}%` : '', im.title].filter(Boolean).join(' · ');

/** What the info filter took out of a booth, most sheet-like first. */
/** Accounts found by the author's name that could not be confirmed as the same person. */
function accountsHtml(b) {
  return (b.accounts || [])
    .map((a) => `<div class="account">
      ${/^https:\/\/pbs\.twimg\.com\//.test(a.avatar || '') ? `<img src="${esc(a.avatar)}" alt="" loading="lazy" />` : ''}
      <span>이름으로 찾은 계정 <a href="https://x.com/${esc(a.handle)}" target="_blank" rel="noopener">${esc(a.name)} @${esc(a.handle)}</a><br />같은 작가인지 확인해 주세요.</span>
      <button class="btn small" data-account="${esc(a.handle)}" data-booth="${esc(b.id)}" data-same="1">같은 작가</button>
      <button class="btn small" data-account="${esc(a.handle)}" data-booth="${esc(b.id)}" data-same="0">아님</button>
    </div>`)
    .join('');
}

async function decideAccount(boothId, handle, same) {
  const b = await getBooth(boothId);
  if (!b) return;
  b.accounts = (b.accounts || []).filter((a) => a.handle !== handle);
  if (same) {
    b.links = { ...b.links, x: dedupeStrings([`https://x.com/${handle}`, ...(b.links?.x || [])]) };
    b.images.forEach((im) => { if (im.account === handle) Object.assign(im, { approved: true, decided: true }); });
  } else {
    b.notAccounts = dedupeStrings([...(b.notAccounts || []), handle]);
    b.images = b.images.filter((im) => im.account !== handle || (im.decided && im.approved));
  }
  b.status = boothStatus(b);
  b.needsPrompt = b.status === 'missing' || b.status === 'candidate';
  await putBooth(b);
  await reloadData();
}

/** What the circle registered for sale on its circle.ms page. */
function goodsHtml(b, open = false) {
  const goods = b.goods || [];
  if (!goods.length) return '';
  const pages = (g) => (/^\d+$/.test(g.pages || '') ? `${g.pages}쪽` : g.pages);
  return `<details class="goods" ${open ? 'open' : ''}>
    <summary>📋 circle.ms 판매 목록 ${goods.filter((g) => g.name).length || goods.length}개</summary>
    <table class="items-table"><thead><tr><th>이름</th><th>사이즈</th><th class="price">가격</th></tr></thead><tbody>
      ${goods
        .map((g) => {
          const cover = cachedImages.get(g.cover);
          return `<tr><td>${cover ? `<img class="good-cover" src="${esc(cover)}" alt="" loading="lazy" />` : ''}${g.isNew ? '🆕 ' : ''}${esc(g.name)}${g.note ? `<div class="good-note">${esc(g.note)}</div>` : ''}</td><td>${esc([g.size, pages(g)].filter(Boolean).join(' ') || '-')}</td><td class="price">${g.price ? '¥' + Number(g.price).toLocaleString() : esc(g.priceText || '-')}</td></tr>`;
        })
        .join('')}
    </tbody></table>
  </details>`;
}

function filteredHtml(b) {
  const list = [...(b.filtered || [])].sort((x, y) => (y.fit || 0) - (x.fit || 0));
  if (!list.length) return '';
  return `<details class="filtered" data-filtered="${esc(b.id)}" ${openFiltered.has(String(b.id)) ? 'open' : ''}>
    <summary>걸러낸 이미지 ${list.length}장</summary>
    <div class="img-strip">
      ${list
        .map((im) => {
          const src = im.thumbUrl || im.url;
          return `<div class="thumb-item rejected">
            <img class="previewable" src="${esc(src)}" data-preview-src="${esc(im.url)}" data-preview-meta="${esc(`${im.reason} · ${imageMeta(im)}`)}" data-lb-single="${esc(im.url)}" data-lb-title="${esc(`${b.circleName} — ${im.reason}`)}" data-lb-url="${esc(im.sourceUrl || im.url)}" loading="lazy" alt="${esc(im.title || '')}" />
            <div class="thumb-reason">${esc(im.reason)}</div>
            <div class="thumb-meta">
              <span>${esc(im.source)}</span>
              <button class="thumb-btn" data-restore-img="${esc(b.id)}" data-url="${esc(im.url)}" title="거르기가 틀렸을 때 채택으로 되돌립니다">인포 맞음</button>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  </details>`;
}

async function restoreFilteredImage(boothId, url) {
  const b = await getBooth(boothId);
  const im = (b?.filtered || []).find((f) => f.url === url);
  if (!im) return;
  const { reason, ...image } = im;
  b.filtered = b.filtered.filter((f) => f.url !== url);
  b.images = [{ ...image, approved: true, decided: true, confidence: 'high' }, ...(b.images || []).filter((i) => i.url !== url)];
  b.status = 'found';
  b.needsPrompt = false;
  await putBooth(b);
  await reloadData();
}

async function toggleBoothImageApproval(boothId, idx) {
  const b = await getBooth(boothId);
  if (!b || !b.images?.[idx]) return;
  b.images[idx].approved = b.images[idx].approved === true ? false : true;
  b.images[idx].decided = true; // the info filter leaves the user's own choices alone
  const hasApproved = b.images.some((i) => i.approved === true);
  if (hasApproved) {
    b.status = 'found';
  } else if ((b.items || []).length > 0) {
    b.status = 'manual';
  } else {
    b.status = b.images.length > 0 ? 'candidate' : 'missing';
  }
  b.needsPrompt = b.status === 'missing' || b.status === 'candidate';
  await putBooth(b);
  await reloadData();
}

function positionHoverPreview(e) {
  const pv = el('hoverPreview');
  const pad = 18;
  const rect = pv.getBoundingClientRect();
  const w = rect.width || 420;
  const h = rect.height || 420;
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  if (x + w > window.innerWidth - 10) x = e.clientX - w - pad;
  if (x < 10) x = Math.max(10, Math.round((window.innerWidth - w) / 2));
  if (y + h > window.innerHeight - 10) y = window.innerHeight - h - 10;
  if (y < 10) y = 10;
  pv.style.left = `${x}px`;
  pv.style.top = `${y}px`;
}

function bindPreviewAndLightbox(root) {
  const pv = el('hoverPreview');
  const pvImg = el('hoverPreviewImg');
  const pvMeta = el('hoverPreviewMeta');

  root.querySelectorAll('.previewable').forEach((img) => {
    img.onmouseenter = (e) => {
      const src = img.dataset.previewSrc || img.src;
      if (!src) return;
      pvImg.src = src;
      pvMeta.textContent = img.dataset.previewMeta || '';
      pv.classList.add('show');
      positionHoverPreview(e);
    };
    img.onmousemove = (e) => {
      if (pv.classList.contains('show')) positionHoverPreview(e);
    };
    img.onmouseleave = () => {
      pv.classList.remove('show');
    };
    img.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      pv.classList.remove('show');
      if (img.dataset.lbBooth !== undefined) {
        const b = booths.find((x) => String(x.id) === String(img.dataset.lbBooth));
        if (!b || !b.images?.length) return;
        const startIdx = Number(img.dataset.lbIdx) || 0;
        lbItems = b.images.map((im, idx) => ({
          boothId: b.id,
          imgIdx: idx,
          src: cachedImages.get(im.url) || im.url || im.thumbUrl,
          title: `${b.circleName}${b.space ? ` (${b.space})` : ''}`,
          sub: `${imageMeta(im)}${im.caption ? ` — ${im.caption}` : ''}`,
          sourceUrl: im.sourceUrl || im.url,
          approved: im.approved === true
        }));
        lbIndex = startIdx;
        openLightbox();
      } else if (img.dataset.lbSingle) {
        lbItems = [{
          boothId: null,
          imgIdx: -1,
          src: img.dataset.lbSingle,
          title: img.dataset.lbTitle || '',
          sub: '',
          sourceUrl: img.dataset.lbUrl || img.dataset.lbSingle,
          approved: null
        }];
        lbIndex = 0;
        openLightbox();
      }
    };
  });
}

function openLightbox() {
  renderLightboxFrame();
  el('lightboxModal').classList.add('open');
}

function renderLightboxFrame() {
  const it = lbItems[lbIndex];
  if (!it) return;
  el('lbImg').src = it.src;
  el('lbCaption').textContent = `${it.title} (${lbIndex + 1}/${lbItems.length})`;
  el('lbSub').textContent = it.sub || '';
  el('lbSource').href = it.sourceUrl || it.src;
  el('lbSource').style.display = it.sourceUrl ? 'inline-flex' : 'none';
  el('lbPrev').style.display = lbItems.length > 1 ? 'inline-flex' : 'none';
  el('lbNext').style.display = lbItems.length > 1 ? 'inline-flex' : 'none';

  const approveBtn = el('lbToggleApprove');
  if (it.boothId !== null && it.imgIdx >= 0) {
    approveBtn.style.display = 'inline-flex';
    approveBtn.textContent = it.approved ? '✓ 채택됨 (해제)' : '이 이미지 채택';
    approveBtn.className = it.approved ? 'btn small success' : 'btn small primary';
  } else {
    approveBtn.style.display = 'none';
  }
}

/** What the collect button is about to do. */
function renderCollectScope() {
  const skip = settings.collect?.skipAdopted === true;
  el('skipAdopted').checked = skip;
  el('collectBtn').textContent = skip ? `🚀 인포 없는 ${booths.filter((b) => !hasAdopted(b)).length}곳만 수집` : '🚀 시나가키 수집 시작';
}

function applyRunState(state) {
  el('skipAdopted').disabled = state.running;
  el('collectBtn').disabled = state.running;
  el('goodsBtn').disabled = state.running;
  el('refilterBtn').disabled = state.running;
  el('stopBtn').style.display = state.running ? 'inline-flex' : 'none';
  el('progressBar').style.display = state.running ? 'block' : 'none';
  if (state.running) {
    const pct = state.total > 0 ? Math.round((state.current / state.total) * 100) : 0;
    el('progText').textContent = `[${state.phase}] ${state.currentBoothName || '작업 중...'}` + (state.xBlocked ? ` (⚠️ X 중단: ${state.xBlockReason})` : '');
    el('progCount').textContent = `${state.current} / ${state.total} (${pct}%)`;
    el('progFill').style.width = `${pct}%`;
  }
}

async function loadLogs() {
  const logs = await getLogs();
  el('logBody').innerHTML = '';
  for (const entry of logs.slice(-120)) appendLogLine(entry);
}

function appendLogLine(entry) {
  const body = el('logBody');
  const div = document.createElement('div');
  div.className = `log-line ${entry.level || 'info'}`;
  const time = new Date(entry.ts || Date.now()).toLocaleTimeString('ko-KR', { hour12: false });
  div.textContent = `[${time}] ${entry.message}`;
  body.appendChild(div);
  body.scrollTop = body.scrollHeight;
}

function openModal(id) { el(id).classList.add('open'); }
function closeModal(id) { el(id).classList.remove('open'); }

function bindEvents() {
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });
  document.querySelectorAll('.modal').forEach((m) => {
    m.onclick = (e) => { if (e.target === m) m.classList.remove('open'); };
  });

  el('searchInput').oninput = renderGrid;
  el('statusFilter').onchange = renderGrid;

  // View mode switcher (Review candidates vs Built-in Shinagaki Viewer)
  el('modeReviewBtn').onclick = () => {
    viewMode = 'review';
    el('modeReviewBtn').classList.add('active');
    el('modeViewBtn').classList.remove('active');
    renderGrid();
  };
  el('modeViewBtn').onclick = () => {
    viewMode = 'viewer';
    el('modeViewBtn').classList.add('active');
    el('modeReviewBtn').classList.remove('active');
    renderGrid();
  };

  // One-click reset all auto-approved images to unapproved (candidate)
  el('unapproveAllBtn').onclick = async () => {
    if (!confirm('현재 채택된 모든 이미지를 미채택(후보) 상태로 초기화할까요?\n(수집된 이미지 자체는 삭제되지 않습니다.)')) return;
    const all = await getAllBooths();
    for (const b of all) {
      let changed = false;
      for (const im of b.images || []) {
        if (im.approved) {
          im.approved = false;
          changed = true;
        }
      }
      if (changed || b.status === 'found') {
        b.status = (b.items || []).length > 0 ? 'manual' : (b.images || []).length > 0 ? 'candidate' : 'missing';
        b.needsPrompt = b.status === 'missing' || b.status === 'candidate';
      }
    }
    await putManyBooths(all);
    await reloadData();
  };

  // Run the info filter over what is already collected
  el('refilterBtn').onclick = async () => {
    settings = await getSettings();
    const code = settings.eventCode || '행사 코드 없음';
    if (!confirm(`지금까지 모은 이미지를 다시 확인해, 제목에 お品書き나 ${code} 표기가 없거나 인포 양식이 아닌 것을 뺍니다.\n\n직접 채택·추가했거나 동그라미를 친 이미지는 그대로 둡니다. 뺀 이미지는 부스 카드의 [걸러낸 이미지]에서 되돌릴 수 있습니다.`)) return;
    const res = await chrome.runtime.sendMessage({ type: 'REFILTER_IMAGES' });
    alert(res?.ok
      ? `${res.removed}장을 걸러냈습니다.${res.restored ? ` 전에 걸렀던 ${res.restored}장은 되살렸습니다.` : ''}`
      : res?.error || '거르기 실패');
  };

  // Lightbox controls
  el('lbClose').onclick = () => el('lightboxModal').classList.remove('open');
  el('lbPrev').onclick = () => {
    if (!lbItems.length) return;
    lbIndex = (lbIndex - 1 + lbItems.length) % lbItems.length;
    renderLightboxFrame();
  };
  el('lbNext').onclick = () => {
    if (!lbItems.length) return;
    lbIndex = (lbIndex + 1) % lbItems.length;
    renderLightboxFrame();
  };
  el('lbToggleApprove').onclick = async () => {
    const it = lbItems[lbIndex];
    if (!it || it.boothId === null) return;
    await toggleBoothImageApproval(it.boothId, it.imgIdx);
    it.approved = !it.approved;
    renderLightboxFrame();
  };
  window.addEventListener('keydown', (e) => {
    if (!el('lightboxModal').classList.contains('open')) return;
    if (e.key === 'Escape') el('lightboxModal').classList.remove('open');
    if (e.key === 'ArrowLeft') el('lbPrev').click();
    if (e.key === 'ArrowRight') el('lbNext').click();
  });

  // Scan open circle.ms tab
  el('scanOpenTabBtn').onclick = async () => {
    const tabs = await chrome.tabs.query({ url: 'https://*.circle.ms/*' });
    if (!tabs.length) {
      alert('열려 있는 circle.ms 탭이 없습니다.\n먼저 webcatalog.circle.ms 즐겨찾기 페이지를 열어주세요.');
      return;
    }
    const preferred =
      tabs.find((t) => /favorite/i.test(t.url || '')) ||
      tabs.find((t) => /\/Circle\//i.test(t.url || '')) ||
      tabs.find((t) => /webcatalog/i.test(t.url || '')) ||
      tabs[0];
    el('scanOpenTabBtn').disabled = true;
    const res = await chrome.runtime.sendMessage({
      type: 'SCAN_ACTIVE_CIRCLE_MS_TAB',
      tabId: preferred.id,
      followPagination: true
    });
    el('scanOpenTabBtn').disabled = false;
    if (res?.ok) {
      const metaSummary =
        res.dayFound !== undefined
          ? `\n(일차 확인: ${res.dayFound}/${res.count}개 · 위치 확인: ${res.spaceFound}/${res.count}개)`
          : '';
      alert(
        (res.pages > 1
          ? `완료! 총 ${res.pages}페이지 / ${res.count}개 부스를 가져왔습니다.`
          : `완료! ${res.count}개 부스를 가져왔습니다.`) + metaSummary
      );
      await reloadData();
    } else {
      const sample = res?.diagnostics?.sampleLinks?.slice(0, 5)?.join('\n') || '';
      alert(
        `스캔 실패: ${res?.error || '알 수 없는 오류'}` +
          (sample ? `\n\n감지된 링크 예시:\n${sample}\n\n※ 해당 링크 형식을 알려주시면 즉시 파서를 맞춰드리겠습니다.` : '')
      );
    }
  };

  // Collection start / stop
  el('collectBtn').onclick = async () => {
    await reloadData();
    if (!booths.length) {
      alert('등록된 부스가 없습니다.\n먼저 [circle.ms 탭 스캔] 또는 [CSV / URL 가져오기]로 부스 목록을 가져와 주세요.');
      return;
    }
    const res = await chrome.runtime.sendMessage({
      type: 'START_COLLECTION',
      options: { skipAdopted: el('skipAdopted').checked }
    });
    if (!res?.ok) alert(res?.error || '수집 시작 실패');
  };
  el('goodsBtn').onclick = async () => {
    const res = await chrome.runtime.sendMessage({ type: 'START_COLLECTION', options: { goodsOnly: true } });
    if (!res?.ok) alert(res?.error || '시작하지 못했습니다.');
  };
  el('skipAdopted').onchange = async () => {
    settings = await saveSettings({ collect: { skipAdopted: el('skipAdopted').checked } });
    renderCollectScope();
  };
  el('stopBtn').onclick = () => chrome.runtime.sendMessage({ type: 'STOP_COLLECTION' });

  // Cache images
  el('cacheBtn').onclick = async () => {
    el('cacheBtn').disabled = true;
    el('cacheBtn').textContent = '캐시 중...';
    const res = await chrome.runtime.sendMessage({ type: 'CACHE_ALL_IMAGES' });
    el('cacheBtn').disabled = false;
    el('cacheBtn').textContent = '💾 이미지 오프라인 캐시';
    if (res?.ok) {
      cachedImages = await getAllCachedImages();
      renderSummary();
      renderGrid();
      alert(`오프라인 캐시 완료: 성공 ${res.cached}장, 실패 ${res.failed}장`);
    }
  };

  // Export HTML
  el('exportBtn').onclick = async () => {
    if (!(await exportReport())) alert('내보낼 부스가 없습니다.');
  };

  // Info gallery / circle marks / route
  el('plannerBtn').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('ui/planner.html') });

  // Import CSV / URLs
  el('importBtn').onclick = () => openModal('importModal');
  el('importFile').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    el('importText').value = decodeText(await file.arrayBuffer());
  };
  el('runImportBtn').onclick = async () => {
    const items = parseImportedText(el('importText').value);
    if (!items.length) {
      alert('인식된 부스 항목이 없습니다. CSV 형식 또는 URL 목록을 확인해 주세요.');
      return;
    }
    const existingMap = new Map(booths.map((b) => [String(b.id), b]));
    const merged = items.map((it) => mergeBoothRecord(existingMap.get(String(it.id)), it));
    await putManyBooths(merged);
    closeModal('importModal');
    el('importText').value = '';
    el('importFile').value = '';
    await reloadData();
    alert(`${merged.length}개 부스를 가져왔습니다.`);
  };

  // Gemini Prompt Modal
  el('promptBtn').onclick = async () => {
    settings = await getSettings();
    el('pLang').value = settings.prompt?.language || 'ko';
    el('pBatchSize').value = settings.prompt?.batchSize || 10;
    el('pOnlyUnresolved').checked = settings.prompt?.onlyUnresolved !== false;
    el('pIncludeJson').checked = settings.prompt?.includeJsonSchema !== false;
    renderPromptBatches();
    openModal('promptModal');
  };
  el('pTabGen').onclick = () => {
    el('pTabGen').classList.add('active');
    el('pTabImport').classList.remove('active');
    el('pGenPane').style.display = 'block';
    el('pImportPane').style.display = 'none';
  };
  el('pTabImport').onclick = () => {
    el('pTabImport').classList.add('active');
    el('pTabGen').classList.remove('active');
    el('pGenPane').style.display = 'none';
    el('pImportPane').style.display = 'block';
  };
  el('regenPromptBtn').onclick = renderPromptBatches;
  el('pLang').onchange = renderPromptBatches;
  el('pBatchSize').onchange = renderPromptBatches;
  el('pOnlyUnresolved').onchange = renderPromptBatches;
  el('pIncludeJson').onchange = renderPromptBatches;

  el('applyGeminiJsonBtn').onclick = async () => {
    try {
      const patches = parseGeminiJsonResponse(el('geminiJsonInput').value);
      let applied = 0;
      for (const p of patches) {
        const b = await getBooth(p.id);
        if (!b) continue;
        if (p.items.length > 0) b.items = p.items;
        if (p.summary) {
          b.memo = b.memo ? `${b.memo}\n[Gemini] ${p.summary}` : `[Gemini] ${p.summary}`;
        }
        if (p.imageUrls.length > 0) {
          const existingUrls = new Set((b.images || []).map((i) => i.url));
          for (const u of p.imageUrls) {
            if (existingUrls.has(u)) continue;
            b.images.push({
              url: u,
              thumbUrl: u,
              source: 'manual',
              sourceUrl: p.sourceUrl || u,
              title: 'Gemini 탐색 이미지',
              score: 9,
              confidence: 'high',
              approved: true
            });
          }
        }
        b.attempts.gemini = {
          status: p.status,
          detail: `${p.status} · 품목 ${p.items.length}개${p.sourceUrl ? ' · 출처있음' : ''}`,
          ts: Date.now()
        };
        if (p.status === 'found' || p.items.length > 0) {
          b.status = b.images.some((i) => i.approved !== false && i.confidence === 'high') ? 'found' : 'manual';
          b.needsPrompt = false;
        }
        await putBooth(b);
        applied++;
      }
      el('geminiImportMsg').textContent = `✅ ${applied}개 부스에 Gemini 결과를 반영했습니다.`;
      await reloadData();
    } catch (err) {
      el('geminiImportMsg').textContent = `❌ ${err.message}`;
    }
  };

  // Settings modal
  el('settingsBtn').onclick = async () => {
    settings = await getSettings();
    el('setEventCode').value = settings.eventCode || '';
    el('setEventTitle').value = settings.eventTitle || '';
    el('setSrcCircleMs').checked = settings.sources?.circleMs !== false;
    el('setSrcPixiv').checked = settings.sources?.pixiv !== false;
    el('setSrcX').checked = Boolean(settings.sources?.x);
    el('setCheckLayout').checked = settings.filter?.checkLayout !== false;
    el('setPixivRecent').value = settings.pixiv?.titleScanWorks ?? 48;
    el('setPixivPages').value = settings.pixiv?.maxPagesPerWork ?? 4;
    el('setRecencyDays').value = settings.pixiv?.recencyDays ?? 60;
    el('setPixivDelay').value = settings.pixiv?.delayMs ?? 750;
    el('setPixivOrig').checked = Boolean(settings.pixiv?.preferOriginal);
    el('setXMaxImages').value = settings.x?.maxImagesPerBooth ?? 4;
    el('setXDelay').value = settings.x?.delayMs ?? 4200;
    el('setXOnlyIfMissing').checked = settings.x?.onlyIfMissing !== false;
    el('setXSearchByName').checked = settings.x?.searchByName !== false;
    el('setEmbedHtml').checked = settings.images?.embedInHtml !== false;
    el('setImgMaxWidth').value = settings.images?.maxWidth ?? 1600;
    el('setImgQuality').value = settings.images?.jpegQuality ?? 0.86;
    openModal('settingsModal');
  };

  el('saveSettingsBtn').onclick = async () => {
    settings = await saveSettings({
      eventCode: el('setEventCode').value.trim(),
      eventTitle: el('setEventTitle').value.trim(),
      sources: {
        circleMs: el('setSrcCircleMs').checked,
        pixiv: el('setSrcPixiv').checked,
        x: el('setSrcX').checked
      },
      filter: { checkLayout: el('setCheckLayout').checked },
      pixiv: {
        titleScanWorks: Number(el('setPixivRecent').value) || 48,
        maxPagesPerWork: Number(el('setPixivPages').value) || 4,
        recencyDays: Number(el('setRecencyDays').value) || 60,
        delayMs: Number(el('setPixivDelay').value) || 750,
        preferOriginal: el('setPixivOrig').checked
      },
      x: {
        maxImagesPerBooth: Number(el('setXMaxImages').value) || 4,
        delayMs: Number(el('setXDelay').value) || 4200,
        onlyIfMissing: el('setXOnlyIfMissing').checked,
        searchByName: el('setXSearchByName').checked
      },
      images: {
        embedInHtml: el('setEmbedHtml').checked,
        maxWidth: Number(el('setImgMaxWidth').value) || 1600,
        jpegQuality: Math.min(0.95, Math.max(0.5, Number(el('setImgQuality').value) || 0.86))
      }
    });
    closeModal('settingsModal');
    alert('설정이 저장되었습니다.');
  };

  el('clearAllDataBtn').onclick = async () => {
    if (!confirm('저장된 모든 부스 정보, 캐시된 이미지, 살 물건 표시(동그라미·체크), 친구에게 받은 목록을 삭제할까요?')) return;
    await clearAllBooths();
    await clearAllPlans();
    await clearTeam();
    await clearCachedImages();
    closeModal('settingsModal');
    await reloadData();
  };

  // Edit Booth Modal
  el('saveBoothBtn').onclick = async () => {
    const b = await getBooth(editingBoothId);
    if (!b) return;
    b.day = el('edDay').value.trim() || '미분류';
    b.space = el('edSpace').value.trim();
    b.circleName = el('edName').value.trim() || b.circleName;
    b.authorName = el('edAuthor').value.trim();
    b.circleUrl = el('edCircleUrl').value.trim();
    b.links = {
      ...b.links,
      x: dedupeStrings(el('edXLinks').value.split('\n')),
      pixiv: dedupeStrings(el('edPixivLinks').value.split('\n'))
    };
    b.memo = el('edMemo').value.trim();

    const manualUrl = el('edManualImgUrl').value.trim();
    if (manualUrl) {
      b.images.push({
        url: manualUrl,
        thumbUrl: manualUrl,
        source: 'manual',
        sourceUrl: manualUrl,
        title: '수동 추가 이미지',
        score: 10,
        confidence: 'high',
        approved: true
      });
      b.status = 'found';
      b.needsPrompt = false;
    }

    const file = el('edManualImgFile').files?.[0];
    if (file) {
      const dataUrl = await readFileAsDataUrl(file);
      const fakeUrl = `local://${b.id}/${Date.now()}_${file.name}`;
      await putCachedImage(fakeUrl, dataUrl, file.type || 'image/png');
      b.images.push({
        url: fakeUrl,
        thumbUrl: dataUrl,
        source: 'manual',
        sourceUrl: '',
        title: file.name,
        score: 10,
        confidence: 'high',
        approved: true
      });
      b.status = 'found';
      b.needsPrompt = false;
    }

    await putBooth(b);
    closeModal('editModal');
    await reloadData();
  };

  el('deleteBoothBtn').onclick = async () => {
    if (!editingBoothId) return;
    if (!confirm('이 부스를 목록에서 삭제할까요?')) return;
    await deleteBooth(editingBoothId);
    await deletePlan(editingBoothId);
    closeModal('editModal');
    await reloadData();
  };

  // Logs
  el('clearLogBtn').onclick = async () => {
    await clearLogs();
    el('logBody').innerHTML = '';
  };
  el('toggleLogBtn').onclick = () => el('logBody').classList.toggle('collapsed');
}

async function openEditModal(id) {
  const b = await getBooth(id);
  if (!b) return;
  editingBoothId = b.id;
  el('editTitle').textContent = `부스 편집: ${b.circleName}`;
  el('edDay').value = b.day || '';
  el('edSpace').value = b.space || '';
  el('edName').value = b.circleName || '';
  el('edAuthor').value = b.authorName || '';
  el('edCircleUrl').value = b.circleUrl || '';
  el('edXLinks').value = (b.links?.x || []).join('\n');
  el('edPixivLinks').value = (b.links?.pixiv || []).join('\n');
  el('edMemo').value = b.memo || '';
  el('edManualImgUrl').value = '';
  el('edManualImgFile').value = '';
  openModal('editModal');
}

function renderPromptBatches() {
  const tempSettings = {
    ...settings,
    prompt: {
      language: el('pLang').value,
      batchSize: Number(el('pBatchSize').value) || 10,
      onlyUnresolved: el('pOnlyUnresolved').checked,
      includeJsonSchema: el('pIncludeJson').checked
    }
  };
  const batches = generateGeminiPrompts(booths, tempSettings);
  const container = el('promptBatches');
  if (!batches.length) {
    container.innerHTML = '<p class="hint">프롬프트 생성 대상 부스가 없습니다. (체크박스를 해제하면 전체 부스 기준으로 생성할 수 있습니다.)</p>';
    return;
  }
  container.innerHTML = batches
    .map(
      (b, idx) => `<div class="batch-card">
        <div class="batch-head">
          <strong>배치 ${b.batchIdx}/${b.totalBatches} (${b.booths.length}개 부스)</strong>
          <button class="btn primary small" data-copy-batch="${idx}">📋 복사</button>
        </div>
        <textarea readonly id="batchText_${idx}">${esc(b.text)}</textarea>
      </div>`
    )
    .join('');

  container.querySelectorAll('[data-copy-batch]').forEach((btn) => {
    btn.onclick = () => {
      const idx = btn.dataset.copyBatch;
      const text = el(`batchText_${idx}`).value;
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = '복사됨 ✓';
        setTimeout(() => { btn.textContent = '📋 복사'; }, 1400);
      });
    };
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init();
