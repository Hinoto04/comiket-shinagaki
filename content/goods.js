// Reads what a circle registered for sale (頒布予定) from its circle.ms page: name, size, pages, price.
// A classic script: used inside the page by content/circle-ms.js and on fetched pages by offscreen/parser.js.
(() => {
  const SECTION = '#hanpu, .circle-distribution-programs'; // classic-webcatalog / webcatalog
  const SHEET = /(?<![作商製])品書|おしながき|しながき|シナガキ|頒布物?(?:一覧|リスト)|shinagaki/i;
  const PLACEHOLDER = /no[-_]?image|r18[-_]?bookcover|spacer|blank|loading|dummy|1x1/i;
  const MAX_GOODS = 60;

  const COLUMNS = {
    name: /^(?:誌名|品名|商品名|タイトル)(?:予定)?$/,
    genre: /^ジャンル/,
    size: /^サイズ/,
    pages: /^ページ/,
    price: /^(?:予定)?(?:頒布)?(?:予定)?価/,
    issued: /^発行/,
    note: /^(?:備考|コメント|説明|内容|補足)/,
    cover: /^(?:表紙|画像)/
  };

  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const text = (el) => clean(el?.textContent);
  const half = (v) => clean(v).replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  /** Fields left empty by the circle are shown as a dash. */
  const value = (v) => (/^[-ー－―–—]*$/.test(clean(v)) ? '' : clean(v));

  function readPrice(raw) {
    const t = value(raw);
    const plain = half(t).match(/^[¥\\]?\s*(\d[\d,]*)\s*(?:円|yen)?$/i);
    const price = plain ? Number(plain[1].replace(/,/g, '')) : 0;
    // "未定", "500～1000円" or free of charge cannot be written as one amount: keep the circle's words
    return price > 0 ? { price } : { price: 0, ...(t ? { priceText: t.slice(0, 40) } : {}) };
  }

  function readPages(raw) {
    const t = half(value(raw));
    const n = t.match(/^(\d+)\s*(?:ページ|p|頁)?$/i);
    return n ? (Number(n[1]) ? n[1] : '') : t.slice(0, 20);
  }

  /** The picture of an item, or '' when the page only shows a "no image" stand-in. */
  function coverOf(el, baseUrl) {
    for (const img of el?.querySelectorAll('img') || []) {
      const src = img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src') || '';
      if (!src || PLACEHOLDER.test(src) || /img_icon|\/icons?\//i.test(src)) continue;
      try {
        const url = new URL(src, baseUrl).href;
        if (/^https:/.test(url)) return { url, full: fullOf(img, baseUrl) || url };
      } catch {
        // not an address
      }
    }
    return null;
  }
  function fullOf(img, baseUrl) {
    const href = img.closest('a[href]')?.getAttribute('href') || '';
    return /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(href) ? new URL(href, baseUrl).href : '';
  }

  function toGoods(raw, coverEl, baseUrl) {
    const pic = coverOf(coverEl, baseUrl);
    return {
      name: value(raw.name).slice(0, 200),
      ...readPrice(raw.price),
      size: half(value(raw.size)).slice(0, 40),
      pages: readPages(raw.pages),
      genre: value(raw.genre).slice(0, 80),
      isNew: /^(?:新刊|new)$/i.test(raw.issued || ''),
      note: value(raw.note).slice(0, 300),
      tags: '',
      ...(pic ? { coverUrl: pic.url, fullUrl: pic.full } : {})
    };
  }

  /** Cells of a table by row and column, with merged cells standing in every place they cover. */
  function gridOf(table) {
    const grid = [];
    [...table.rows].forEach((tr, r) => {
      grid[r] = grid[r] || [];
      let c = 0;
      for (const cell of tr.cells) {
        while (grid[r][c]) c++;
        const wide = Math.min(20, cell.colSpan || 1);
        const high = Math.min(table.rows.length - r, cell.rowSpan || 1);
        for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) (grid[r + y] = grid[r + y] || [])[c + x] = { cell, own: y === 0 };
        c += wide;
      }
    });
    return grid;
  }

  /**
   * One heading row (表紙, 誌名予定, ジャンル予定, サイズ, ページ数, 頒布価格, 発行(予定)). Each item under it takes three
   * rows sharing one cover cell: the values, a description, and tags. A last row "その他" is free text.
   */
  function readTable(table, baseUrl) {
    const goods = [];
    let cols = null;
    gridOf(table).forEach((row) => {
      const found = {};
      row.forEach((at, c) => {
        if (!at?.own || at.cell.querySelector('img')) return;
        const t = text(at.cell);
        if (t.length > 14 || /\d/.test(half(t))) return;
        for (const [k, re] of Object.entries(COLUMNS)) if (!(k in found) && re.test(t)) return void (found[k] = c);
      });
      if ('name' in found && ('price' in found || 'size' in found)) {
        cols = found;
        return;
      }
      if (!cols) return;
      const cellOf = (k) => (k in cols ? row[cols[k]]?.cell : null);
      const name = row[cols.name];
      if (!name) return;
      const merged = [cols.price, cols.size].some((c) => c !== undefined && row[c]?.cell === name.cell);
      if (!name.own || merged) {
        const own = [...new Set(row.filter((x) => x?.own).map((x) => x.cell))];
        const extra = value(own.filter((x) => x.tagName !== 'TH').map(text).join(' '));
        const last = goods.at(-1);
        if (!extra) return;
        if (own.some((x) => x.tagName === 'TH')) goods.push(toGoods({ note: extra }, null, baseUrl));
        else if (last && own.some((x) => x.matches('.infotable-right'))) last.tags = extra.slice(0, 200);
        else if (last) last.note = clean(`${last.note} ${extra}`).slice(0, 300);
        return;
      }
      if (name.cell.tagName === 'TH' && !value(text(cellOf('price')))) return; // a second heading line
      const raw = Object.fromEntries(['name', 'genre', 'size', 'pages', 'price', 'issued', 'note'].map((k) => [k, text(cellOf(k))]));
      goods.push(toGoods(raw, cellOf('cover'), baseUrl));
    });
    return goods;
  }

  /** The new site shows a card per item, with a small grey label in front of each value. */
  function readCard(card, baseUrl) {
    const raw = { name: text(card.querySelector('.text-h6')), note: text(card.querySelector('.text-pre-line')), issued: text(card.querySelector('.new-tag')) };
    for (const label of card.querySelectorAll('.gray-tag')) {
      const k = ['genre', 'size', 'pages', 'price'].find((x) => COLUMNS[x].test(text(label)));
      if (k) raw[k] = text(label.nextElementSibling);
    }
    return toGoods(raw, card, baseUrl);
  }

  /**
   * Returns { goods, sheets, unread }.
   * sheets: pictures the circle registered as an item but named お品書き; unread: something is
   * registered but its form was not understood.
   */
  function read(doc, baseUrl) {
    const boxes = [...doc.querySelectorAll(SECTION)];
    const all = boxes.flatMap((box) =>
      box.matches('.circle-distribution-programs')
        ? [readCard(box, baseUrl)]
        : [...box.querySelectorAll('table')].flatMap((t) => readTable(t, baseUrl))
    );
    const seen = new Set();
    const goods = [];
    const sheets = [];
    for (const g of all) {
      const { fullUrl, ...item } = g;
      if (SHEET.test(g.name) && !g.price) {
        if (g.coverUrl) sheets.push({ url: fullUrl, thumbUrl: g.coverUrl, title: g.name });
        continue;
      }
      const key = JSON.stringify([g.name, g.size, g.pages, g.price, g.priceText, g.note]);
      if ((!g.name && !g.note) || seen.has(key)) continue;
      seen.add(key);
      goods.push(item);
    }
    return { goods: goods.slice(0, MAX_GOODS), sheets, unread: !all.length && boxes.some((b) => b.querySelector('img') || text(b).length > 4) };
  }

  /** Pictures inside the list are covers of the items, not infos. */
  const holds = (el) => Boolean(el.closest(SECTION));
  /** Buttons, logos and stand-ins of the site itself, adverts, and circle cuts. */
  const isSitePart = (url) =>
    /\.circle\.ms\/(?:common|assets|images|parts|_nuxt)\//i.test(url) || /\.blob\.core\.windows\.net\/(?:bunner|advert-banner)\//i.test(url) || /\/Spa\/CachedImage\/\d+\/(?:1|2|265)\//i.test(url);

  globalThis.ShinagakiGoods = { read, holds, isSitePart };
})();
