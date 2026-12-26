// Shopping planner UI: info gallery, circle-the-item viewer, and walking route.
//
// Classic script on purpose (no import/export): used by ui/planner.html inside the extension and
// inlined verbatim into the exported offline HTML. Persistence is injected by the host page.
(() => {
  const V = globalThis.ShinagakiVenue;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DAY_ORDER = ['1일차', '2일차', '3일차', '4일차', '미분류'];
  const TAP_PX = 10;
  const PERSON_COLORS = ['#e11d48', '#2563eb', '#047857', '#b45309', '#7c3aed', '#0e7490', '#be185d', '#4d7c0f', '#475569', '#9a3412'];

  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k in node && typeof v !== 'string') node[k] = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }
  function s(tag, attrs, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    node.append(...kids.flat());
    return node;
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const dayOf = (b) => b.day || '미분류';
  const dayRank = (d) => (DAY_ORDER.includes(d) ? DAY_ORDER.indexOf(d) : 99);

  /**
   * opts: {
   *   booths:   [{ id, circleName, authorName, day, hall, space, colorHex, circleUrl, cut, items, images:[{ key, title, source, sourceUrl }],
   *               goods: [{ name, price, priceText, size, pages, genre, isNew, note, tags, cover }] }],   registered on circle.ms
   *   plans:    { [boothId]: { checked, auto, pin, buy, marks: { [imageKey]: [{ x, y, rx, ry, ar }] }, updatedAt } },
   *             buy = what to purchase, one item per line
   *   prefs:    { day, zoneOrder: [], reversed: [],
   *               person: 'all' | personId,
   *               split: { [day]: { attend: [personId], who: { [boothId]: personId | 'each' }, lock: { [boothId]: true }, updatedAt } },
   *               routes: { [friendId]: { zoneOrder, reversed, pins } }, done: { [personId]: { [boothId]: true } } },
   *   team:     { me: { id, name }, members: [{ id, name, picks: { [boothId]: { buy, marks } }, route }], booths: { [id]: booth } },
   *             friends' picks and the booths only they have; meSuffix is put behind the user's own name
   *   eventCode, resolveSrc(key) → string|Promise<string>, savePlan(id, plan), savePrefs(prefs),
   *   getVisited(id), setVisited(id, bool), getMemo(id), notices: [Node|string], galleryNotice() → string, onChange(),
   *   hints: { empty, image, place }   what to do when there are no booths / a picture is missing / a booth has no place,
   *   boothActions(booth) → [Node]     extra buttons for a booth,
   *   onLayer(close), onLayerClosed()  a full-screen layer opened / closed (the phone's back button closes it)
   * }
   */
  function mount(root, opts) {
    const plans = opts.plans;
    const hints = {
      empty: '먼저 대시보드에서 부스 목록과 인포를 수집해 주세요.',
      image: '대시보드에서 [이미지 오프라인 캐시]를 실행해 보세요.',
      place: '대시보드의 [편집]에서 위치를 확인해 주세요.',
      ...opts.hints
    };
    const prefs = { day: '', zoneOrder: [], reversed: [], ...opts.prefs };
    let view = 'gallery';
    let filter = opts.booths.some((b) => b.images.length) ? 'info' : 'all';
    let query = '';
    let galleryDay = 'all';
    let shown = [];
    const tiles = new Map();
    let viewer = null;

    root.classList.add('pl-root');

    // ---------- people ----------
    const me = { me: true, color: PERSON_COLORS[0] };
    let people = [me];
    let booths = []; // the user's own, then those only friends have (guest: true)
    function setBooths(own, team) {
      me.id = team?.me.id || 'me';
      me.name = team?.me.name || '나';
      me.label = team?.me.name ? team.me.name + (opts.meSuffix || '') : '나';
      people = [me, ...(team?.members || []).map((m, i) => ({ ...m, label: m.name, color: PERSON_COLORS[(i + 1) % PERSON_COLORS.length] }))];
      const ids = new Set(own.map((b) => b.id));
      const guests = Object.entries(team?.booths || {})
        .filter(([id]) => !ids.has(id))
        .map(([id, b]) => ({ ...b, id, guest: true }));
      booths = [...own, ...guests].map((b) => {
        // An info that a friend circled is shown even if the user has not adopted it.
        const have = new Set(b.images.map((im) => im.key));
        const extra = new Set(people.flatMap((p) => Object.keys(p.picks?.[b.id]?.marks || {})).filter((key) => !have.has(key)));
        return extra.size ? { ...b, images: [...b.images, ...[...extra].map((key) => ({ key, title: '', source: '', sourceUrl: '' }))] } : b;
      });
    }
    setBooths(opts.booths, opts.team);
    const hasTeam = () => people.length > 1;
    const dot = (p) => h('i', { class: 'pl-dot', style: `background:${p.color}` });

    // ---------- plan state ----------
    const planOf = (id) => plans[id] || { checked: false, auto: false, pin: 0, marks: {} };
    const isChecked = (b) => Boolean(plans[b.id]?.checked);
    const marksOf = (b, key) => plans[b.id]?.marks?.[key] || [];
    const markCount = (b) => b.images.reduce((n, im) => n + marksOf(b, im.key).length, 0);
    const days = (list) => [...new Set(list.map(dayOf))].sort((a, b) => dayRank(a) - dayRank(b));
    const memoOf = (b) => (b.guest ? '' : opts.getMemo?.(b.id)?.trim() || '');

    function updatePlan(id, fn) {
      const p = structuredClone(planOf(id));
      p.marks = p.marks || {};
      fn(p);
      p.updatedAt = Date.now();
      plans[id] = p;
      opts.savePlan(id, p);
      tiles.get(id)?.refresh();
      if (view === 'gallery' && !viewer) renderGalleryBar();
      else refreshSummary();
      opts.onChange?.();
    }
    function setChecked(id, on) {
      updatePlan(id, (p) => {
        p.checked = on;
        p.auto = false;
        if (!on) p.pin = 0;
      });
    }
    // Circling or writing an item checks the booth; removing all of them undoes only that automatic check.
    function autoCheck(p) {
      const any = Boolean(p.buy?.trim()) || Object.values(p.marks).some((m) => m.length);
      if (any && !p.checked) {
        p.checked = true;
        p.auto = true;
      } else if (!any && p.auto) {
        p.checked = false;
        p.auto = false;
        p.pin = 0;
      }
    }
    function setMarks(id, key, marks) {
      updatePlan(id, (p) => {
        if (marks.length) p.marks[key] = marks;
        else delete p.marks[key];
        autoCheck(p);
      });
    }
    const buyOf = (b) => plans[b.id]?.buy || '';
    const toLines = (text) => (text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const buyLines = (b) => toLines(buyOf(b));
    const itemText = (it) => `${it.name}${it.price ? ` ¥${Number(it.price).toLocaleString()}` : ''}`;
    const priceOf = (g) => (g.price ? `¥${Number(g.price).toLocaleString()}` : g.priceText || '');
    const detailOf = (g) => [g.isNew ? '신간' : '', g.size, /^\d+$/.test(g.pages || '') ? `${g.pages}쪽` : g.pages, g.genre].filter(Boolean).join(' · ');

    // What each person wants. The user's own answers come from the plan, friends' from their files.
    const wants = (p, b) => (p.me ? isChecked(b) : Boolean(p.picks[b.id]));
    const wantedBy = (b) => people.filter((p) => wants(p, b));
    const friendsOf = (b) => people.filter((p) => !p.me && wants(p, b));
    const linesOf = (p, b) => (p.me ? buyLines(b) : toLines(p.picks[b.id]?.buy));
    const marksBy = (p, b, key) => (p.me ? marksOf(b, key) : p.picks[b.id]?.marks[key] || []);
    const circlesOf = (p, b) => b.images.flatMap((im) => marksBy(p, b, im.key).map((m) => ({ im, m })));
    /** One line per person: who wants something here, and what. */
    function wantLine(p, b) {
      const n = circlesOf(p, b).length;
      const text = [linesOf(p, b).join(', '), n ? `동그라미 ${n}` : ''].filter(Boolean).join(' · ');
      return h('div', { class: 'pl-want' }, h('b', null, dot(p), p.label), text || '살 물건을 적지 않음');
    }

    // ---------- images ----------
    const srcCache = new Map();
    const resolve = (key) => {
      if (!srcCache.has(key)) srcCache.set(key, Promise.resolve(opts.resolveSrc(key)));
      return srcCache.get(key);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          observer.unobserve(e.target);
          loadInto(e.target);
        }
      },
      { rootMargin: '700px' }
    );
    function loadInto(img) {
      resolve(img.dataset.key).then((src) => {
        if (src) img.src = src;
        else img.dispatchEvent(new Event('error'));
      });
    }
    function lazyImg(key, props) {
      const img = h('img', { class: 'pl-img', draggable: 'false', decoding: 'async', ...props });
      img.dataset.key = key;
      observer.observe(img);
      return img;
    }

    function ellipses(marks, color) {
      return marks.flatMap((m) => [
        s('ellipse', { cx: m.x, cy: m.y, rx: m.rx, ry: m.ry, class: 'pl-halo' }),
        s('ellipse', { cx: m.x, cy: m.y, rx: m.rx, ry: m.ry, ...(color ? { class: 'pl-ring other', style: `stroke:${color}` } : { class: 'pl-ring' }) })
      ]);
    }
    const friendRings = (b, key) => friendsOf(b).flatMap((p) => ellipses(marksBy(p, b, key), p.color));
    const rings = (b, key) => [...friendRings(b, key), ...ellipses(marksOf(b, key))];
    const overlay = (kids) => s('svg', { class: 'pl-overlay', viewBox: '0 0 1 1', preserveAspectRatio: 'none' }, kids);

    /** Area around a circle, wide enough to keep the caption/price printed next to the item. */
    function cropBox(mark, height) {
      const rw = clamp(mark.rx * 2.8, 0.08, 1);
      const rh = clamp(mark.ry * 2.7, 0.05, 1);
      const aspect = (rw * (mark.ar || 0.7)) / rh;
      const w = Math.min(height * aspect, height * 2.4);
      return { rw, rh, x0: clamp(mark.x - rw / 2, 0, 1 - rw), y0: clamp(mark.y - rh / 2, 0, 1 - rh), w, h: w / aspect };
    }
    /** Cut-out of the circled part, so the route list shows exactly what to buy. */
    function crop(b, im, mark, height, onclick) {
      const c = cropBox(mark, height);
      const img = h('img', {
        class: 'pl-crop-img',
        alt: '동그라미 친 부분',
        draggable: 'false',
        style: `width:${c.w / c.rw}px;left:${(-c.x0 * c.w) / c.rw}px;top:${(-c.y0 * c.h) / c.rh}px`
      });
      img.dataset.key = im.key;
      loadInto(img);
      return h('button', { type: 'button', class: 'pl-crop', style: `width:${c.w}px;height:${c.h}px`, title: '인포에서 보기', onclick }, img);
    }
    /** Full info image with circled marks overlaid, used on the route screen so prices stay visible. */
    function infoThumb(b, im, idx, marks, color, onclick) {
      const img = h('img', { class: 'pl-info-thumb-img', alt: `${b.circleName} 인포 ${idx + 1}`, draggable: 'false' });
      const svg = overlay(ellipses(marks, color));
      svg.style.visibility = 'hidden';
      const btn = h(
        'button',
        { type: 'button', class: 'pl-info-thumb', title: '인포에서 보기', onclick },
        img,
        svg,
        b.images.length > 1 ? h('span', { class: 'pl-count' }, `${idx + 1}/${b.images.length}`) : null
      );
      img.addEventListener('load', () => {
        svg.style.visibility = '';
      });
      img.addEventListener('error', () => {
        btn.classList.add('broken');
      });
      img.dataset.key = im.key;
      loadInto(img);
      return btn;
    }
    /** Full info image rendered to a compact canvas with circled marks baked in so printing matches every browser. */
    function infoCanvas(im, markSets, pending) {
      const canvas = h('canvas', { class: 'pl-doc-info-img' });
      pending.push(
        resolve(im.key)
          .then((src) => {
            if (!src) throw new Error('missing');
            const img = new Image();
            img.src = src;
            return img.decode().then(() => img);
          })
          .then((img) => {
            const [nw, nh] = [img.naturalWidth, img.naturalHeight];
            const scale = Math.min(1, 800 / Math.max(nw, nh));
            const w = Math.max(1, Math.round(nw * scale));
            const hPx = Math.max(1, Math.round(nh * scale));
            canvas.width = w;
            canvas.height = hPx;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, hPx);
            ctx.drawImage(img, 0, 0, w, hPx);
            for (const { marks, color, dashed } of markSets) {
              for (const m of marks) {
                const haloW = Math.max(4, w * 0.015);
                const lineW = Math.max(2.5, w * 0.008);
                ctx.save();
                ctx.beginPath();
                ctx.ellipse(m.x * w, m.y * hPx, m.rx * w, m.ry * hPx, 0, 0, Math.PI * 2);
                ctx.setLineDash([]);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
                ctx.lineWidth = haloW;
                ctx.stroke();
                ctx.beginPath();
                ctx.ellipse(m.x * w, m.y * hPx, m.rx * w, m.ry * hPx, 0, 0, Math.PI * 2);
                ctx.setLineDash(dashed ? [lineW * 3, lineW * 2] : []);
                ctx.strokeStyle = color;
                ctx.lineWidth = lineW;
                ctx.stroke();
                ctx.restore();
              }
            }
          })
          .catch(() => canvas.replaceWith(h('div', { class: 'pl-doc-nocrop' }, '인포 이미지를 불러오지 못함')))
      );
      return canvas;
    }

    // ---------- shared bits ----------
    const spaceText = (b) => b.space || '위치 미상';
    function checkButton(b, cls = '') {
      const input = h('input', { type: 'checkbox', checked: isChecked(b) });
      input.addEventListener('change', () => setChecked(b.id, input.checked));
      return h('label', { class: `pl-check ${cls}` }, input, h('span', null, '살 것 있음'));
    }
    /**
     * What the circle registered for sale on circle.ms, to look at while writing what to buy. Tapping an
     * item writes it down, tapping it again takes that line out. Items without a picture just have none.
     */
    function goodsList(b, open, toggle) {
      const goods = b.goods || [];
      if (!goods.length) return null;
      const rows = goods.map((g) => {
        const detail = detailOf(g);
        const cover = g.cover ? lazyImg(g.cover, { class: 'pl-good-cover', alt: '' }) : null;
        cover?.addEventListener('error', () => cover.remove());
        const inside = [
          cover,
          h(
            'span',
            { class: 'pl-good-main' },
            h('b', null, g.name || '그 밖에'),
            priceOf(g) || detail ? h('small', null, priceOf(g) ? h('b', { class: 'pl-good-price' }, priceOf(g)) : null, detail) : null,
            g.note ? h('small', { class: 'pl-good-note' }, g.note) : null
          )
        ];
        // A note without a name is not something to buy
        return g.name
          ? h('button', { type: 'button', class: 'pl-good', 'data-text': itemText(g), onclick: () => toggle(itemText(g)) }, inside)
          : h('div', { class: 'pl-good' }, inside);
      });
      return h('details', { class: 'pl-goods', open }, h('summary', null, `circle.ms 판매 목록 ${goods.filter((g) => g.name).length || goods.length}개`), h('div', { class: 'pl-goods-rows' }, rows));
    }

    /**
     * "What to buy" box, one item per line. Items already known for the booth can be added with a tap.
     * keepChecked: in the route list a booth must not vanish just because its text was cleared.
     */
    function buyField(b, { keepChecked = false, goodsOpen = true, onEdit } = {}) {
      const input = h('textarea', { class: 'pl-buy', rows: 1, placeholder: '살 물건 적기 (한 줄에 하나씩)', 'aria-label': `${b.circleName}에서 살 물건` });
      const quick = h('div', { class: 'pl-quick' });
      const goods = goodsList(b, goodsOpen, (t) => {
        const lines = buyLines(b);
        const at = lines.indexOf(t);
        if (at >= 0) write(lines.filter((_, i) => i !== at).join('\n'));
        else if (!hasLine(lines, t)) write([...lines, t].join('\n'));
      });
      // "책 ¥500 2권" is still the same item, with something added by hand
      const hasLine = (lines, t) => lines.some((l) => l === t || l.startsWith(`${t} `));
      const grow = () => {
        input.style.height = 'auto';
        if (input.scrollHeight) input.style.height = `${input.scrollHeight + 2}px`;
      };
      const drawQuick = () => {
        const have = new Set(buyLines(b));
        goods?.querySelectorAll('[data-text]').forEach((el) => el.setAttribute('aria-pressed', String(hasLine([...have], el.dataset.text))));
        quick.replaceChildren(
          ...(b.items || [])
            .map(itemText)
            .filter((t) => !have.has(t))
            .map((t) => h('button', { type: 'button', class: 'pl-quick-btn', title: '살 물건에 넣기', onclick: () => write([...buyLines(b), t].join('\n')) }, `+ ${t}`))
        );
      };
      const save = (text) => {
        updatePlan(b.id, (p) => {
          p.buy = text;
          if (text.trim()) autoCheck(p);
        });
        drawQuick();
        onEdit?.();
      };
      function write(text) {
        input.value = text;
        grow();
        save(text);
      }
      input.value = buyOf(b);
      input.addEventListener('input', () => {
        grow();
        save(input.value);
      });
      input.addEventListener('change', () => {
        if (keepChecked || input.value.trim() || !plans[b.id]?.auto) return;
        updatePlan(b.id, autoCheck);
        onEdit?.();
      });
      drawQuick();
      requestAnimationFrame(grow);
      const el = h('div', { class: 'pl-buybox' }, input, quick, goods || '');
      el.refresh = () => {
        if (document.activeElement === input || input.value === buyOf(b)) return;
        input.value = buyOf(b);
        grow();
        drawQuick();
      };
      return el;
    }
    function chips(list, current, onPick) {
      return list.map(([key, label, count]) =>
        h(
          'button',
          { type: 'button', class: `pl-chip${key === current ? ' on' : ''}`, 'aria-pressed': String(key === current), onclick: () => onPick(key) },
          label,
          count === undefined ? null : h('b', null, String(count))
        )
      );
    }

    // ---------- layout ----------
    const bar = h('div', { class: 'pl-bar' });
    const body = h('div', { class: 'pl-body' });
    const notices = h('div', { class: 'pl-notices' });
    root.replaceChildren(notices, bar, body);
    const summary = h('div', { class: 'pl-summary', 'aria-live': 'polite' });
    function refreshSummary() {
      const picked = booths.filter(isChecked);
      const circles = booths.reduce((n, b) => n + markCount(b), 0);
      summary.textContent = `살 부스 ${picked.length}곳 · 동그라미 ${circles}개`;
    }
    function renderNotices(extra = []) {
      const list = [...(opts.notices || []), ...extra];
      notices.replaceChildren(...list.map((n) => h('div', { class: 'pl-notice' }, n)));
    }

    // ---------- gallery ----------
    const inDay = (b) => galleryDay === 'all' || dayOf(b) === galleryDay;
    // Booths only friends have stay in their own filter until the user picks them too.
    const listed = (b) => !b.guest || isChecked(b);
    const FILTERS = {
      info: ['인포 있음', (b) => listed(b) && b.images.length > 0],
      all: ['전체', listed],
      checked: ['살 부스', isChecked],
      todo: ['아직 안 고름', (b) => listed(b) && b.images.length > 0 && !isChecked(b)],
      none: ['인포 없음', (b) => listed(b) && b.images.length === 0],
      goods: ['판매 목록 있음', (b) => listed(b) && b.goods?.length > 0],
      team: ['친구가 고른 부스', (b) => friendsOf(b).length > 0]
    };

    function renderGalleryBar() {
      if (filter === 'team' && !hasTeam()) filter = 'info';
      const base = booths.filter(FILTERS[filter === 'team' ? 'team' : 'all'][1]);
      const search = h('input', { type: 'search', class: 'pl-search', placeholder: '서클명·작가·위치·품목 검색', 'aria-label': '인포 검색' });
      search.value = query;
      search.addEventListener('input', () => {
        query = search.value;
        renderTiles();
      });
      const redraw = () => {
        renderGalleryBar();
        renderTiles();
      };
      bar.replaceChildren(
        h(
          'div',
          { class: 'pl-row' },
          chips([['all', '전체 일차', base.length], ...days(base).map((d) => [d, d, base.filter((b) => dayOf(b) === d).length])], galleryDay, (k) => {
            galleryDay = k;
            redraw();
          })
        ),
        h(
          'div',
          { class: 'pl-row' },
          chips(
            Object.entries(FILTERS).filter(([k]) => k !== 'team' || hasTeam()).map(([k, [label, test]]) => [k, label, booths.filter((b) => inDay(b) && test(b)).length]),
            filter,
            (k) => {
              filter = k;
              redraw();
            }
          ),
          search,
          summary
        )
      );
      refreshSummary();
    }

    function buildTile(b) {
      let idx = 0;
      const frame = h('div', { class: 'pl-frame' });
      const count = h('span', { class: 'pl-count' });
      const check = checkButton(b);
      const marksLabel = h('span', { class: 'pl-marks' });
      const buy = buyField(b);
      const foot = h('div', { class: 'pl-tile-foot' }, check, marksLabel, opts.boothActions?.(b));
      const el = h('article', { class: 'pl-tile' });
      let svgHost = null;

      function showImage(i) {
        idx = i;
        const im = b.images[idx];
        svgHost = h('div', { class: 'pl-fit' });
        const img = lazyImg(im.key, { alt: `${b.circleName} 인포 ${idx + 1}` });
        img.addEventListener('load', () => {
          const r = img.naturalWidth / img.naturalHeight;
          svgHost.style.cssText = `aspect-ratio:${r};${r > 0.75 ? 'width:100%;height:auto' : 'height:100%;width:auto'}`;
        });
        img.addEventListener('error', () => frame.classList.add('broken'));
        frame.classList.remove('broken');
        svgHost.append(img, overlay(rings(b, im.key)));
        const open = h('button', { type: 'button', class: 'pl-open', 'aria-label': `${b.circleName} 인포 크게 보기`, onclick: () => openFrom(b, idx) }, svgHost);
        const nav =
          b.images.length > 1
            ? [-1, 1].map((d) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: `pl-nav ${d < 0 ? 'prev' : 'next'}`,
                    'aria-label': d < 0 ? '이전 이미지' : '다음 이미지',
                    onclick: () => showImage((idx + d + b.images.length) % b.images.length)
                  },
                  d < 0 ? '‹' : '›'
                )
              )
            : [];
        frame.replaceChildren(open, h('div', { class: 'pl-broken-msg' }, '이미지를 불러오지 못했습니다'), ...nav, b.images.length > 1 ? count : '');
        count.textContent = `${idx + 1}/${b.images.length}`;
      }

      if (b.images.length) {
        showImage(0);
      } else {
        frame.classList.add('empty');
        const cut = b.cut ? lazyImg(b.cut, { class: 'pl-cut', alt: '서클컷' }) : null;
        cut?.addEventListener('error', () => cut.remove());
        const items = (b.items || []).slice(0, 8).map((it) => h('li', null, itemText(it)));
        frame.append(cut || '', items.length ? h('ul', { class: 'pl-items' }, items) : h('p', null, '수집된 인포가 없습니다'));
      }

      el.append(
        frame,
        h(
          'div',
          { class: 'pl-tile-head' },
          h('span', { class: 'pl-space' }, b.colorHex ? h('i', { class: 'pl-dot', style: `background:${b.colorHex}` }) : null, spaceText(b)),
          h('span', { class: 'pl-day' }, dayOf(b)),
          h('strong', { class: 'pl-name' }, b.circleName),
          b.circleUrl ? h('a', { class: 'pl-link', href: b.circleUrl, target: '_blank', rel: 'noopener' }, 'circle.ms') : null
        ),
        friendsOf(b).length ? h('div', { class: 'pl-wants' }, friendsOf(b).map((p) => wantLine(p, b))) : '',
        foot,
        buy
      );

      function refresh() {
        const n = markCount(b);
        el.classList.toggle('on', isChecked(b));
        check.querySelector('input').checked = isChecked(b);
        marksLabel.textContent = n ? `동그라미 ${n}` : '';
        buy.refresh();
        if (svgHost) svgHost.querySelector('.pl-overlay').replaceChildren(...rings(b, b.images[idx].key));
      }
      refresh();
      return { el, refresh };
    }

    function renderTiles() {
      const q = query.trim().toLowerCase();
      shown = booths
        .filter((b) => inDay(b) && FILTERS[filter][1](b))
        .filter((b) => {
          if (!q) return true;
          return [b.circleName, b.authorName, b.space, buyOf(b), memoOf(b), ...friendsOf(b).flatMap((p) => [p.label, ...linesOf(p, b)]), ...(b.items || []).map((i) => i.name), ...(b.goods || []).flatMap((g) => [g.name, g.genre, g.note, g.tags])].join(' ').toLowerCase().includes(q);
        })
        .sort((a, b) => dayRank(dayOf(a)) - dayRank(dayOf(b)) || V.compareSpaces(a, b));
      observer.disconnect();
      tiles.clear();
      for (const b of shown) tiles.set(b.id, buildTile(b));
      body.replaceChildren(
        shown.length
          ? h('div', { class: 'pl-grid' }, [...tiles.values()].map((t) => t.el))
          : h('div', { class: 'pl-empty' }, h('h3', null, '조건에 맞는 부스가 없습니다'), h('p', null, booths.length ? '위의 필터나 검색어를 바꿔 보세요.' : hints.empty))
      );
    }

    function openFrom(b, idx) {
      const list = shown.filter((x) => x.images.length).flatMap((x) => x.images.map((im) => ({ booth: x, im })));
      openViewer(list, list.findIndex((it) => it.booth === b && it.im === b.images[idx]));
    }

    // ---------- viewer ----------
    function openViewer(list, start) {
      if (viewer || !list.length) return;
      let pos = Math.max(0, start);
      let mode = 'draw';
      let nw = 0;
      let nh = 0;
      let zoom = 1;
      let tx = 0;
      let ty = 0;
      let selected = -1;
      let stroke = null;
      let pinch = null;
      let pan = null;
      const pointers = new Map();
      const undo = [];
      const returnFocus = document.activeElement;

      const img = h('img', { class: 'pl-vimg', draggable: 'false' });
      const svg = s('svg', { class: 'pl-overlay', viewBox: '0 0 1 1', preserveAspectRatio: 'none' });
      const canvas = h('div', { class: 'pl-canvas' }, img, svg);
      const status = h('div', { class: 'pl-vstatus' }, '불러오는 중…');
      const stage = h('div', { class: 'pl-stage' }, canvas, status);
      const title = h('div', { class: 'pl-vtitle' });
      const strip = h('div', { class: 'pl-strip' });
      const buyRow = h('div', { class: 'pl-vbuy' });
      const undoBtn = h('button', { type: 'button', class: 'pl-btn', onclick: doUndo }, '되돌리기');
      const modeBtns = [
        ['draw', '동그라미'],
        ['move', '이동']
      ].map(([m, label]) => h('button', { type: 'button', class: 'pl-btn', 'data-mode': m, onclick: () => setMode(m) }, label));
      const prevBtn = h('button', { type: 'button', class: 'pl-btn', onclick: () => go(-1) }, '이전');
      const nextBtn = h('button', { type: 'button', class: 'pl-btn', onclick: () => go(1) }, '다음');
      const closeBtn = h('button', { type: 'button', class: 'pl-btn', onclick: close }, '닫기');
      const el = h(
        'div',
        { class: 'pl-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '인포 크게 보기' },
        h('div', { class: 'pl-vbar' }, title, closeBtn),
        stage,
        strip,
        buyRow,
        h(
          'div',
          { class: 'pl-vtools' },
          h('div', { class: 'pl-group' }, modeBtns, undoBtn),
          h(
            'div',
            { class: 'pl-group' },
            h('button', { type: 'button', class: 'pl-btn', 'aria-label': '축소', onclick: () => zoomAt(1 / 1.4) }, '−'),
            h('button', { type: 'button', class: 'pl-btn', onclick: () => fit() }, '맞춤'),
            h('button', { type: 'button', class: 'pl-btn', 'aria-label': '확대', onclick: () => zoomAt(1.4) }, '+')
          ),
          h('div', { class: 'pl-group' }, prevBtn, nextBtn)
        )
      );

      const cur = () => list[pos];
      const marks = () => marksOf(cur().booth, cur().im.key);

      function setMode(m) {
        mode = m;
        stage.classList.toggle('drawing', m === 'draw');
        modeBtns.forEach((b) => {
          b.classList.toggle('on', b.dataset.mode === m);
          b.setAttribute('aria-pressed', String(b.dataset.mode === m));
        });
      }

      function place() {
        const { clientWidth: W, clientHeight: H } = stage;
        if (!nw) return;
        const base = Math.min(W / nw, H / nh);
        const w = nw * base * zoom;
        const hh = nh * base * zoom;
        tx = w <= W ? (W - w) / 2 : clamp(tx, W - w, 0);
        ty = hh <= H ? (H - hh) / 2 : clamp(ty, H - hh, 0);
        canvas.style.cssText = `left:${tx}px;top:${ty}px;width:${w}px;height:${hh}px`;
      }
      function fit() {
        zoom = 1;
        place();
      }
      function zoomAt(factor, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
        const next = clamp(zoom * factor, 1, 10);
        const k = next / zoom;
        tx = cx - (cx - tx) * k;
        ty = cy - (cy - ty) * k;
        zoom = next;
        place();
      }

      function drawMarks(preview) {
        canvas.querySelector('.pl-del')?.remove();
        const list2 = marks();
        svg.replaceChildren(...friendRings(cur().booth, cur().im.key), ...ellipses(list2), ...(preview ? ellipses([preview]) : []));
        if (selected >= 0 && list2[selected] && !preview) {
          const m = list2[selected];
          svg.querySelectorAll('.pl-ring:not(.other)')[selected]?.classList.add('sel');
          canvas.append(
            h(
              'button',
              {
                type: 'button',
                class: 'pl-del',
                style: `left:${clamp(m.x + m.rx * 0.7, 0, 1) * 100}%;top:${clamp(m.y - m.ry * 0.7, 0, 1) * 100}%`,
                'aria-label': '선택한 동그라미 지우기',
                onclick: () => removeMark(selected)
              },
              '×'
            )
          );
        }
      }
      function drawStrip() {
        const { booth, im } = cur();
        const list2 = marks();
        strip.replaceChildren(
          checkButton(booth, 'big'),
          ...(list2.length
            ? list2.map((m, i) =>
                h(
                  'div',
                  { class: `pl-strip-item${i === selected ? ' sel' : ''}` },
                  crop(booth, im, m, 64, () => {
                    selected = i;
                    sync();
                  }),
                  h('button', { type: 'button', class: 'pl-strip-del', 'aria-label': `${i + 1}번 동그라미 지우기`, onclick: () => removeMark(i) }, '×')
                )
              )
            : [h('span', { class: 'pl-hint' }, '살 물건을 드래그로 둘러 그리거나 톡 누르세요. 휠·두 손가락으로 확대됩니다.')])
        );
        undoBtn.disabled = !undo.length;
      }
      function sync() {
        drawMarks();
        drawStrip();
      }

      function commit(next) {
        const { booth, im } = cur();
        undo.push({ pos, plan: structuredClone(planOf(booth.id)) });
        setMarks(booth.id, im.key, next);
        sync();
      }
      function removeMark(i) {
        selected = -1;
        commit(marks().filter((_, k) => k !== i));
      }
      function doUndo() {
        const last = undo.pop();
        if (!last) return;
        selected = -1;
        updatePlan(list[last.pos].booth.id, (p) => {
          // Undo is about circles: whatever was typed since then stays.
          const { buy = '' } = p;
          for (const k of Object.keys(p)) delete p[k];
          Object.assign(p, last.plan, { buy });
          autoCheck(p);
        });
        if (last.pos !== pos) load(last.pos);
        else sync();
      }

      function load(i) {
        pos = i;
        selected = -1;
        nw = 0;
        cancelGesture();
        const { booth, im } = cur();
        title.replaceChildren(
          h('span', { class: 'pl-space' }, spaceText(booth)),
          h('strong', null, booth.circleName),
          h('span', { class: 'pl-vpos' }, `${dayOf(booth)} · ${pos + 1}/${list.length}`),
          im.sourceUrl ? h('a', { href: im.sourceUrl, target: '_blank', rel: 'noopener' }, '출처') : ''
        );
        prevBtn.disabled = pos === 0;
        nextBtn.disabled = pos === list.length - 1;
        buyRow.replaceChildren(...friendsOf(booth).map((p) => wantLine(p, booth)), buyField(booth, { goodsOpen: false, onEdit: drawStrip }));
        canvas.style.visibility = 'hidden';
        status.hidden = false;
        status.textContent = '불러오는 중…';
        sync();
        resolve(im.key).then((src) => {
          if (cur().im !== im || !viewer) return;
          img.onload = () => {
            nw = img.naturalWidth;
            nh = img.naturalHeight;
            canvas.style.visibility = '';
            status.hidden = true;
            fit();
            sync();
          };
          img.onerror = () => {
            status.textContent = `이미지를 불러오지 못했습니다. ${hints.image}`;
          };
          img.alt = `${booth.circleName} 인포`;
          if (src) img.src = src;
          else img.onerror();
        });
        // Warm up the neighbour so flipping through infos feels instant.
        if (list[pos + 1]) resolve(list[pos + 1].im.key);
      }
      function go(d) {
        const next = pos + d;
        if (next >= 0 && next < list.length) load(next);
      }

      // --- pointer handling: one finger draws (or pans in move mode), two fingers pinch ---
      const local = (e) => {
        const r = stage.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      const toImage = (p) => ({
        x: clamp((p.x - tx) / canvas.offsetWidth, 0, 1),
        y: clamp((p.y - ty) / canvas.offsetHeight, 0, 1)
      });
      function cancelGesture() {
        stroke = null;
        pinch = null;
        pan = null;
        pointers.clear();
      }
      // The ellipse fits the bounding box of the whole stroke, so both a corner-to-corner drag and
      // a hand-drawn loop around the item give the circle the user meant.
      function strokeMark() {
        const a = toImage({ x: stroke.x1, y: stroke.y1 });
        const b = toImage({ x: stroke.x2, y: stroke.y2 });
        const minX = 12 / canvas.offsetWidth;
        const minY = 12 / canvas.offsetHeight;
        return {
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          rx: Math.max((b.x - a.x) / 2, minX),
          ry: Math.max((b.y - a.y) / 2, minY),
          ar: nw / nh
        };
      }
      stage.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button') || !nw) return;
        if (e.pointerType === 'mouse' && e.button === 2) return;
        e.preventDefault();
        const p = local(e);
        pointers.set(e.pointerId, p);
        try {
          stage.setPointerCapture(e.pointerId);
        } catch {
          // Pointer already released
        }
        if (pointers.size === 2) {
          stroke = null;
          pan = null;
          drawMarks();
          const [a, b] = [...pointers.values()];
          pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        } else if (pointers.size === 1) {
          if (mode === 'move' || e.button === 1) pan = p;
          else stroke = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
        }
      });
      stage.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        const p = local(e);
        pointers.set(e.pointerId, p);
        if (pinch && pointers.size >= 2) {
          const [a, b] = [...pointers.values()];
          const next = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          tx += next.x - pinch.x;
          ty += next.y - pinch.y;
          zoomAt(next.dist / pinch.dist, next.x, next.y);
          pinch = next;
        } else if (pan) {
          tx += p.x - pan.x;
          ty += p.y - pan.y;
          pan = p;
          place();
        } else if (stroke) {
          for (const ev of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
            const q = local(ev);
            stroke.x1 = Math.min(stroke.x1, q.x);
            stroke.y1 = Math.min(stroke.y1, q.y);
            stroke.x2 = Math.max(stroke.x2, q.x);
            stroke.y2 = Math.max(stroke.y2, q.y);
          }
          if (Math.max(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) >= TAP_PX) drawMarks(strokeMark());
        }
      });
      stage.addEventListener('pointerup', (e) => {
        if (!pointers.delete(e.pointerId)) return;
        if (stroke) {
          const tap = Math.max(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) < TAP_PX;
          const inside = stroke.x2 >= tx && stroke.x1 <= tx + canvas.offsetWidth && stroke.y2 >= ty && stroke.y1 <= ty + canvas.offsetHeight;
          const p = toImage({ x: stroke.x1, y: stroke.y1 });
          const hit = tap ? marks().findIndex((m) => ((p.x - m.x) / m.rx) ** 2 + ((p.y - m.y) / m.ry) ** 2 <= 1) : -1;
          if (hit >= 0) {
            selected = selected === hit ? -1 : hit;
            sync();
          } else if (inside) {
            const m = strokeMark();
            if (tap) {
              m.x = p.x;
              m.y = p.y;
              m.rx = 38 / canvas.offsetWidth;
              m.ry = 38 / canvas.offsetHeight;
            }
            selected = -1;
            commit([...marks(), m]);
          } else {
            drawMarks();
          }
        }
        stroke = null;
        pan = null;
        // After a pinch, wait until every finger is lifted before drawing again.
        if (!pointers.size) pinch = null;
      });
      stage.addEventListener('pointercancel', () => {
        cancelGesture();
        drawMarks();
      });
      stage.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const p = local(e);
          zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
        },
        { passive: false }
      );

      function onKey(e) {
        if (e.target instanceof HTMLTextAreaElement) {
          // Arrows, delete and undo belong to the text being typed.
          if (e.key === 'Escape' && !e.isComposing) e.target.blur();
          return;
        }
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') go(-1);
        else if (e.key === 'ArrowRight') go(1);
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') doUndo();
        else if ((e.key === 'Delete' || e.key === 'Backspace') && selected >= 0) removeMark(selected);
        else return;
        e.preventDefault();
      }
      const resizer = new ResizeObserver(place);

      function close() {
        document.removeEventListener('keydown', onKey);
        resizer.disconnect();
        el.remove();
        document.documentElement.classList.remove('pl-lock');
        viewer = null;
        if (view === 'route') renderRoute();
        else renderGalleryBar();
        returnFocus?.focus?.();
        opts.onLayerClosed?.();
      }

      viewer = { refresh: sync };
      root.append(el);
      document.documentElement.classList.add('pl-lock');
      document.addEventListener('keydown', onKey);
      resizer.observe(stage);
      setMode('draw');
      load(pos);
      closeBtn.focus();
      opts.onLayer?.(close);
    }

    // ---------- route ----------
    /** Map of one hall. tracks: [{ stops, color }], one per person; without a color the usual red pins are used. */
    function mapSvg(zone, label, tracks, { paper = false, isDone = () => false } = {}) {
      const k = paper ? 1.45 : 1; // paper shows the hall much smaller than the screen
      const [vx, vy, vw, vh] = zone.view;
      const g = [];
      const letters = zone.wallNames.map(([ch, x, y]) => s('text', { x, y, class: 'pl-m-block' }, ch));
      for (const [name, x, y] of zone.halls) g.push(s('text', { x, y, class: 'pl-m-hall' }, name));
      for (const [ch, x, tpl] of zone.blocks) {
        for (const [top, bottom] of tpl.segs) {
          g.push(s('rect', { x: x - zone.half, y: top, width: zone.half * 2, height: bottom - top, class: 'pl-m-island' }));
        }
        const cur = tpl.segs[tpl.label];
        const next = tpl.segs[tpl.label + 1];
        letters.push(s('text', { x, y: next ? (cur[1] + next[0]) / 2 : cur[1] + 10, class: 'pl-m-block' }, ch));
      }
      for (const [, , x1, y1, x2, y2] of Object.values(zone.walls).flat()) g.push(s('line', { x1, y1, x2, y2, class: 'pl-m-wall' }));
      for (const { stops, color } of tracks) {
        const pts = [];
        stops.forEach((stop, i) => {
          if (i > 0) {
            const { via } = V.leg(zone, stops[i - 1].loc, stop.loc);
            if (via !== null) pts.push([stops[i - 1].loc.sx, via], [stop.loc.sx, via]);
          }
          pts.push([stop.loc.sx, stop.loc.sy]);
        });
        if (pts.length > 1) g.push(s('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'pl-m-path', ...(color ? { style: `stroke:${color}` } : {}) }));
      }
      g.push(...letters); // above the path, so block names stay readable

      const taken = [];
      for (const { stops, color, name } of tracks) {
        // Neighbouring stops on the same table row would overlap, so they share one label (e.g. "3-4").
        const nextUp = color || paper ? null : stops.find((st) => !isDone(st.booth));
        const groups = [];
        stops.forEach((stop) => {
          const last = groups[groups.length - 1];
          if (last && Math.hypot(last.x - stop.loc.sx, last.y - stop.loc.sy) < 17 * k) last.stops.push(stop);
          else groups.push({ x: stop.loc.sx, y: stop.loc.sy, stops: [stop] });
        });
        for (const c of groups) {
          const nos = c.stops.map((st) => st.no);
          const text = nos.length > 1 ? `${nos[0]}-${nos[nos.length - 1]}` : String(nos[0]);
          const w = Math.max(19, text.length * 7 + 9);
          // Someone else's pin may be in the same place: step aside instead of covering it.
          const free = (dx, dy) => taken.every((t) => Math.abs(t.x - c.x - dx) >= (t.w + w) / 2 || Math.abs(t.y - c.y - dy) >= 20);
          const [dx, dy] = [[0, 0], [0, 21], [0, -21], [w, 0], [-w, 0], [w, 21], [-w, -21]].find((d) => free(...d)) || [0, 0];
          taken.push({ x: c.x + dx, y: c.y + dy, w });
          const state = c.stops.includes(nextUp) ? 'next' : c.stops.every((st) => isDone(st.booth)) ? 'done' : '';
          const pin = s(
            'g',
            { class: `pl-m-stop ${state}`, transform: `translate(${c.x + dx} ${c.y + dy}) scale(${k})` },
            s('title', null, c.stops.map((st) => `${name ? `${name} ` : ''}${st.no}. ${spaceText(st.booth)} ${st.booth.circleName}`).join('\n')),
            s('rect', { x: -w / 2, y: -9.5, width: w, height: 19, rx: 9.5, ...(color ? { style: `fill:${color}` } : {}) }),
            s('text', { y: 0.5 }, text)
          );
          pin.addEventListener('click', () => {
            const row = body.querySelector(`[data-stop="${CSS.escape(c.stops[0].booth.id)}"]`);
            row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
            row?.classList.add('flash');
            setTimeout(() => row?.classList.remove('flash'), 1200);
          });
          g.push(pin);
        }
      }
      const svg = s('svg', { viewBox: `${vx} ${vy} ${vw} ${vh}`, class: `pl-map${paper ? ' paper' : ''}`, role: 'img', 'aria-label': `${label} 동선 지도` }, g);
      if (paper) return svg;
      svg.style.setProperty('--w', `${Math.round(vw * 1.15)}px`);
      return h('div', { class: 'pl-map-scroll' }, svg);
    }

    // --- who goes where ---
    const savePrefs = () => opts.savePrefs({ ...prefs });
    const ROLES = { wall: '벽', island: '섬' };
    const splitOf = (day) => ({ who: {}, lock: {}, role: {}, slow: {}, ...prefs.split?.[day] });
    // Long queue expected: wall booths, unless the user says otherwise for this booth.
    const isSlow = (b) => splitOf(dayOf(b)).slow[b.id] ?? V.isWall(opts.eventCode, b);
    const wanting = (b) => wantedBy(b).map((p) => p.id);
    function rolesOf(plan) {
      return {
        ...V.suggestRoles(plan.booths.map((b) => ({ slow: isSlow(b), wants: wanting(b) })), plan.going.map((p) => p.id)),
        ...splitOf(plan.day).role
      };
    }
    function saveSplit(day, change) {
      prefs.split = { ...prefs.split, [day]: { ...splitOf(day), ...change, updatedAt: Date.now() } };
      savePrefs();
    }
    /**
     * One day: the booths anybody wants, the people going, and who walks to each booth: the person it
     * was given to, or else everyone who picked it.
     */
    function dayPlan(day) {
      const today = booths.filter((b) => dayOf(b) === day && wantedBy(b).length);
      const { attend, who } = splitOf(day);
      let going = people.filter((p) => (attend ? attend.includes(p.id) : today.some((b) => wants(p, b))));
      if (!going.length) going = [me];
      const goers = new Map(
        today.map((b) => {
          const given = going.filter((p) => p.id === who[b.id]);
          return [b.id, given.length ? given : going.filter((p) => wants(p, b))];
        })
      );
      return { day, booths: today, going, goers };
    }
    /** Whose things p buys at a booth: everybody's, unless the others who want it come themselves. */
    function buysFor(plan, p, b) {
      const there = plan.goers.get(b.id);
      return wantedBy(b).filter((q) => q === p || there.length === 1 || (there[0] === p && !plan.going.includes(q)));
    }
    /** Give every booth of the day to one person by role. Booths the user placed by hand stay where they are. */
    function divide(day) {
      const plan = dayPlan(day);
      const { booths: today, going } = plan;
      const { who, lock } = splitOf(day);
      const roles = rolesOf(plan);
      const ids = going.map((p) => p.id);
      const kept = {};
      const list = today.map((b) => {
        let fixed = [];
        if (lock[b.id]) fixed = who[b.id] === 'each' ? wanting(b).filter((id) => ids.includes(id)) : ids.filter((id) => id === who[b.id]);
        if (fixed.length) kept[b.id] = who[b.id];
        return { id: b.id, space: b.space, hall: b.hall, slow: isSlow(b), wants: wanting(b), fixed };
      });
      saveSplit(day, {
        who: { ...V.splitBooths(list, ids.map((id) => ({ id, role: roles[id] })), { eventCode: opts.eventCode }), ...kept },
        lock: Object.fromEntries(Object.keys(kept).map((id) => [id, true]))
      });
    }

    // The user's own route settings live in the plan and prefs; changes to a friend's route are kept here only.
    const routePrefs = (p) => (p.me ? prefs : { zoneOrder: [], reversed: [], pins: {}, ...p.route, ...prefs.routes?.[p.id] });
    const pinOf = (p, b) => (p.me ? plans[b.id]?.pin : routePrefs(p).pins[b.id]) || 0;
    function editRoute(p, change) {
      if (p.me) Object.assign(prefs, change);
      else prefs.routes = { ...prefs.routes, [p.id]: { ...prefs.routes?.[p.id], ...change } };
      prefs.routeAt = Date.now(); // decides which device's order stays when two are joined
      savePrefs();
    }
    const isDone = (p, b) => (p.me && !b.guest ? opts.getVisited(b.id) : Boolean(prefs.done?.[p.id]?.[b.id]));
    function setDone(p, b, on) {
      if (p.me && !b.guest) {
        opts.setVisited(b.id, on);
        return;
      }
      prefs.done = { ...prefs.done, [p.id]: { ...prefs.done?.[p.id], [b.id]: on } };
      savePrefs();
    }

    /** One person's booths of the day in walking order, numbered 1..n across all halls. */
    function routeOf(plan, p) {
      const mine = plan.booths.filter((b) => plan.goers.get(b.id).includes(p));
      const byId = new Map(mine.map((b) => [b.id, b]));
      const { zoneOrder, reversed } = routePrefs(p);
      const groups = V.planRoute(
        mine.map((b) => ({ ...b, pin: pinOf(p, b) })),
        { eventCode: opts.eventCode, zoneOrder, reversed }
      );
      groups
        .flatMap((g) => g.stops)
        .forEach((st, i) => {
          st.booth = byId.get(st.booth.id);
          st.no = i + 1;
        });
      return groups;
    }
    const routeDays = () => days(booths.filter((b) => wantedBy(b).length));

    function openInfos(b, im) {
      openViewer(
        b.images.map((x) => ({ booth: b, im: x })),
        im ? b.images.indexOf(im) : 0
      );
    }
    const infoButton = (b) => (b.images.length ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => openInfos(b) }, '인포 보기') : null);
    /** Hand a booth over to someone. */
    function goerSelect(plan, b) {
      const { who, lock } = splitOf(plan.day);
      const select = h(
        'select',
        { class: 'pl-give', 'aria-label': `${b.circleName}에 갈 사람` },
        plan.going.map((p) => h('option', { value: p.id }, p.label)),
        h('option', { value: 'each' }, '각자 (고른 사람 모두)')
      );
      select.value = plan.going.some((p) => p.id === who[b.id]) ? who[b.id] : 'each';
      select.addEventListener('change', () => {
        saveSplit(plan.day, { who: { ...who, [b.id]: select.value }, lock: { ...lock, [b.id]: true } });
        renderRoute();
      });
      return h('label', { class: 'pl-give-label' }, '갈 사람', select);
    }

    /** Queue length decides who gets the booth, so a crowded island booth can be moved to the wall team. */
    function slowButton(plan, b) {
      const slow = isSlow(b);
      return h(
        'button',
        {
          type: 'button',
          class: `pl-btn small pl-slow${slow ? ' on' : ''}`,
          'aria-pressed': String(slow),
          title: '켜면 벽 담당에게, 끄면 섬 담당에게 나눕니다.',
          onclick: () => {
            const { slow: marks, who } = splitOf(plan.day);
            saveSplit(plan.day, { slow: { ...marks, [b.id]: !slow } });
            if (plan.booths.some((x) => who[x.id])) divide(plan.day);
            renderRoute();
          }
        },
        '오래 걸림'
      );
    }

    function stopRow(stop, group, plan, who) {
      const b = stop.booth;
      const done = isDone(who, b);
      const pinned = Boolean(stop.pin);
      const memo = who.me ? memoOf(b) : '';
      const doneInput = h('input', { type: 'checkbox', checked: done });
      doneInput.addEventListener('change', () => {
        setDone(who, b, doneInput.checked);
        renderRoute();
      });
      const things = (p) => {
        const infos = b.images
          .map((im, idx) => ({ im, idx, marks: marksBy(p, b, im.key) }))
          .filter((x) => x.marks.length)
          .map(({ im, idx, marks }) => infoThumb(b, im, idx, marks, p.me ? '' : p.color, () => openInfos(b, im)));
        const lines = linesOf(p, b);
        return [
          infos.length ? h('div', { class: 'pl-info-previews' }, infos) : null,
          p.me ? buyField(b, { keepChecked: true, goodsOpen: false }) : lines.length ? h('ul', { class: 'pl-lines' }, lines.map((l) => h('li', null, l))) : null,
          !p.me && !infos.length && !lines.length ? h('div', { class: 'pl-hint' }, '살 물건을 적지 않았습니다. 무엇을 살지 물어봐 주세요.') : null
        ];
      };
      return h(
        'li',
        { class: `pl-stop${done ? ' done' : ''}${stop.isNext ? ' next' : ''}`, 'data-stop': b.id },
        h('span', { class: 'pl-no' }, String(stop.no)),
        h(
          'div',
          { class: 'pl-stop-main' },
          h('div', { class: 'pl-stop-head' }, h('span', { class: 'pl-space' }, spaceText(b)), h('strong', null, b.circleName), b.authorName ? h('small', null, b.authorName) : null, hasTeam() && isSlow(b) ? h('small', null, '오래 걸림') : null),
          hasTeam()
            ? buysFor(plan, who, b).map((p) => h('div', { class: 'pl-for' }, h('b', { class: 'pl-for-name' }, dot(p), p.label), things(p)))
            : things(me),
          memo ? h('div', { class: 'pl-memo' }, memo) : null,
          h(
            'div',
            { class: 'pl-stop-actions' },
            infoButton(b),
            h(
              'button',
              {
                type: 'button',
                class: `pl-btn small${pinned ? ' on' : ''}`,
                'aria-pressed': String(pinned),
                title: `${group.label} 안에서 먼저 들릅니다. 여러 곳이면 누른 순서대로 갑니다.`,
                onclick: () => {
                  const pin = pinned ? 0 : Date.now();
                  if (who.me) updatePlan(b.id, (p) => { p.pin = pin; });
                  else editRoute(who, { pins: { ...routePrefs(who).pins, [b.id]: pin } });
                  renderRoute();
                }
              },
              '먼저 가기'
            ),
            who.me && isChecked(b)
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'pl-btn small',
                    title: '내가 살 부스에서 빼기 (동그라미는 남습니다)',
                    onclick: () => {
                      setChecked(b.id, false);
                      renderRoute();
                    }
                  },
                  '빼기'
                )
              : null,
            who.me && !isChecked(b)
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'pl-btn small',
                    onclick: () => {
                      setChecked(b.id, true);
                      renderRoute();
                    }
                  },
                  '나도 살 것 있음'
                )
              : null,
            opts.boothActions?.(b),
            hasTeam() ? goerSelect(plan, b) : null
          )
        ),
        h('label', { class: 'pl-done' }, doneInput, h('span', null, '완료'))
      );
    }

    function zoneSection(g, tools, map, stops) {
      return h(
        'section',
        { class: 'pl-zone', 'data-zone': g.id },
        h('div', { class: 'pl-zone-head' }, h('h2', null, g.label, h('small', null, `${g.stops.length}곳`)), h('div', { class: 'pl-group' }, tools)),
        g.id === 'unknown' ? h('p', { class: 'pl-hint' }, `부스 위치가 비어 있거나 배치도에 없는 번호입니다. ${hints.place}`) : null,
        map,
        h('ol', { class: 'pl-stops' }, stops)
      );
    }

    /** One person's walk: maps and stops in order. */
    function personSections(plan, who, groups) {
      const { zoneOrder, reversed } = routePrefs(who);
      const zoneIds = groups.filter((g) => g.id !== 'unknown').map((g) => g.id);
      const moveZone = (id, d) => {
        const order = [...zoneIds];
        const i = order.indexOf(id);
        [order[i], order[i + d]] = [order[i + d], order[i]];
        editRoute(who, { zoneOrder: [...order, ...zoneOrder.filter((z) => !order.includes(z))] });
        renderRoute();
      };
      return groups.map((g) => {
        const zi = zoneIds.indexOf(g.id);
        const back = reversed.includes(g.id);
        return zoneSection(
          g,
          [
            zi > 0 ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => moveZone(g.id, -1) }, '먼저') : null,
            zi >= 0 && zi < zoneIds.length - 1 ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => moveZone(g.id, 1) }, '나중에') : null,
            g.reversible
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: `pl-btn small${back ? ' on' : ''}`,
                    'aria-pressed': String(back),
                    onclick: () => {
                      editRoute(who, { reversed: back ? reversed.filter((z) => z !== g.id) : [...reversed, g.id] });
                      renderRoute();
                    }
                  },
                  '반대로 돌기'
                )
              : null
          ],
          g.zone ? mapSvg(g.zone, g.label, [{ stops: g.stops }], { isDone: (b) => isDone(who, b) }) : null,
          g.stops.map((st) => stopRow(st, g, plan, who))
        );
      });
    }

    /** Everybody's walk on one map, and a list for deciding who goes to which booth. */
    function everyoneSections(plan) {
      const routes = new Map(plan.going.map((p) => [p, routeOf(plan, p)]));
      const numbers = new Map([...routes].map(([p, groups]) => [p, new Map(groups.flatMap((g) => g.stops.map((st) => [st.booth.id, st.no])))]));
      // Listed person by person, each in walking order; booths nobody goes to come first.
      const rank = (b) => {
        const first = plan.goers.get(b.id)[0];
        return first ? 1 + plan.going.indexOf(first) * 10000 + numbers.get(first).get(b.id) : 0;
      };
      const byId = new Map(plan.booths.map((b) => [b.id, b]));
      const row = (b) =>
        h(
          'li',
          { class: 'pl-stop', 'data-stop': b.id },
          h(
            'div',
            { class: 'pl-nos' },
            plan.goers.get(b.id).map((p) => h('span', { class: 'pl-no', style: `background:${p.color}`, title: `${p.label} ${numbers.get(p).get(b.id)}번째` }, String(numbers.get(p).get(b.id)))),
            plan.goers.get(b.id).length ? null : h('span', { class: 'pl-no none', title: '갈 사람이 없습니다' }, '?')
          ),
          h(
            'div',
            { class: 'pl-stop-main' },
            h('div', { class: 'pl-stop-head' }, h('span', { class: 'pl-space' }, spaceText(b)), h('strong', null, b.circleName)),
            h('div', { class: 'pl-wants' }, wantedBy(b).map((p) => wantLine(p, b))),
            h('div', { class: 'pl-stop-actions' }, infoButton(b), slowButton(plan, b), goerSelect(plan, b))
          )
        );
      return V.planRoute(plan.booths, { eventCode: opts.eventCode, zoneOrder: prefs.zoneOrder }).map((g) => {
        const tracks = plan.going.map((p) => ({ name: p.label, color: p.color, stops: routes.get(p).find((x) => x.id === g.id)?.stops || [] }));
        const list = g.stops.map((st) => byId.get(st.booth.id)).sort((a, b) => rank(a) - rank(b));
        return zoneSection(g, null, g.zone ? mapSvg(g.zone, g.label, tracks) : null, list.map(row));
      });
    }

    /** Who is there that day, who takes walls or islands, and the buttons that divide the booths. */
    function splitPanel(plan) {
      const { day, going } = plan;
      const { who, lock } = splitOf(day);
      const divided = plan.booths.some((b) => who[b.id]);
      const roles = rolesOf(plan);
      const slow = plan.booths.filter(isSlow).length;
      const missing = Object.keys(ROLES).filter((r) => (r === 'wall' ? slow : plan.booths.length - slow) && !going.some((p) => roles[p.id] === r));
      const again = () => {
        if (divided) divide(day);
        renderRoute();
      };
      const shared = plan.booths.filter((b) => plan.goers.get(b.id).length > 1).length;
      const nobody = plan.booths.filter((b) => !plan.goers.get(b.id).length).length;
      const late = divided ? plan.booths.filter((b) => !who[b.id]).length : 0;
      const byHand = plan.booths.filter((b) => lock[b.id]).length;
      const onTheWay = missing.length ? 0 : plan.booths.filter((b) => !isSlow(b) && !lock[b.id] && roles[who[b.id]] === 'wall').length;
      const text = divided
        ? [
            `${going.map((p) => `${p.label} ${plan.booths.filter((b) => plan.goers.get(b.id).includes(p)).length}곳`).join(' · ')}.`,
            onTheWay ? `섬부스 ${onTheWay}곳은 벽 담당이 들르기 쉬워 함께 맡겼습니다.` : '',
            shared ? `${shared}곳은 고른 사람이 각자 갑니다.` : '',
            late ? `나눈 뒤에 고른 ${late}곳은 아직 나누지 않았습니다.` : '',
            byHand ? `직접 정한 ${byHand}곳은 다시 나눠도 바뀌지 않습니다.` : ''
          ]
        : [`오래 걸리는 부스 ${slow}곳, 나머지 ${plan.booths.length - slow}곳.`, shared ? `지금은 고른 사람이 각자 갑니다. ${shared}곳이 겹칩니다.` : '지금은 고른 사람이 각자 갑니다. 겹치는 부스는 없습니다.'];
      if (going.length > 1) for (const r of missing) text.push(`${ROLES[r]} 담당이 없어 ${r === 'wall' ? '오래 걸리는 부스' : '섬부스'}는 모두가 나눠 갑니다.`);
      if (nobody) text.push(`${nobody}곳은 고른 사람이 오지 않아 갈 사람이 없습니다. 동선을 나누면 가는 사람에게 배정됩니다.`);
      return h(
        'div',
        { class: 'pl-split' },
        h(
          'fieldset',
          { class: 'pl-row' },
          h('legend', null, `${day}에 가는 사람과 담당`, h('small', null, '벽: 줄이 긴 부스 · 섬: 안쪽 부스')),
          people.map((p) => {
            const on = going.includes(p);
            const input = h('input', { type: 'checkbox', checked: on, disabled: on && going.length === 1 });
            input.addEventListener('change', () => {
              saveSplit(day, { attend: people.filter((q) => (q === p ? input.checked : going.includes(q))).map((q) => q.id) });
              again();
            });
            return h(
              'div',
              { class: 'pl-goer' },
              h('label', { class: 'pl-check' }, input, h('span', null, dot(p), p.label)),
              on && going.length > 1
                ? h(
                    'div',
                    { class: 'pl-seg', role: 'group', 'aria-label': `${p.label} 담당` },
                    Object.entries(ROLES).map(([r, label]) =>
                      h(
                        'button',
                        {
                          type: 'button',
                          class: roles[p.id] === r ? 'on' : '',
                          'aria-pressed': String(roles[p.id] === r),
                          onclick: () => {
                            saveSplit(day, { role: { ...roles, [p.id]: r } });
                            again();
                          }
                        },
                        label
                      )
                    )
                  )
                : null
            );
          })
        ),
        h(
          'div',
          { class: 'pl-row' },
          h(
            'button',
            {
              type: 'button',
              class: `pl-btn${divided && !late && !nobody ? '' : ' on'}`,
              disabled: going.length < 2 && !nobody,
              onclick: () => {
                divide(day);
                renderRoute();
              }
            },
            divided ? '다시 나누기' : '동선 나누기'
          ),
          divided
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'pl-btn',
                  onclick: () => {
                    saveSplit(day, { who: {}, lock: {} });
                    renderRoute();
                  }
                },
                '나누기 취소'
              )
            : null,
          h('span', { class: 'pl-split-text', 'aria-live': 'polite' }, text.filter(Boolean).join(' '))
        )
      );
    }

    function renderRoute() {
      const dayList = routeDays();
      if (!dayList.includes(prefs.day)) prefs.day = dayList[0] || '';
      if (!dayList.length) {
        bar.replaceChildren();
        renderNotices();
        body.replaceChildren(
          h(
            'div',
            { class: 'pl-empty' },
            h('h3', null, '아직 고른 부스가 없습니다'),
            h('p', null, '살 것 고르기에서 살 물건에 동그라미를 치거나 [살 것 있음]을 체크하면 여기에 동선이 만들어집니다.')
          )
        );
        return;
      }

      const plan = dayPlan(prefs.day);
      const who = hasTeam() ? people.find((p) => p.id === prefs.person) || null : me; // null = everyone
      const countFor = (pl, p) => pl.booths.filter((b) => !p || pl.goers.get(b.id).includes(p)).length;
      const groups = who ? routeOf(plan, who) : [];
      const all = groups.flatMap((g) => g.stops);
      const nextUp = who && all.find((st) => !isDone(who, st.booth));
      if (nextUp) nextUp.isNext = true;
      const doneCount = all.filter((st) => isDone(who, st.booth)).length;
      const summaryText = !who
        ? `모두 합쳐 ${plan.booths.length}곳`
        : !all.length
          ? '들를 부스 없음'
          : nextUp
            ? `완료 ${doneCount}/${all.length} · 다음 ${spaceText(nextUp.booth)} ${nextUp.booth.circleName}`
            : `${all.length}곳을 모두 돌았습니다`;

      bar.replaceChildren(
        h(
          'div',
          { class: 'pl-row' },
          chips(dayList.map((d) => [d, d, countFor(dayPlan(d), who)]), prefs.day, (d) => {
            prefs.day = d;
            savePrefs();
            renderRoute();
          }),
          h('div', { class: 'pl-summary', 'aria-live': 'polite' }, summaryText),
          h('button', { type: 'button', class: 'pl-btn', onclick: openDocument }, 'PDF 내보내기')
        ),
        hasTeam()
          ? h(
              'div',
              { class: 'pl-row pl-people' },
              chips([['all', '모두 보기'], ...people.map((p) => [p.id, [dot(p), p.label], countFor(plan, p)])], who ? who.id : 'all', (k) => {
                prefs.person = k;
                savePrefs();
                renderRoute();
              })
            )
          : '',
        who ? '' : splitPanel(plan)
      );

      const layout = V.getLayout(opts.eventCode);
      renderNotices(
        layout ? [] : [opts.layoutNotice?.() || `행사 코드 ${opts.eventCode || '(없음)'}의 배치도 데이터가 없어 블록·번호 순서로만 정렬했습니다.`]
      );

      const scrolls = new Map([...body.querySelectorAll('.pl-zone')].map((z) => [z.dataset.zone, z.querySelector('.pl-map-scroll')?.scrollLeft]));
      const sections = who ? personSections(plan, who, groups) : everyoneSections(plan);
      if (!sections.length) sections.push(h('div', { class: 'pl-empty' }, h('h3', null, `${prefs.day}에 ${who.label} 님이 들를 부스가 없습니다`), h('p', null, '[모두 보기]에서 갈 사람을 정할 수 있습니다.')));
      body.replaceChildren(...sections);
      for (const sec of sections) {
        const sc = sec.querySelector('.pl-map-scroll');
        if (!sc) continue;
        const kept = scrolls.get(sec.dataset.zone);
        if (kept !== undefined) {
          sc.scrollLeft = kept;
        } else {
          const target = sec.querySelector('.pl-m-stop.next') || sec.querySelector('.pl-m-stop');
          if (!target) continue;
          const r = target.getBoundingClientRect();
          sc.scrollLeft = r.left - sc.getBoundingClientRect().left - sc.clientWidth / 2;
        }
      }
    }

    // ---------- printable document (route + shopping list + optional full info sheets) ----------
    function personDocument({ plan, p, groups }, { withCrops, withInfos }, pending) {
      const total = groups.reduce((n, g) => n + g.stops.length, 0);
      const heading = (part) =>
        h(
          'div',
          { class: 'pl-doc-head' },
          h('h1', null, `${plan.day} ${part}${hasTeam() ? ` · ${p.name}` : ''}`),
          h('span', null, `${opts.eventCode || ''} · 부스 ${total}곳`)
        );
      const zoneTitle = (g) => h('h2', null, g.label, h('small', null, `${g.stops.length}곳`));
      const box = () => h('i', { class: 'pl-doc-box' });

      const routePart = h(
        'section',
        { class: 'pl-doc-part route' },
        heading('동선'),
        groups.map((g) =>
          h(
            'div',
            { class: 'pl-doc-zone' },
            h('div', { class: 'pl-doc-map' }, zoneTitle(g), g.zone ? mapSvg(g.zone, g.label, [{ stops: g.stops }], { paper: true }) : null),
            h(
              'ol',
              { class: 'pl-doc-order' },
              g.stops.map((st) => h('li', null, h('b', null, String(st.no)), h('strong', null, spaceText(st.booth)), h('span', null, st.booth.circleName)))
            )
          )
        )
      );

      /** Next to an empty box: what the circle sells, to choose from with a pen. */
      const goodsNote = (b) => {
        const named = (b.goods || []).filter((g) => g.name);
        return named.length
          ? h('p', { class: 'pl-doc-goods' }, h('b', null, '판매 목록 '), named.map((g) => [g.name, [g.isNew ? '신간' : '', g.size].filter(Boolean).join(' '), priceOf(g)].filter(Boolean).join(' ')).join(' / '))
          : null;
      };
      const selectedImages = (b, buyers) => {
        if (!b.images.length) return [];
        const all = b.images.map((im, idx) => ({ im, idx }));
        if (withInfos) return all;
        if (!withCrops) return [];
        return all.filter(({ im }) => buyers.some((q) => marksBy(q, b, im.key).length > 0));
      };
      const infoBlock = (b, buyers) => {
        const chosen = selectedImages(b, buyers);
        if (!chosen.length) return null;
        const counts = new Map();
        const items = chosen.map(({ im, idx }) => {
          const markSets = [
            ...buyers
              .filter((q) => q !== p)
              .map((q) => ({ who: q, marks: marksBy(q, b, im.key), color: q.color, dashed: true })),
            { who: p, marks: marksBy(p, b, im.key), color: '#ff1744', dashed: false }
          ].filter((ms) => ms.marks.length);
          for (const ms of markSets) {
            const prev = counts.get(ms.who);
            counts.set(ms.who, { color: ms.color, dashed: ms.dashed, n: (prev?.n || 0) + ms.marks.length });
          }
          return h(
            'figure',
            { class: 'pl-doc-info-item' },
            infoCanvas(im, markSets, pending),
            b.images.length > 1 ? h('figcaption', null, `${idx + 1}/${b.images.length}`) : null
          );
        });
        const legend =
          hasTeam() && [...counts.keys()].some((q) => q !== p)
            ? h(
                'div',
                { class: 'pl-doc-legend' },
                [...counts.entries()].map(([q, info]) =>
                  h('span', null, h('i', { class: `pl-doc-swatch${info.dashed ? ' dashed' : ''}`, style: `border-color:${info.color}` }), q === p ? `${q.name} (본인)` : q.name, ` ${info.n}`)
                )
              )
            : null;
        return h('div', { class: `pl-doc-infos${items.length > 1 ? ' multi' : ''}` }, h('div', { class: 'pl-doc-info-grid' }, items), legend);
      };
      const ruledBox = (rows, cls = '') => h('div', { class: `pl-doc-blank${cls ? ` ${cls}` : ''}`, style: `height:${rows * 9}mm` }, Array.from({ length: Math.max(0, rows - 1) }, () => h('i')));
      const buyRow = (st) => {
        const b = st.booth;
        const memo = p.me ? memoOf(b) : '';
        const buyers = buysFor(plan, p, b);
        const infos = infoBlock(b, buyers);
        const things = (q) => {
          const lines = linesOf(q, b);
          const extraRows = !infos ? 0 : buyers.length > 1 ? 2 : lines.length <= 2 ? 4 : lines.length <= 4 ? 3 : 2;
          return h(
            'div',
            { class: 'pl-doc-for' },
            h(
              'div',
              { class: 'pl-doc-buy' },
              hasTeam() ? h('b', null, q === p ? `${q.name} (본인)` : q.name) : null,
              lines.length
                ? [h('ul', null, lines.map((l) => h('li', null, box(), h('span', null, l)))), extraRows ? ruledBox(extraRows, 'tall extra') : null]
                : [infos ? ruledBox(6, 'tall') : h('div', { class: 'pl-doc-blank' }, h('i'), h('i')), goodsNote(b)],
              q === p && memo ? h('p', null, `메모: ${memo}`) : null
            )
          );
        };
        const thingsBox = h('div', { class: 'pl-doc-things' }, buyers.map(things));
        if (infos) {
          return h(
            'div',
            { class: 'pl-doc-row with-info' },
            h(
              'div',
              { class: 'pl-doc-who' },
              box(),
              h('b', null, String(st.no)),
              h('strong', null, spaceText(b)),
              h('span', null, b.circleName),
              b.authorName ? h('small', null, b.authorName) : null
            ),
            h('div', { class: 'pl-doc-entry' }, infos, thingsBox)
          );
        }
        return h(
          'div',
          { class: 'pl-doc-row' },
          h('div', { class: 'pl-doc-who' }, box(), h('b', null, String(st.no)), h('div', null, h('strong', null, spaceText(b)), h('div', null, b.circleName), b.authorName ? h('small', null, b.authorName) : null)),
          thingsBox
        );
      };
      const buyPart = h(
        'section',
        { class: 'pl-doc-part' },
        heading('살 물건'),
        groups.map((g) => h('div', { class: 'pl-doc-zone' }, zoneTitle(g), g.stops.map(buyRow)))
      );
      return [routePart, buyPart];
    }

    function openDocument() {
      const dayList = routeDays();
      if (!dayList.length) return false;
      if (document.querySelector('.pl-print')) return true;
      const pageTitle = document.title;
      const returnFocus = document.activeElement;
      let scope = prefs.day;
      let who = people.some((p) => p.id === prefs.person) ? prefs.person : hasTeam() ? 'all' : me.id;
      let withCrops = true;
      let withInfos = false;
      let pending = [];

      const paper = h('div', { class: 'pl-paper' });
      const scopeRow = h('div', { class: 'pl-group' });
      const whoRow = h('div', { class: 'pl-group' });
      const info = h('p', { class: 'pl-hint' });
      const printBtn = h('button', { type: 'button', class: 'pl-btn on', onclick: print }, 'PDF로 저장 / 인쇄');
      const cropInput = h('input', { type: 'checkbox', checked: true });
      cropInput.addEventListener('change', () => {
        withCrops = cropInput.checked;
        draw();
      });
      const infoInput = h('input', { type: 'checkbox', checked: false });
      infoInput.addEventListener('change', () => {
        withInfos = infoInput.checked;
        cropInput.checked = withInfos ? true : withCrops;
        cropInput.disabled = withInfos;
        draw();
      });
      const closeBtn = h('button', { type: 'button', class: 'pl-btn', onclick: close }, '닫기');
      const el = h(
        'div',
        { class: 'pl-root pl-print', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'PDF 미리보기' },
        h(
          'div',
          { class: 'pl-print-bar' },
          h(
            'div',
            { class: 'pl-row' },
            scopeRow,
            h('label', { class: 'pl-check' }, cropInput, h('span', null, '동그라미 친 인포')),
            h('label', { class: 'pl-check' }, infoInput, h('span', null, '전체 인포 이미지 포함')),
            h('div', { class: 'pl-group pl-print-actions' }, printBtn, closeBtn)
          ),
          whoRow,
          info
        ),
        paper
      );

      function draw() {
        pending = [];
        scopeRow.replaceChildren(
          ...chips([...dayList.map((d) => [d, d]), ...(dayList.length > 1 ? [['all', '전체 일차']] : [])], scope, (k) => {
            scope = k;
            draw();
          })
        );
        whoRow.replaceChildren(
          ...(hasTeam()
            ? chips([...people.map((p) => [p.id, [dot(p), p.label]]), ['all', '모두 (사람마다 따로)']], who, (k) => {
                who = k;
                draw();
              })
            : [])
        );
        const sheets = (scope === 'all' ? dayList : [scope]).flatMap((d) => {
          const plan = dayPlan(d);
          return plan.going.filter((p) => who === 'all' || p.id === who).map((p) => ({ plan, p, groups: routeOf(plan, p) })).filter((x) => x.groups.length);
        });
        paper.replaceChildren(
          ...(sheets.length ? sheets.flatMap((x) => personDocument(x, { withCrops, withInfos }, pending)) : [h('p', null, '이 일차에는 들를 부스가 없습니다.')])
        );
        const rows = sheets.flatMap(({ plan, p, groups }) => groups.flatMap((g) => g.stops.flatMap((st) => buysFor(plan, p, st.booth).map((q) => linesOf(q, st.booth).length > 0))));
        const written = rows.filter(Boolean).length;
        const infoCount = sheets.reduce((n, { plan, p, groups }) => {
          return (
            n +
            groups.reduce((m, g) => {
              return (
                m +
                g.stops.reduce((k, st) => {
                  const b = st.booth;
                  if (!b.images.length) return k;
                  if (withInfos) return k + b.images.length;
                  if (!withCrops) return k;
                  const buyers = buysFor(plan, p, b);
                  return k + b.images.filter((im) => buyers.some((q) => marksBy(q, b, im.key).length > 0)).length;
                }, 0)
              );
            }, 0)
          );
        }, 0);
        info.textContent = `살 물건을 적은 부스 ${written}곳, 빈칸으로 둔 부스 ${rows.length - written}곳${infoCount ? `, 인포 이미지 ${infoCount}장` : ''}. 인쇄 창이 열리면 대상(프린터)을 'PDF로 저장'으로 고르세요.`;
        printBtn.disabled = !sheets.length;
        // Browsers suggest the page title as the PDF file name.
        document.title = [opts.eventCode, infoCount ? '동선_살물건_인포' : '동선_살물건', scope === 'all' ? '전체' : scope, hasTeam() && (people.find((p) => p.id === who)?.name || '모두')].filter(Boolean).join('_');
      }
      async function print() {
        printBtn.disabled = true;
        const prev = printBtn.textContent;
        printBtn.textContent = '이미지 준비 중…';
        try {
          await Promise.all(pending);
        } finally {
          printBtn.textContent = prev;
          printBtn.disabled = false;
        }
        window.print();
      }
      function onKey(e) {
        if (e.key === 'Escape') close();
      }
      function close() {
        document.removeEventListener('keydown', onKey);
        document.documentElement.classList.remove('pl-lock', 'pl-printing');
        document.title = pageTitle;
        el.remove();
        returnFocus?.focus?.();
        opts.onLayerClosed?.();
      }

      draw();
      document.body.append(el);
      document.documentElement.classList.add('pl-lock', 'pl-printing');
      document.addEventListener('keydown', onKey);
      printBtn.focus();
      opts.onLayer?.(close);
      return true;
    }

    // ---------- public ----------
    function show(next) {
      view = next;
      body.replaceChildren();
      if (view === 'route') {
        renderRoute();
      } else {
        renderNotices([opts.galleryNotice?.()].filter(Boolean));
        renderGalleryBar();
        renderTiles();
      }
    }
    function setData(next) {
      if (next.team) opts.team = next.team;
      if (next.prefs) Object.assign(prefs, next.prefs);
      if (next.booths) opts.booths = next.booths;
      setBooths(opts.booths, opts.team);
      if (next.eventCode !== undefined) opts.eventCode = next.eventCode;
      srcCache.clear();
      if (!viewer) show(view);
    }
    const colorOf = (id) => people.find((p) => p.id === id)?.color || 'transparent';
    return { show, setData, colorOf, openPdf: openDocument, isBusy: () => Boolean(viewer) };
  }

  globalThis.ShinagakiPlanner = { mount };
})();
