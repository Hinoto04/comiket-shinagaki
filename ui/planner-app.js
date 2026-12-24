// Shopping planner UI: info gallery, circle-the-item viewer, and walking route.
//
// Classic script on purpose (no import/export): used by ui/planner.html inside the extension and
// inlined verbatim into the exported offline HTML. Persistence is injected by the host page.
(() => {
  const V = globalThis.ShinagakiVenue;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DAY_ORDER = ['1일차', '2일차', '3일차', '4일차', '미분류'];
  const TAP_PX = 10;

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
  const dayRank = (d) => (DAY_ORDER.includes(d) ? DAY_ORDER.indexOf(d) : 99);

  /**
   * opts: {
   *   booths:   [{ id, circleName, authorName, day, hall, space, colorHex, circleUrl, cut, items, images:[{ key, title, source, sourceUrl }] }],
   *   plans:    { [boothId]: { checked, auto, pin, marks: { [imageKey]: [{ x, y, rx, ry, ar }] }, updatedAt } },
   *   prefs:    { day, zoneOrder: [], reversed: [] },
   *   eventCode, resolveSrc(key) → string|Promise<string>, savePlan(id, plan), savePrefs(prefs),
   *   getVisited(id), setVisited(id, bool), getMemo(id), notices: [Node|string], galleryNotice() → string, onChange()
   * }
   */
  function mount(root, opts) {
    let { booths } = opts;
    const plans = opts.plans;
    const prefs = { day: '', zoneOrder: [], reversed: [], ...opts.prefs };
    let view = 'gallery';
    let filter = booths.some((b) => b.images.length) ? 'info' : 'all';
    let query = '';
    let galleryDay = 'all';
    let shown = [];
    const tiles = new Map();
    let viewer = null;

    root.classList.add('pl-root');

    // ---------- plan state ----------
    const planOf = (id) => plans[id] || { checked: false, auto: false, pin: 0, marks: {} };
    const isChecked = (b) => Boolean(plans[b.id]?.checked);
    const marksOf = (b, key) => plans[b.id]?.marks?.[key] || [];
    const markCount = (b) => b.images.reduce((n, im) => n + marksOf(b, im.key).length, 0);
    const days = () => [...new Set(booths.map((b) => b.day || '미분류'))].sort((a, b) => dayRank(a) - dayRank(b));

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
    function setMarks(id, key, marks) {
      updatePlan(id, (p) => {
        if (marks.length) p.marks[key] = marks;
        else delete p.marks[key];
        const any = Object.values(p.marks).some((m) => m.length);
        if (any && !p.checked) {
          p.checked = true;
          p.auto = true;
        } else if (!any && p.auto) {
          p.checked = false;
          p.auto = false;
          p.pin = 0;
        }
      });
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

    function ellipses(marks) {
      return marks.flatMap((m) => [
        s('ellipse', { cx: m.x, cy: m.y, rx: m.rx, ry: m.ry, class: 'pl-halo' }),
        s('ellipse', { cx: m.x, cy: m.y, rx: m.rx, ry: m.ry, class: 'pl-ring' })
      ]);
    }
    const overlay = (marks) => s('svg', { class: 'pl-overlay', viewBox: '0 0 1 1', preserveAspectRatio: 'none' }, ellipses(marks));

    /** Cut-out of the circled part, so the route list shows exactly what to buy. */
    function crop(b, im, mark, height, onclick) {
      const rw = clamp(mark.rx * 2.8, 0.08, 1);
      const rh = clamp(mark.ry * 2.7, 0.05, 1);
      const x0 = clamp(mark.x - rw / 2, 0, 1 - rw);
      const y0 = clamp(mark.y - rh / 2, 0, 1 - rh);
      const aspect = (rw * (mark.ar || 0.7)) / rh;
      const w = Math.min(height * aspect, height * 2.4);
      const hh = w / aspect;
      const img = h('img', {
        class: 'pl-crop-img',
        alt: '동그라미 친 부분',
        draggable: 'false',
        style: `width:${w / rw}px;left:${(-x0 * w) / rw}px;top:${(-y0 * hh) / rh}px`
      });
      img.dataset.key = im.key;
      loadInto(img);
      return h('button', { type: 'button', class: 'pl-crop', style: `width:${w}px;height:${hh}px`, title: '인포에서 보기', onclick }, img);
    }

    // ---------- shared bits ----------
    const spaceText = (b) => b.space || '위치 미상';
    function checkButton(b, cls = '') {
      const input = h('input', { type: 'checkbox', checked: isChecked(b) });
      input.addEventListener('change', () => setChecked(b.id, input.checked));
      return h('label', { class: `pl-check ${cls}` }, input, h('span', null, '살 것 있음'));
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
    const inDay = (b) => galleryDay === 'all' || (b.day || '미분류') === galleryDay;
    const FILTERS = {
      info: ['인포 있음', (b) => b.images.length > 0],
      all: ['전체', () => true],
      checked: ['살 부스', isChecked],
      todo: ['아직 안 고름', (b) => b.images.length > 0 && !isChecked(b)],
      none: ['인포 없음', (b) => b.images.length === 0]
    };

    function renderGalleryBar() {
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
          chips([['all', '전체 일차', booths.length], ...days().map((d) => [d, d, booths.filter((b) => (b.day || '미분류') === d).length])], galleryDay, (k) => {
            galleryDay = k;
            redraw();
          })
        ),
        h(
          'div',
          { class: 'pl-row' },
          chips(
            Object.entries(FILTERS).map(([k, [label, test]]) => [k, label, booths.filter((b) => inDay(b) && test(b)).length]),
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
      const foot = h('div', { class: 'pl-tile-foot' }, check, marksLabel);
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
        svgHost.append(img, overlay(marksOf(b, im.key)));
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
        const items = (b.items || []).slice(0, 8).map((it) => h('li', null, `${it.name}${it.price ? ` ¥${Number(it.price).toLocaleString()}` : ''}`));
        frame.append(cut || '', items.length ? h('ul', { class: 'pl-items' }, items) : h('p', null, '수집된 인포가 없습니다'));
      }

      el.append(
        frame,
        h(
          'div',
          { class: 'pl-tile-head' },
          h('span', { class: 'pl-space' }, b.colorHex ? h('i', { class: 'pl-dot', style: `background:${b.colorHex}` }) : null, spaceText(b)),
          h('span', { class: 'pl-day' }, b.day || '미분류'),
          h('strong', { class: 'pl-name' }, b.circleName),
          b.circleUrl ? h('a', { class: 'pl-link', href: b.circleUrl, target: '_blank', rel: 'noopener' }, 'circle.ms ↗') : null
        ),
        foot
      );

      function refresh() {
        const n = markCount(b);
        el.classList.toggle('on', isChecked(b));
        check.querySelector('input').checked = isChecked(b);
        marksLabel.textContent = n ? `⭕ ${n}` : '';
        if (svgHost) svgHost.querySelector('.pl-overlay').replaceChildren(...ellipses(marksOf(b, b.images[idx].key)));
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
          return [b.circleName, b.authorName, b.space, opts.getMemo?.(b.id), ...(b.items || []).map((i) => i.name)].join(' ').toLowerCase().includes(q);
        })
        .sort((a, b) => dayRank(a.day || '미분류') - dayRank(b.day || '미분류') || V.compareSpaces(a, b));
      observer.disconnect();
      tiles.clear();
      for (const b of shown) tiles.set(b.id, buildTile(b));
      body.replaceChildren(
        shown.length
          ? h('div', { class: 'pl-grid' }, [...tiles.values()].map((t) => t.el))
          : h('div', { class: 'pl-empty' }, h('h3', null, '조건에 맞는 부스가 없습니다'), h('p', null, booths.length ? '위의 필터나 검색어를 바꿔 보세요.' : '먼저 대시보드에서 부스 목록과 인포를 수집해 주세요.'))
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
      const undoBtn = h('button', { type: 'button', class: 'pl-btn', onclick: doUndo }, '↶ 되돌리기');
      const modeBtns = [
        ['draw', '⭕ 동그라미'],
        ['move', '✋ 이동']
      ].map(([m, label]) => h('button', { type: 'button', class: 'pl-btn', 'data-mode': m, onclick: () => setMode(m) }, label));
      const prevBtn = h('button', { type: 'button', class: 'pl-btn', onclick: () => go(-1) }, '← 이전');
      const nextBtn = h('button', { type: 'button', class: 'pl-btn', onclick: () => go(1) }, '다음 →');
      const closeBtn = h('button', { type: 'button', class: 'pl-btn', onclick: close }, '닫기');
      const el = h(
        'div',
        { class: 'pl-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '인포 크게 보기' },
        h('div', { class: 'pl-vbar' }, title, closeBtn),
        stage,
        strip,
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
        svg.replaceChildren(...ellipses(list2), ...(preview ? ellipses([preview]) : []));
        if (selected >= 0 && list2[selected] && !preview) {
          const m = list2[selected];
          svg.querySelectorAll('.pl-ring')[selected]?.classList.add('sel');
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
          for (const k of Object.keys(p)) delete p[k];
          Object.assign(p, last.plan);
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
          h('span', { class: 'pl-vpos' }, `${booth.day || '미분류'} · ${pos + 1}/${list.length}`),
          im.sourceUrl ? h('a', { href: im.sourceUrl, target: '_blank', rel: 'noopener' }, '출처 ↗') : ''
        );
        prevBtn.disabled = pos === 0;
        nextBtn.disabled = pos === list.length - 1;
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
            status.textContent = '이미지를 불러오지 못했습니다. 대시보드에서 [이미지 오프라인 캐시]를 실행해 보세요.';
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
      }

      viewer = { refresh: sync };
      root.append(el);
      document.documentElement.classList.add('pl-lock');
      document.addEventListener('keydown', onKey);
      resizer.observe(stage);
      setMode('draw');
      load(pos);
      closeBtn.focus();
    }

    // ---------- route ----------
    function mapSvg(group) {
      const { zone, stops } = group;
      const [vx, vy, vw, vh] = zone.view;
      const g = [];
      for (const [name, x, y] of zone.halls) g.push(s('text', { x, y, class: 'pl-m-hall' }, name));
      for (const [ch, x, tpl] of zone.blocks) {
        for (const [top, bottom] of tpl.segs) {
          g.push(s('rect', { x: x - zone.half, y: top, width: zone.half * 2, height: bottom - top, class: 'pl-m-island' }));
        }
        const cur = tpl.segs[tpl.label];
        const next = tpl.segs[tpl.label + 1];
        g.push(s('text', { x, y: next ? (cur[1] + next[0]) / 2 : cur[1] + 10, class: 'pl-m-block' }, ch));
      }
      for (const [ch, runs] of Object.entries(zone.walls)) {
        for (const [, , x1, y1, x2, y2] of runs) g.push(s('line', { x1, y1, x2, y2, class: 'pl-m-wall' }));
        const [, , x1, y1] = runs[0];
        g.push(s('text', { x: x1, y: y1 + 18, class: 'pl-m-block' }, ch));
      }
      const pts = [];
      stops.forEach((stop, i) => {
        if (i > 0) {
          const { via } = V.leg(zone, stops[i - 1].loc, stop.loc);
          if (via !== null) pts.push([stops[i - 1].loc.sx, via], [stop.loc.sx, via]);
        }
        pts.push([stop.loc.sx, stop.loc.sy]);
      });
      if (pts.length > 1) g.push(s('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'pl-m-path' }));

      // Neighbouring stops on the same table row would overlap, so they share one label (e.g. "3-4").
      const nextUp = stops.find((st) => !opts.getVisited(st.booth.id));
      const groups = [];
      stops.forEach((stop) => {
        const last = groups[groups.length - 1];
        if (last && Math.hypot(last.x - stop.loc.sx, last.y - stop.loc.sy) < 17) last.stops.push(stop);
        else groups.push({ x: stop.loc.sx, y: stop.loc.sy, stops: [stop] });
      });
      for (const c of groups) {
        const nos = c.stops.map((st) => st.no);
        const label = nos.length > 1 ? `${nos[0]}-${nos[nos.length - 1]}` : String(nos[0]);
        const w = Math.max(19, label.length * 7 + 9);
        const state = c.stops.includes(nextUp) ? 'next' : c.stops.every((st) => opts.getVisited(st.booth.id)) ? 'done' : '';
        const pin = s(
          'g',
          { class: `pl-m-stop ${state}`, transform: `translate(${c.x} ${c.y})` },
          s('title', null, c.stops.map((st) => `${st.no}. ${spaceText(st.booth)} ${st.booth.circleName}`).join('\n')),
          s('rect', { x: -w / 2, y: -9.5, width: w, height: 19, rx: 9.5 }),
          s('text', { y: 0.5 }, label)
        );
        pin.addEventListener('click', () => {
          const row = body.querySelector(`[data-stop="${CSS.escape(c.stops[0].booth.id)}"]`);
          row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          row?.classList.add('flash');
          setTimeout(() => row?.classList.remove('flash'), 1200);
        });
        g.push(pin);
      }
      const svg = s('svg', { viewBox: `${vx} ${vy} ${vw} ${vh}`, class: 'pl-map', role: 'img', 'aria-label': `${group.label} 동선 지도` }, g);
      svg.style.setProperty('--w', `${Math.round(vw * 1.15)}px`);
      return h('div', { class: 'pl-map-scroll' }, svg);
    }

    function stopRow(stop, group) {
      const b = stop.booth;
      const done = opts.getVisited(b.id);
      const openAt = (im) => {
        const list = b.images.map((x) => ({ booth: b, im: x }));
        openViewer(list, im ? b.images.indexOf(im) : 0);
      };
      const crops = b.images.flatMap((im) => marksOf(b, im.key).map((m) => crop(b, im, m, 92, () => openAt(im))));
      const memo = opts.getMemo?.(b.id);
      const doneInput = h('input', { type: 'checkbox', checked: done });
      doneInput.addEventListener('change', () => {
        opts.setVisited(b.id, doneInput.checked);
        renderRoute();
      });
      let detail = null;
      if (crops.length) detail = h('div', { class: 'pl-crops' }, crops);
      else if ((b.items || []).length) {
        detail = h('div', { class: 'pl-stop-items' }, b.items.slice(0, 6).map((it) => `${it.name}${it.price ? ` ¥${Number(it.price).toLocaleString()}` : ''}`).join(' · '));
      }
      return h(
        'li',
        { class: `pl-stop${done ? ' done' : ''}${stop.isNext ? ' next' : ''}`, 'data-stop': b.id },
        h('span', { class: 'pl-no' }, String(stop.no)),
        h(
          'div',
          { class: 'pl-stop-main' },
          h('div', { class: 'pl-stop-head' }, h('span', { class: 'pl-space' }, spaceText(b)), h('strong', null, b.circleName), b.authorName ? h('small', null, b.authorName) : null),
          detail,
          memo ? h('div', { class: 'pl-memo' }, memo) : null,
          h(
            'div',
            { class: 'pl-stop-actions' },
            b.images.length ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => openAt() }, '인포 보기') : null,
            h(
              'button',
              {
                type: 'button',
                class: `pl-btn small${stop.pin ? ' on' : ''}`,
                'aria-pressed': String(Boolean(stop.pin)),
                title: `${group.label} 안에서 먼저 들릅니다. 여러 곳이면 누른 순서대로 갑니다.`,
                onclick: () => {
                  updatePlan(b.id, (p) => {
                    p.pin = p.pin ? 0 : Date.now();
                  });
                  renderRoute();
                }
              },
              stop.pin ? '📌 먼저 가기' : '먼저 가기'
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'pl-btn small',
                title: '동선에서 빼기 (동그라미는 남습니다)',
                onclick: () => {
                  setChecked(b.id, false);
                  renderRoute();
                }
              },
              '빼기'
            )
          )
        ),
        h('label', { class: 'pl-done' }, doneInput, h('span', null, '완료'))
      );
    }

    function renderRoute() {
      const picked = booths.filter(isChecked);
      const dayList = days().filter((d) => picked.some((b) => (b.day || '미분류') === d));
      if (!dayList.includes(prefs.day)) prefs.day = dayList[0] || '';
      const savePrefs = () => opts.savePrefs({ ...prefs });

      if (!picked.length) {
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

      const today = picked.filter((b) => (b.day || '미분류') === prefs.day);
      const groups = V.planRoute(
        today.map((b) => ({ ...b, pin: plans[b.id].pin || 0 })),
        { eventCode: opts.eventCode, zoneOrder: prefs.zoneOrder, reversed: prefs.reversed }
      );
      const byId = new Map(today.map((b) => [b.id, b]));
      const all = groups.flatMap((g) => g.stops);
      all.forEach((st, i) => {
        st.booth = byId.get(st.booth.id);
        st.no = i + 1;
      });
      const nextUp = all.find((st) => !opts.getVisited(st.booth.id));
      if (nextUp) nextUp.isNext = true;
      const doneCount = all.filter((st) => opts.getVisited(st.booth.id)).length;

      bar.replaceChildren(
        h(
          'div',
          { class: 'pl-row' },
          chips(dayList.map((d) => [d, d, picked.filter((b) => (b.day || '미분류') === d).length]), prefs.day, (d) => {
            prefs.day = d;
            savePrefs();
            renderRoute();
          }),
          h(
            'div',
            { class: 'pl-summary', 'aria-live': 'polite' },
            nextUp ? `완료 ${doneCount}/${all.length} · 다음 ${spaceText(nextUp.booth)} ${nextUp.booth.circleName}` : `${all.length}곳을 모두 돌았습니다`
          )
        )
      );

      const layout = V.getLayout(opts.eventCode);
      renderNotices(
        layout ? [] : [opts.layoutNotice?.() || `행사 코드 ${opts.eventCode || '(없음)'}의 배치도 데이터가 없어 블록·번호 순서로만 정렬했습니다.`]
      );

      const zoneIds = groups.filter((g) => g.id !== 'unknown').map((g) => g.id);
      const moveZone = (id, d) => {
        const order = [...zoneIds];
        const i = order.indexOf(id);
        [order[i], order[i + d]] = [order[i + d], order[i]];
        prefs.zoneOrder = [...order, ...prefs.zoneOrder.filter((z) => !order.includes(z))];
        savePrefs();
        renderRoute();
      };
      const scrolls = new Map([...body.querySelectorAll('.pl-zone')].map((z) => [z.dataset.zone, z.querySelector('.pl-map-scroll')?.scrollLeft]));
      const sections = groups.map((g) => {
        const zi = zoneIds.indexOf(g.id);
        return h(
          'section',
          { class: 'pl-zone', 'data-zone': g.id },
          h(
            'div',
            { class: 'pl-zone-head' },
            h('h2', null, g.label, h('small', null, `${g.stops.length}곳`)),
            h(
              'div',
              { class: 'pl-group' },
              zi > 0 ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => moveZone(g.id, -1) }, '↑ 먼저') : null,
              zi >= 0 && zi < zoneIds.length - 1 ? h('button', { type: 'button', class: 'pl-btn small', onclick: () => moveZone(g.id, 1) }, '↓ 나중에') : null,
              g.reversible
                ? h(
                    'button',
                    {
                      type: 'button',
                      class: `pl-btn small${prefs.reversed.includes(g.id) ? ' on' : ''}`,
                      'aria-pressed': String(prefs.reversed.includes(g.id)),
                      onclick: () => {
                        prefs.reversed = prefs.reversed.includes(g.id) ? prefs.reversed.filter((z) => z !== g.id) : [...prefs.reversed, g.id];
                        savePrefs();
                        renderRoute();
                      }
                    },
                    '⇄ 반대로 돌기'
                  )
                : null
            )
          ),
          g.id === 'unknown' ? h('p', { class: 'pl-hint' }, '부스 위치가 비어 있거나 배치도에 없는 번호입니다. 대시보드의 [편집]에서 위치를 확인해 주세요.') : null,
          g.zone ? mapSvg(g) : null,
          h('ol', { class: 'pl-stops' }, g.stops.map((st) => stopRow(st, g)))
        );
      });
      body.replaceChildren(...sections);
      for (const sec of sections) {
        const sc = sec.querySelector('.pl-map-scroll');
        if (!sc) continue;
        const kept = scrolls.get(sec.dataset.zone);
        if (kept !== undefined) {
          sc.scrollLeft = kept;
        } else {
          const target = sec.querySelector('.pl-m-stop.next') || sec.querySelector('.pl-m-stop');
          const r = target.getBoundingClientRect();
          sc.scrollLeft = r.left - sc.getBoundingClientRect().left - sc.clientWidth / 2;
        }
      }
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
      booths = next.booths;
      if (next.eventCode !== undefined) opts.eventCode = next.eventCode;
      srcCache.clear();
      if (!viewer) show(view);
    }
    return { show, setData, isBusy: () => Boolean(viewer) };
  }

  globalThis.ShinagakiPlanner = { mount };
})();
