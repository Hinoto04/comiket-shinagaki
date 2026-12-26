// Builds a single, self-contained, mobile-friendly, offline-ready HTML report
// with day tabs, lightbox gallery, checklist/budget tracker, and built-in Gemini prompt drawer.
// When a planner bundle is passed, the info gallery / circle marks / walking route are embedded too.
import { COLOR_TAG_MAP, DAY_ORDER } from './constants.js';
import { compareBoothsBySpace } from './scoring.js';

export function buildStandaloneHtml(booths, settings = {}, cachedImageMap = new Map(), planner = null) {
  const embed = settings.images?.embedInHtml !== false;
  const eventCode = settings.eventCode || 'COMIKET';
  const eventTitle = settings.eventTitle || `${eventCode} 부스 인포 모음 (お品書き)`;
  const exportedAt = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });

  const sorted = [...(booths || [])].sort(compareBoothsBySpace);

  const pickImgSrc = (url) => {
    if (!url) return '';
    if (embed && cachedImageMap.has(url)) return cachedImageMap.get(url);
    return url;
  };

  const payload = sorted.map((b) => {
    const approvedImages = (b.images || [])
      .filter((img) => img.approved === true)
      .map((img) => ({
        src: pickImgSrc(img.url),
        originalUrl: img.url,
        source: img.source || '',
        sourceUrl: img.sourceUrl || img.url,
        title: img.title || '',
        caption: img.caption || '',
        confidence: img.confidence || 'medium',
        score: img.score || 0
      }));

    return {
      id: String(b.id),
      circleName: b.circleName || '',
      authorName: b.authorName || '',
      day: b.day || '미분류',
      hall: b.hall || '',
      space: b.space || '',
      genre: b.genre || '',
      colorTag: b.colorTag || '',
      colorHex: COLOR_TAG_MAP[b.colorTag]?.hex || '',
      colorName: COLOR_TAG_MAP[b.colorTag]?.name || '',
      circleUrl: b.circleUrl || '',
      circleCut: pickImgSrc(b.circleCutUrl),
      memo: b.memo || '',
      circleComment: b.circleComment || '',
      isR18: Boolean(b.isR18),
      links: b.links || { x: [], pixiv: [], other: [] },
      images: approvedImages,
      items: b.items || [],
      goods: (b.goods || []).map(({ cover, ...g }) => ({ ...g, cover: (embed && cachedImageMap.get(cover)) || '' })), // their addresses expire, so only stored ones
      status: b.status || 'pending',
      needsPrompt: Boolean(b.needsPrompt || b.status === 'missing' || b.status === 'candidate' || b.status === 'error'),
      attempts: b.attempts || {},
      visited: Boolean(b.visited),
      budgetYen: Number(b.budgetYen || 0)
    };
  });

  // Order available days consistently
  const presentDays = [...new Set(payload.map((b) => b.day))].sort((a, b) => {
    const ia = DAY_ORDER.indexOf(a);
    const ib = DAY_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  // Friends' picks: the infos behind them that are not on a booth card already
  const team = planner?.team?.members?.length ? { me: planner.team.me, members: planner.team.members, booths: planner.team.booths, images: {} } : null;
  if (team) {
    const onCards = new Set(payload.flatMap((b) => b.images.map((im) => im.originalUrl)));
    const keys = [
      ...Object.values(team.booths).flatMap((b) => b.images.map((im) => im.key)),
      ...team.members.flatMap((m) => Object.values(m.picks).flatMap((p) => Object.keys(p.marks)))
    ];
    for (const key of keys) if (!onCards.has(key)) team.images[key] = pickImgSrc(key);
  }

  // Safely escape JSON inside <script> tag
  const safeDataJson = JSON.stringify({
    eventCode,
    eventTitle,
    exportedAt,
    days: presentDays,
    plans: planner?.plans || {},
    plannerPrefs: planner?.prefs || {},
    team,
    booths: payload
  }).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e');

  return `<!DOCTYPE html>
<html lang="ko" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(eventTitle)}</title>
  <style>
    :root {
      --bg: #0f172a;
      --bg-elev: #1e293b;
      --bg-card: #162033;
      --border: #334155;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #3b82f6;
      --accent-soft: rgba(59, 130, 246, 0.16);
      --ok: #10b981;
      --warn: #f59e0b;
      --bad: #ef4444;
      --ai: #a855f7;
      --shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
    }
    html[data-theme="light"] {
      --bg: #f1f5f9;
      --bg-elev: #ffffff;
      --bg-card: #ffffff;
      --border: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
      --accent: #2563eb;
      --accent-soft: rgba(37, 99, 235, 0.1);
      --shadow: 0 6px 20px rgba(15, 23, 42, 0.08);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", "Yu Gothic", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    a { color: #60a5fa; text-decoration: none; }
    html[data-theme="light"] a { color: #2563eb; }
    a:hover { text-decoration: underline; }
    header {
      position: sticky;
      top: 0;
      z-index: 40;
      background: color-mix(in srgb, var(--bg-elev) 92%, transparent);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      padding: 12px 16px;
    }
    .wrap { max-width: 1400px; margin: 0 auto; }
    .top-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .title-group h1 {
      margin: 0;
      font-size: 1.2rem;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .subtitle { font-size: 0.78rem; color: var(--muted); margin-top: 2px; }
    .header-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .btn {
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      border-radius: 10px;
      padding: 7px 12px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .btn:hover { border-color: var(--accent); }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .btn.ai { background: rgba(168, 85, 247, 0.16); border-color: rgba(168, 85, 247, 0.5); color: #d8b4fe; }
    html[data-theme="light"] .btn.ai { color: #7e22ce; }
    .stats {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 10px;
      font-size: 0.78rem;
    }
    .stat-pill {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 10px;
      color: var(--muted);
    }
    .stat-pill strong { color: var(--text); }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-top: 10px;
    }
    .tabs { display: flex; flex-wrap: wrap; gap: 6px; }
    .tab {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted);
      border-radius: 999px;
      padding: 5px 12px;
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
    }
    .tab.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .controls { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
    input[type="search"], select, input[type="number"], textarea {
      background: var(--bg-card);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 0.82rem;
    }
    main { padding: 16px; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
      gap: 14px;
    }
    @media (max-width: 520px) {
      .grid { grid-template-columns: 1fr; }
      .controls { margin-left: 0; width: 100%; }
      .controls input[type="search"] { flex: 1; }
    }
    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 14px;
      box-shadow: var(--shadow);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      transition: transform 0.12s ease, opacity 0.12s ease;
    }
    .card.visited { opacity: 0.62; border-color: rgba(16, 185, 129, 0.5); }
    .card-head {
      padding: 12px 14px;
      display: flex;
      gap: 10px;
      align-items: flex-start;
      border-bottom: 1px solid var(--border);
    }
    .cut-thumb {
      width: 62px;
      height: 88px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: #0b1120;
      flex-shrink: 0;
      cursor: zoom-in;
    }
    .cut-placeholder {
      width: 62px;
      height: 88px;
      border-radius: 6px;
      border: 1px dashed var(--border);
      display: grid;
      place-items: center;
      font-size: 0.7rem;
      color: var(--muted);
      flex-shrink: 0;
    }
    .head-info { flex: 1; min-width: 0; }
    .badges { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 0.7rem;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      border: 1px solid transparent;
    }
    .badge.space { background: var(--accent-soft); color: #93c5fd; border-color: rgba(59,130,246,0.35); }
    html[data-theme="light"] .badge.space { color: #1d4ed8; }
    .badge.day { background: rgba(148,163,184,0.16); color: var(--text); }
    .badge.found { background: rgba(16,185,129,0.18); color: #6ee7b7; }
    html[data-theme="light"] .badge.found { color: #047857; }
    .badge.candidate { background: rgba(245,158,11,0.18); color: #fcd34d; }
    html[data-theme="light"] .badge.candidate { color: #b45309; }
    .badge.missing, .badge.error { background: rgba(239,68,68,0.18); color: #fca5a5; }
    html[data-theme="light"] .badge.missing, html[data-theme="light"] .badge.error { color: #b91c1c; }
    .badge.manual { background: rgba(168,85,247,0.18); color: #d8b4fe; }
    html[data-theme="light"] .badge.manual { color: #7e22ce; }
    .badge.r18 { background: rgba(244,63,94,0.2); color: #fda4af; }
    .dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
    .circle-name { margin: 0; font-size: 1rem; font-weight: 700; word-break: break-word; }
    .author { font-size: 0.78rem; color: var(--muted); }
    .links { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 0.74rem; }
    .link-chip {
      padding: 2px 7px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
    }
    .gallery {
      padding: 10px 14px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 8px;
    }
    .gallery-single { grid-template-columns: 1fr; }
    .img-box {
      position: relative;
      border-radius: 10px;
      overflow: hidden;
      border: 1px solid var(--border);
      background: #0b1120;
    }
    .img-box img {
      width: 100%;
      max-height: 460px;
      object-fit: contain;
      display: block;
      cursor: zoom-in;
      background: #0b1120;
    }
    .img-meta {
      padding: 4px 8px;
      font-size: 0.7rem;
      color: #cbd5e1;
      background: rgba(15, 23, 42, 0.9);
      display: flex;
      justify-content: space-between;
      gap: 6px;
    }
    .empty-info {
      padding: 18px 14px;
      text-align: center;
      color: var(--muted);
      font-size: 0.82rem;
      border-bottom: 1px solid var(--border);
      background: rgba(239, 68, 68, 0.05);
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.78rem;
      border-top: 1px solid var(--border);
    }
    .items-table th, .items-table td {
      padding: 5px 10px;
      border-bottom: 1px solid var(--border);
      text-align: left;
    }
    .items-table th { color: var(--muted); font-weight: 600; background: rgba(148,163,184,0.06); }
    .price-cell { text-align: right !important; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 700; }
    .card-foot {
      margin-top: auto;
      padding: 10px 14px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 6px;
      background: rgba(148,163,184,0.04);
    }
    .foot-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .check-label { display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
    .budget-input { width: 96px; text-align: right; }
    .memo-input { width: 100%; resize: vertical; min-height: 36px; font-size: 0.78rem; }
    .empty-state { text-align: center; padding: 60px 20px; color: var(--muted); }

    /* Lightbox */
    .modal {
      position: fixed;
      inset: 0;
      z-index: 100;
      background: rgba(0, 0, 0, 0.86);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal.open { display: flex; }
    .lightbox-inner {
      max-width: 96vw;
      max-height: 94vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .lightbox-img {
      max-width: 94vw;
      max-height: 82vh;
      object-fit: contain;
      border-radius: 8px;
      background: #111;
    }
    .lightbox-bar {
      display: flex;
      align-items: center;
      gap: 10px;
      color: #e2e8f0;
      font-size: 0.82rem;
      flex-wrap: wrap;
      justify-content: center;
    }
    .drawer-box {
      width: min(860px, 96vw);
      max-height: 90vh;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      overflow: hidden;
    }
    .drawer-box textarea {
      width: 100%;
      flex: 1;
      min-height: 320px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.78rem;
      line-height: 1.5;
    }
    @media print {
      header .toolbar, header .header-actions, .card-foot .memo-input, .modal { display: none !important; }
      header { position: static; }
      .grid { grid-template-columns: repeat(2, 1fr); }
      .card { break-inside: avoid; box-shadow: none; }
    }
    .view-tabs .tab { font-size: 0.9rem; padding: 8px 14px; }
    body.planning .stats, body.planning .toolbar, body.planning #cardView, body.planning #openPromptBtn { display: none; }
    body:not(.planning) #plannerView { display: none; }
    body.planning header { position: static; }
    ${planner?.css || ''}
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <div class="top-row">
        <div class="title-group">
          <h1 id="pageTitle"></h1>
          <div class="subtitle" id="pageSub"></div>
        </div>
        <div class="header-actions">
          <button class="btn ai" id="openPromptBtn">🤖 Gemini 프롬프트</button>
          <button class="btn" id="printBtn">🖨️ 인쇄/PDF</button>
          <button class="btn" id="themeBtn">🌗 테마</button>
        </div>
      </div>
      ${planner ? `<nav class="tabs view-tabs" id="viewTabs" style="margin-top:10px;" aria-label="보기 전환">
        <button class="tab" data-view="cards">📋 부스 카드</button>
        <button class="tab" data-view="gallery">⭕ 살 것 고르기</button>
        <button class="tab" data-view="route">🗺️ 동선</button>
      </nav>` : ''}
      <div class="stats" id="statsBar"></div>
      <div class="toolbar">
        <div class="tabs" id="dayTabs"></div>
        <div class="controls">
          <input type="search" id="searchInput" placeholder="서클명·작가·위치·품목·메모 검색" />
          <select id="statusFilter">
            <option value="all">상태: 전체</option>
            <option value="found">시나가키 확보</option>
            <option value="candidate">후보 이미지</option>
            <option value="unresolved">미확인 / Gemini 대상</option>
            <option value="manual">수동/Gemini 보완</option>
            <option value="visited">방문 완료만</option>
            <option value="unvisited">미방문만</option>
          </select>
          <select id="sortSelect">
            <option value="space">정렬: 위치순</option>
            <option value="name">정렬: 서클명순</option>
            <option value="status">정렬: 상태순</option>
            <option value="budget">정렬: 예산 높은순</option>
          </select>
        </div>
      </div>
    </div>
  </header>

  <main class="wrap" id="cardView">
    <div class="grid" id="grid"></div>
    <div class="empty-state" id="emptyState" style="display:none;">조건에 맞는 부스가 없습니다.</div>
  </main>
  ${planner ? '<main class="wrap" id="plannerView"></main>' : ''}

  <div class="modal" id="lightbox">
    <div class="lightbox-inner">
      <img class="lightbox-img" id="lbImg" alt="Shinagaki preview" />
      <div class="lightbox-bar">
        <button class="btn" id="lbPrev">← 이전</button>
        <span id="lbCaption"></span>
        <a id="lbSource" target="_blank" rel="noopener" class="btn">원본 열기 ↗</a>
        <button class="btn" id="lbNext">다음 →</button>
        <button class="btn" id="lbClose">닫기 (Esc)</button>
      </div>
    </div>
  </div>

  <div class="modal" id="promptModal">
    <div class="drawer-box">
      <div class="top-row">
        <strong>🤖 미수집 부스 탐색용 Gemini 프롬프트</strong>
        <div style="display:flex; gap:6px; align-items:center;">
          <select id="promptLang">
            <option value="ko">한국어</option>
            <option value="ja">日本語</option>
            <option value="en">English</option>
          </select>
          <button class="btn primary" id="copyPromptBtn">복사</button>
          <button class="btn" id="closePromptBtn">닫기</button>
        </div>
      </div>
      <div class="subtitle" id="promptInfo"></div>
      <textarea id="promptText" readonly></textarea>
    </div>
  </div>

  <script id="shinagaki-data" type="application/json">${safeDataJson}</script>
  ${planner ? `<script>${planner.venueJs}</script>\n  <script>${planner.appJs}</script>` : ''}
  <script>
    (() => {
      const DATA = JSON.parse(document.getElementById('shinagaki-data').textContent);
      const STORE_KEY = 'shinagaki_state_' + (DATA.eventCode || 'default');
      const saved = (() => {
        try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; }
      })();
      if (saved.theme) document.documentElement.setAttribute('data-theme', saved.theme);

      const userState = saved.booths || {};
      // Marks made in this browser win unless the exported file carries a newer edit of the same booth.
      const plans = { ...DATA.plans };
      for (const [id, p] of Object.entries(saved.plans || {})) {
        if (!plans[id] || (p.updatedAt || 0) >= (plans[id].updatedAt || 0)) plans[id] = p;
      }
      let plannerPrefs = saved.plannerPrefs || DATA.plannerPrefs;
      // The same goes for how a day was divided between friends.
      const split = { ...DATA.plannerPrefs.split };
      for (const [day, d] of Object.entries(plannerPrefs.split || {})) {
        if (!split[day] || (d.updatedAt || 0) >= (split[day].updatedAt || 0)) split[day] = d;
      }
      plannerPrefs = { ...plannerPrefs, split };
      let view = saved.view || 'cards';
      let activeDay = 'all';
      let lbList = [];
      let lbIndex = 0;

      const STATUS_MAP = {
        found: { label: '✅ 확보', cls: 'found', order: 1 },
        manual: { label: '🤖 Gemini보완', cls: 'manual', order: 2 },
        candidate: { label: '⚠️ 후보', cls: 'candidate', order: 3 },
        missing: { label: '❌ 미확인', cls: 'missing', order: 4 },
        error: { label: '⛔ 오류', cls: 'error', order: 5 },
        pending: { label: '⏳ 대기', cls: 'candidate', order: 6 }
      };

      const elTitle = document.getElementById('pageTitle');
      const elSub = document.getElementById('pageSub');
      const elStats = document.getElementById('statsBar');
      const elTabs = document.getElementById('dayTabs');
      const elGrid = document.getElementById('grid');
      const elEmpty = document.getElementById('emptyState');
      const elSearch = document.getElementById('searchInput');
      const elStatus = document.getElementById('statusFilter');
      const elSort = document.getElementById('sortSelect');

      elTitle.textContent = DATA.eventTitle;
      elSub.textContent = '생성 시각: ' + DATA.exportedAt + ' · 총 ' + DATA.booths.length + '개 부스';

      const boothById = new Map(DATA.booths.map((b) => [b.id, b]));
      function defaultState(b) {
        const itemSum = (b.items || []).reduce((s, it) => s + (Number(it.price) || 0), 0);
        return {
          visited: Boolean(b.visited),
          budgetYen: Number(b.budgetYen) || itemSum || 0,
          memo: b.memo || ''
        };
      }
      // Store only what the user changed, so a re-exported file can still show its newer memo/budget.
      function changedStates() {
        return Object.fromEntries(Object.entries(userState).filter(([id, st]) => {
          const b = boothById.get(id);
          if (!b) return true;
          const d = defaultState(b);
          return st.visited !== d.visited || st.budgetYen !== d.budgetYen || st.memo !== d.memo;
        }));
      }

      function persist() {
        try {
          localStorage.setItem(STORE_KEY, JSON.stringify({
            theme: document.documentElement.getAttribute('data-theme'),
            booths: changedStates(),
            plans,
            plannerPrefs,
            view
          }));
          return true;
        } catch {
          return false;
        }
      }

      function getBoothState(b) {
        if (!userState[b.id]) userState[b.id] = defaultState(b);
        return userState[b.id];
      }

      function esc(s) {
        return String(s || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function renderTabs() {
        const tabs = [{ key: 'all', label: '전체', count: DATA.booths.length }];
        for (const d of DATA.days) {
          tabs.push({ key: d, label: d, count: DATA.booths.filter((b) => b.day === d).length });
        }
        elTabs.innerHTML = tabs.map((t) =>
          '<button class="tab ' + (activeDay === t.key ? 'active' : '') + '" data-day="' + esc(t.key) + '">' +
          esc(t.label) + ' (' + t.count + ')</button>'
        ).join('');
        elTabs.querySelectorAll('.tab').forEach((btn) => {
          btn.onclick = () => { activeDay = btn.dataset.day; renderTabs(); render(); };
        });
      }

      function renderStats() {
        const total = DATA.booths.length;
        const found = DATA.booths.filter((b) => b.status === 'found' || b.status === 'manual').length;
        const candidate = DATA.booths.filter((b) => b.status === 'candidate').length;
        const missing = DATA.booths.filter((b) => b.status === 'missing' || b.status === 'error').length;
        let visited = 0;
        let budgetTotal = 0;
        for (const b of DATA.booths) {
          const st = getBoothState(b);
          if (st.visited) visited++;
          budgetTotal += Number(st.budgetYen) || 0;
        }
        elStats.innerHTML = [
          ['전체 부스', total],
          ['확보/보완', found],
          ['후보', candidate],
          ['미확인', missing],
          ['방문 완료', visited + '/' + total],
          ['예상 총액', '¥' + budgetTotal.toLocaleString()]
        ].map(([k, v]) => '<span class="stat-pill">' + k + ' <strong>' + v + '</strong></span>').join('');
      }

      function getFiltered() {
        const q = elSearch.value.trim().toLowerCase();
        const stFilter = elStatus.value;
        const list = DATA.booths.filter((b) => {
          if (activeDay !== 'all' && b.day !== activeDay) return false;
          const ust = getBoothState(b);
          if (stFilter === 'found' && b.status !== 'found') return false;
          if (stFilter === 'candidate' && b.status !== 'candidate') return false;
          if (stFilter === 'manual' && b.status !== 'manual') return false;
          if (stFilter === 'unresolved' && !(b.needsPrompt || b.status === 'missing' || b.status === 'candidate' || b.status === 'error')) return false;
          if (stFilter === 'visited' && !ust.visited) return false;
          if (stFilter === 'unvisited' && ust.visited) return false;
          if (q) {
            const hay = [
              b.circleName, b.authorName, b.space, b.day, b.genre,
              b.circleComment, ust.memo,
              ...(b.items || []).map((i) => i.name + ' ' + i.note),
              ...b.goods.map((g) => g.name + ' ' + g.note + ' ' + g.tags)
            ].join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const mode = elSort.value;
        if (mode === 'name') list.sort((a, b) => a.circleName.localeCompare(b.circleName, 'ja'));
        else if (mode === 'status') list.sort((a, b) => (STATUS_MAP[a.status]?.order || 9) - (STATUS_MAP[b.status]?.order || 9));
        else if (mode === 'budget') list.sort((a, b) => (getBoothState(b).budgetYen || 0) - (getBoothState(a).budgetYen || 0));
        return list;
      }

      function render() {
        renderStats();
        const list = getFiltered();
        elEmpty.style.display = list.length ? 'none' : 'block';
        elGrid.innerHTML = list.map((b) => {
          const ust = getBoothState(b);
          const sm = STATUS_MAP[b.status] || STATUS_MAP.pending;
          const cutHtml = b.circleCut
            ? '<img class="cut-thumb" src="' + esc(b.circleCut) + '" alt="cut" loading="lazy" data-lb-single="' + esc(b.circleCut) + '" data-lb-title="' + esc(b.circleName + ' (서클컷)') + '" data-lb-url="' + esc(b.circleUrl) + '" />'
            : '<div class="cut-placeholder">CUT</div>';
          const colorDot = b.colorHex ? '<span class="dot" style="background:' + b.colorHex + '" title="' + esc(b.colorName) + '"></span>' : '';

          const linkChips = [];
          if (b.circleUrl) linkChips.push('<a class="link-chip" href="' + esc(b.circleUrl) + '" target="_blank" rel="noopener">circle.ms ↗</a>');
          (b.links?.x || []).slice(0, 1).forEach((u) => linkChips.push('<a class="link-chip" href="' + esc(u) + '" target="_blank" rel="noopener">X ↗</a>'));
          (b.links?.pixiv || []).slice(0, 1).forEach((u) => linkChips.push('<a class="link-chip" href="' + esc(u) + '" target="_blank" rel="noopener">pixiv ↗</a>'));
          (b.links?.other || []).slice(0, 2).forEach((u) => linkChips.push('<a class="link-chip" href="' + esc(u) + '" target="_blank" rel="noopener">외부 ↗</a>'));

          let bodyHtml = '';
          if (b.images.length > 0) {
            bodyHtml += '<div class="gallery ' + (b.images.length === 1 ? 'gallery-single' : '') + '">' +
              b.images.map((im, idx) =>
                '<div class="img-box">' +
                  '<img src="' + esc(im.src) + '" alt="' + esc(im.title) + '" loading="lazy" data-booth="' + esc(b.id) + '" data-img-idx="' + idx + '" />' +
                  '<div class="img-meta"><span>' + esc(im.source) + (im.confidence === 'high' ? ' ★' : '') + '</span>' +
                  '<a href="' + esc(im.sourceUrl || im.originalUrl) + '" target="_blank" rel="noopener">출처 ↗</a></div>' +
                '</div>'
              ).join('') +
            '</div>';
          } else {
            bodyHtml += '<div class="empty-info">수집된 시나가키 이미지가 없습니다.<br>상단 <strong>🤖 Gemini 프롬프트</strong> 버튼으로 탐색해 보세요.</div>';
          }

          if ((b.items || []).length > 0) {
            bodyHtml += '<table class="items-table"><thead><tr><th>품목</th><th>구분</th><th class="price-cell">가격</th></tr></thead><tbody>' +
              b.items.map((it) =>
                '<tr><td>' + esc(it.name) + (it.note ? ' <span style="color:var(--muted);font-size:0.72rem">(' + esc(it.note) + ')</span>' : '') +
                '</td><td>' + esc(it.type || '-') + '</td><td class="price-cell">' + (it.price ? '¥' + Number(it.price).toLocaleString() : '-') + '</td></tr>'
              ).join('') +
              '</tbody></table>';
          }
          if (b.goods.length > 0) {
            bodyHtml += '<table class="items-table"><thead><tr><th>circle.ms 판매 목록</th><th>사이즈</th><th class="price-cell">가격</th></tr></thead><tbody>' +
              b.goods.map((g) =>
                '<tr><td>' + (g.isNew ? '🆕 ' : '') + esc(g.name) + (g.note ? ' <span style="color:var(--muted);font-size:0.72rem">' + esc(g.note) + '</span>' : '') +
                '</td><td>' + esc([g.size, /^[0-9]+$/.test(g.pages) ? g.pages + '쪽' : g.pages].filter(Boolean).join(' ') || '-') + '</td><td class="price-cell">' + (g.price ? '¥' + Number(g.price).toLocaleString() : esc(g.priceText || '-')) + '</td></tr>'
              ).join('') +
              '</tbody></table>';
          }

          return '<article class="card ' + (ust.visited ? 'visited' : '') + '" data-card="' + esc(b.id) + '">' +
            '<div class="card-head">' + cutHtml +
              '<div class="head-info">' +
                '<div class="badges">' +
                  '<span class="badge day">' + colorDot + esc(b.day) + '</span>' +
                  (b.space ? '<span class="badge space">' + esc(b.space) + '</span>' : '') +
                  '<span class="badge ' + sm.cls + '">' + sm.label + '</span>' +
                  (b.isR18 ? '<span class="badge r18">R-18</span>' : '') +
                '</div>' +
                '<h2 class="circle-name">' + esc(b.circleName) + '</h2>' +
                (b.authorName ? '<div class="author">' + esc(b.authorName) + '</div>' : '') +
                '<div class="links">' + linkChips.join('') + '</div>' +
              '</div>' +
            '</div>' +
            bodyHtml +
            '<div class="card-foot">' +
              '<div class="foot-row">' +
                '<label class="check-label"><input type="checkbox" class="visit-chk" data-id="' + esc(b.id) + '" ' + (ust.visited ? 'checked' : '') + ' /> 방문 완료</label>' +
                '<label style="font-size:0.78rem;color:var(--muted);">예산 ¥ <input type="number" min="0" step="100" class="budget-input" data-id="' + esc(b.id) + '" value="' + (Number(ust.budgetYen) || 0) + '" /></label>' +
              '</div>' +
              '<textarea class="memo-input" data-id="' + esc(b.id) + '" placeholder="메모 (구매할 품목, 구매 제한 등)">' + esc(ust.memo) + '</textarea>' +
            '</div>' +
          '</article>';
        }).join('');

        // Bind events
        elGrid.querySelectorAll('.visit-chk').forEach((chk) => {
          chk.onchange = () => {
            const b = DATA.booths.find((x) => x.id === chk.dataset.id);
            const ust = getBoothState(b);
            ust.visited = chk.checked;
            chk.closest('.card').classList.toggle('visited', ust.visited);
            persist();
            renderStats();
          };
        });
        elGrid.querySelectorAll('.budget-input').forEach((inp) => {
          inp.onchange = () => {
            const b = DATA.booths.find((x) => x.id === inp.dataset.id);
            getBoothState(b).budgetYen = Number(inp.value) || 0;
            persist();
            renderStats();
          };
        });
        elGrid.querySelectorAll('.memo-input').forEach((ta) => {
          ta.oninput = () => {
            const b = DATA.booths.find((x) => x.id === ta.dataset.id);
            getBoothState(b).memo = ta.value;
            persist();
          };
        });
        elGrid.querySelectorAll('img[data-booth]').forEach((img) => {
          img.onclick = () => {
            const b = DATA.booths.find((x) => x.id === img.dataset.booth);
            if (!b) return;
            openLightbox(
              b.images.map((im) => ({ src: im.src, title: b.circleName + ' · ' + (im.title || im.source), url: im.sourceUrl || im.originalUrl })),
              Number(img.dataset.imgIdx) || 0
            );
          };
        });
        elGrid.querySelectorAll('img[data-lb-single]').forEach((img) => {
          img.onclick = () => openLightbox([{ src: img.dataset.lbSingle, title: img.dataset.lbTitle, url: img.dataset.lbUrl }], 0);
        });
      }

      // Lightbox
      const lb = document.getElementById('lightbox');
      const lbImg = document.getElementById('lbImg');
      const lbCap = document.getElementById('lbCaption');
      const lbSrc = document.getElementById('lbSource');
      function openLightbox(items, idx) {
        lbList = items;
        lbIndex = idx;
        updateLb();
        lb.classList.add('open');
      }
      function updateLb() {
        const it = lbList[lbIndex];
        if (!it) return;
        lbImg.src = it.src;
        lbCap.textContent = (it.title || '') + ' (' + (lbIndex + 1) + '/' + lbList.length + ')';
        lbSrc.href = it.url || it.src;
      }
      document.getElementById('lbClose').onclick = () => lb.classList.remove('open');
      document.getElementById('lbPrev').onclick = () => { lbIndex = (lbIndex - 1 + lbList.length) % lbList.length; updateLb(); };
      document.getElementById('lbNext').onclick = () => { lbIndex = (lbIndex + 1) % lbList.length; updateLb(); };
      lb.onclick = (e) => { if (e.target === lb) lb.classList.remove('open'); };
      window.addEventListener('keydown', (e) => {
        if (!lb.classList.contains('open')) return;
        if (e.key === 'Escape') lb.classList.remove('open');
        if (e.key === 'ArrowLeft') document.getElementById('lbPrev').click();
        if (e.key === 'ArrowRight') document.getElementById('lbNext').click();
      });

      // Gemini Prompt Drawer
      const pModal = document.getElementById('promptModal');
      const pText = document.getElementById('promptText');
      const pInfo = document.getElementById('promptInfo');
      const pLang = document.getElementById('promptLang');
      function buildPrompt() {
        const targets = DATA.booths.filter((b) => b.needsPrompt || b.status === 'missing' || b.status === 'candidate' || b.status === 'error');
        const lang = pLang.value;
        pInfo.textContent = '미확인/후보 부스 ' + targets.length + '개를 기준으로 프롬프트를 생성했습니다.';
        if (!targets.length) { pText.value = '모든 부스의 시나가키가 확보되었습니다!'; return; }
        const list = targets.map((b, i) => {
          const urls = [b.circleUrl, ...(b.links?.x || []), ...(b.links?.pixiv || [])].filter(Boolean).join(', ');
          return (i + 1) + '. [ID:' + b.id + '] ' + b.day + ' | ' + (b.space || '위치미상') + ' | ' + b.circleName + (urls ? '\\n   링크: ' + urls : '');
        }).join('\\n');
        if (lang === 'ja') {
          pText.value = DATA.eventCode + 'の以下のサークルについて、お品書き（頒布物・価格）をWeb検索で調べてください。推測はせず未公開は「未公開」と記載し、出典URLを添えてください。\\n\\n' + list;
        } else if (lang === 'en') {
          pText.value = 'Please search for the publicly posted booth menu (お品書き / price list) for these ' + DATA.eventCode + ' circles. Do not guess; mark unpublished items clearly and include source URLs.\\n\\n' + list;
        } else {
          pText.value = '아래 ' + DATA.eventCode + ' 부스들의 최신 인포/시나가키(お品書き・品書き・頒布物・가격)를 웹 검색으로 찾아 정리해 주세요. 추측하지 말고 확인된 품목·가격(¥)·출처 URL만 작성해 주세요. 미공개라면 미공개라고 표시해 주세요.\\n\\n' + list;
        }
      }
      document.getElementById('openPromptBtn').onclick = () => { buildPrompt(); pModal.classList.add('open'); };
      document.getElementById('closePromptBtn').onclick = () => pModal.classList.remove('open');
      pLang.onchange = buildPrompt;
      document.getElementById('copyPromptBtn').onclick = () => {
        navigator.clipboard.writeText(pText.value).then(() => {
          const btn = document.getElementById('copyPromptBtn');
          btn.textContent = '복사됨 ✓';
          setTimeout(() => { btn.textContent = '복사'; }, 1500);
        });
      };

      document.getElementById('printBtn').onclick = () => window.print();
      document.getElementById('themeBtn').onclick = () => {
        const cur = document.documentElement.getAttribute('data-theme');
        document.documentElement.setAttribute('data-theme', cur === 'light' ? 'dark' : 'light');
        persist();
      };
      elSearch.oninput = render;
      elStatus.onchange = render;
      elSort.onchange = render;

      // Shopping planner views (info gallery + route), present only when exported with the planner
      const plannerRoot = document.getElementById('plannerView');
      if (plannerRoot && window.ShinagakiPlanner) {
        const srcByKey = new Map(Object.entries(DATA.team?.images || {}));
        const plannerBooths = DATA.booths.map((b) => {
          b.images.forEach((im) => srcByKey.set(im.originalUrl, im.src));
          if (b.circleCut) srcByKey.set('cut:' + b.id, b.circleCut);
          const goods = b.goods.map((g, i) => {
            const key = g.cover && 'good:' + b.id + ':' + i;
            if (key) srcByKey.set(key, g.cover);
            return { ...g, cover: key };
          });
          return {
            ...b,
            cut: b.circleCut ? 'cut:' + b.id : '',
            goods,
            images: b.images.map((im) => ({
              key: im.originalUrl,
              title: im.title,
              source: im.source,
              sourceUrl: /^https?:/.test(im.sourceUrl || '') ? im.sourceUrl : ''
            }))
          };
        });
        const planner = window.ShinagakiPlanner.mount(plannerRoot, {
          booths: plannerBooths,
          team: DATA.team,
          plans,
          prefs: plannerPrefs,
          eventCode: DATA.eventCode,
          resolveSrc: (key) => srcByKey.get(key) || '',
          savePlan: () => persist(),
          savePrefs: (p) => { plannerPrefs = p; persist(); },
          getVisited: (id) => getBoothState(boothById.get(id)).visited,
          setVisited: (id, on) => { getBoothState(boothById.get(id)).visited = on; persist(); },
          getMemo: (id) => getBoothState(boothById.get(id)).memo,
          notices: persist() ? [] : ['이 브라우저는 저장 기능을 막고 있어, 여기서 바꾼 체크와 동그라미는 창을 닫으면 사라집니다.']
        });
        const tabs = document.querySelectorAll('#viewTabs .tab');
        const showView = (next) => {
          view = next;
          document.body.classList.toggle('planning', view !== 'cards');
          tabs.forEach((t) => {
            t.classList.toggle('active', t.dataset.view === view);
            t.setAttribute('aria-pressed', String(t.dataset.view === view));
          });
          if (view === 'cards') render();
          else planner.show(view);
          persist();
          window.scrollTo(0, 0);
        };
        tabs.forEach((t) => { t.onclick = () => showView(t.dataset.view); });
        renderTabs();
        showView(['cards', 'gallery', 'route'].includes(view) ? view : 'cards');
        if (view !== 'cards') renderStats();
        return;
      }

      renderTabs();
      render();
    })();
  </script>
</body>
</html>`;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
