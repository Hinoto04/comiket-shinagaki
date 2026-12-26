// Venue layout data + walking-route planner.
//
// Classic script on purpose (no import/export): the extension loads it with <script src>, and
// html-exporter inlines the very same source into the offline HTML report.
//
// C109 coordinates were measured from the official hall maps
// (https://www.comiket.co.jp/info-a/C109/C109CtlgMap.html). Units are arbitrary map units, so they
// are only meaningful for comparing distances inside one zone.
(() => {
  // Every island is numbered the same way on the official maps: 1 is at the bottom of the right-hand
  // column, numbers climb to the top, then continue down the left-hand column.
  // seg = [topY, bottomY, rowsPerColumn]; label = segment index after which the block letter is printed.
  const T_E123_60 = { label: 1, segs: [[193.9, 247.1, 7], [256.8, 318.2, 8], [343.7, 406.3, 8], [414.9, 468.1, 7]] };
  const T_E123_52 = { label: 1, segs: [[193.9, 247.1, 7], [256.8, 303.2, 6], [359.8, 406.2, 6], [414.9, 468.1, 7]] };
  const T_E123_48 = { label: 1, segs: [[208.8, 247.2, 5], [256.9, 310.1, 7], [351.7, 406.3, 7], [414.8, 453.2, 5]] };
  const T_E7_TOP = { label: 0, segs: [[129.9, 233.1, 12], [257.9, 361.1, 12]] };
  const T_E7_LOW48 = { label: 0, segs: [[388.9, 492.1, 12], [512.9, 616.1, 12]] };
  const T_E7_LOW46 = { label: 0, segs: [[388.9, 492.1, 12], [512.8, 608.2, 11]] };
  const T_E7_24 = { label: 0, segs: [[388.9, 492.1, 12]] };
  const T_E7_12 = { label: 0, segs: [[388.8, 441.3, 6]] };
  const T_W_TOP = { label: 0, segs: [[112, 180, 8], [198.7, 260.3, 7], [271.1, 363.9, 11]] };
  const T_W_LOW = { label: 2, segs: [[384.7, 446.3, 7], [458, 509, 6], [520.9, 581.1, 7], [597.8, 650.3, 6]] };
  const T_W_28 = { label: 0, segs: [[112, 180, 8], [198.8, 251.3, 6]] };
  const T_W_26 = { label: 0, segs: [[112, 180, 8], [198.8, 242.2, 5]] };
  const T_S_46 = { label: 1, segs: [[145.7, 228.3, 7], [253.7, 336.3, 7], [367.5, 475.5, 9]] };
  const T_S_44 = { label: 1, segs: [[156.5, 228.5, 6], [253.7, 336.3, 7], [367.5, 475.5, 9]] };
  const T_S_42 = { label: 1, segs: [[168.5, 228.5, 5], [253.7, 336.3, 7], [367.5, 475.5, 9]] };

  // Wall run = [firstNo, lastNo, x1, y1, x2, y2, visitorDx, visitorDy] (cells evenly spaced).
  const LAYOUTS = {
    C109: {
      source: 'https://www.comiket.co.jp/info-a/C109/C109CtlgMap.html',
      zones: [
        {
          id: 'e123',
          label: '東1·2·3홀',
          view: [20, 130, 1000, 370],
          half: 9.4,
          cross: [182, 252, 331, 410.6, 477],
          halls: [['東3', 200, 146], ['東2', 510, 146], ['東1', 820, 146]],
          wallNames: [['ア', 990, 335], ['ア', 50, 335]],
          blocks: [
            ['ユ', 87.3, T_E123_52], ['ヤ', 110.8, T_E123_60], ['モ', 134, T_E123_60], ['メ', 156.5, T_E123_60],
            ['ム', 200.2, T_E123_60], ['ミ', 222.6, T_E123_60], ['マ', 244.3, T_E123_60], ['ホ', 265.8, T_E123_60],
            ['ヘ', 287.5, T_E123_60], ['フ', 309.2, T_E123_60], ['ヒ', 331, T_E123_60], ['ハ', 365.4, T_E123_48],
            ['ノ', 397, T_E123_48], ['ネ', 420.9, T_E123_60], ['ヌ', 444.1, T_E123_60], ['ニ', 466.6, T_E123_60],
            ['ナ', 489.1, T_E123_60], ['ト', 524.8, T_E123_60], ['テ', 547.1, T_E123_60], ['ツ', 569.5, T_E123_60],
            ['チ', 592, T_E123_60], ['タ', 614.4, T_E123_60], ['ソ', 636.8, T_E123_60], ['セ', 659.5, T_E123_48],
            ['ス', 691.7, T_E123_48], ['シ', 722, T_E123_60], ['サ', 744.2, T_E123_60], ['コ', 766.6, T_E123_60],
            ['ケ', 788, T_E123_60], ['ク', 822.1, T_E123_60], ['キ', 845, T_E123_60], ['カ', 867.4, T_E123_60],
            ['オ', 889.7, T_E123_60], ['エ', 913.4, T_E123_60], ['ウ', 935.8, T_E123_60], ['イ', 958.5, T_E123_52]
          ],
          walls: {
            ア: [
              [1, 3, 987.8, 475.4, 987.8, 456.6, -12, 0], [4, 7, 994.5, 432.9, 994.5, 404.3, -18, 0],
              [8, 11, 987.8, 388.4, 987.8, 360.1, -12, 0], [12, 15, 987.8, 310.1, 987.8, 281.8, -12, 0],
              [16, 19, 994.5, 266.5, 994.5, 238.1, -18, 0], [20, 22, 987.8, 215.5, 987.8, 196.9, -12, 0],
              [23, 24, 960.4, 169, 951.8, 169, 0, 12], [25, 25, 938.9, 169, 938.9, 169, 0, 12],
              [26, 27, 925.7, 169, 917.1, 169, 0, 12], [28, 29, 905, 169, 896.4, 169, 0, 12],
              [30, 32, 875.4, 159, 857.5, 159, 0, 22], [33, 34, 776.4, 169, 768.2, 169, 0, 12],
              [35, 37, 752.5, 169, 735.4, 169, 0, 12], [38, 39, 720.7, 169, 712.1, 169, 0, 12],
              [40, 41, 650.4, 169, 642.1, 169, 0, 12], [42, 44, 626.1, 169, 609.6, 169, 0, 12],
              [45, 46, 594.6, 169, 586.4, 169, 0, 12], [47, 49, 565.7, 159, 548.2, 159, 0, 22],
              [50, 51, 465.7, 169, 457.1, 169, 0, 12], [52, 54, 441.8, 169, 425.4, 169, 0, 12],
              [55, 56, 410, 169, 401.8, 169, 0, 12], [57, 58, 340.4, 169, 332.1, 169, 0, 12],
              [59, 61, 316.4, 169, 300, 169, 0, 12], [62, 63, 285, 169, 276.8, 169, 0, 12],
              [64, 66, 253.2, 159, 235.4, 159, 0, 22], [67, 68, 146.4, 169, 138.2, 169, 0, 12],
              [69, 70, 124.6, 169, 116.4, 169, 0, 12], [71, 71, 103.6, 169, 103.6, 169, 0, 12],
              [72, 73, 91.4, 169, 82.9, 169, 0, 12],
              [74, 76, 51.6, 199.3, 51.6, 218.1, 12, 0], [77, 80, 45.2, 238.1, 45.2, 266.5, 18, 0],
              [81, 84, 51.6, 281.8, 51.6, 310.1, 12, 0], [85, 88, 51.6, 359.8, 51.6, 388.2, 12, 0],
              [93, 95, 51.6, 456.4, 51.6, 475.2, 12, 0]
            ]
          }
        },
        {
          id: 'e7',
          label: '東7홀',
          view: [70, 60, 480, 590],
          half: 10.3,
          cross: [116, 245.5, 375, 502.5, 627],
          halls: [['東7', 440, 85]],
          wallNames: [['A', 300, 100], ['A', 96, 566], ['A', 436, 526]],
          blocks: [
            ['M', 140.8, T_E7_TOP], ['L', 172.9, T_E7_TOP], ['K', 204.3, T_E7_TOP], ['J', 235.2, T_E7_TOP],
            ['I', 276.5, T_E7_TOP], ['H', 307.9, T_E7_TOP], ['G', 337.8, T_E7_TOP], ['F', 379.9, T_E7_TOP],
            ['E', 410.5, T_E7_TOP], ['D', 440.8, T_E7_TOP], ['C', 469.8, T_E7_TOP], ['B', 499.1, T_E7_TOP],
            ['W', 140.8, T_E7_LOW48], ['V', 172.9, T_E7_LOW48], ['U', 204.3, T_E7_LOW48], ['T', 235.2, T_E7_LOW48],
            ['S', 276.5, T_E7_LOW46], ['R', 307.9, T_E7_LOW46], ['Q', 337.8, T_E7_LOW46],
            ['P', 379.9, T_E7_24], ['O', 410.5, T_E7_24], ['N', 440.8, T_E7_12]
          ],
          walls: {
            A: [
              [1, 4, 377.5, 618, 396.2, 588.4, -10, -7], [5, 8, 406.1, 573.9, 424.3, 544.7, -10, -7],
              [9, 11, 448.7, 506.9, 461.5, 486.6, -10, -7], [12, 15, 475.4, 465.3, 494.3, 435.4, -10, -7],
              [16, 18, 505.8, 417.1, 518.4, 397.6, -10, -7],
              [19, 22, 394.1, 99.4, 354.6, 99.4, 0, 14], [23, 26, 265.7, 99.4, 225.7, 99.4, 0, 14],
              [27, 30, 202.9, 99.4, 163.2, 99.4, 0, 14], [31, 34, 142.2, 99.4, 103, 99.4, 0, 14],
              [35, 38, 96, 433.3, 96, 468.7, 14, 0], [39, 42, 96, 485.3, 96, 520.7, 14, 0],
              [43, 44, 96, 537.5, 96, 549.3, 14, 0], [45, 48, 96, 583, 96, 618.3, 14, 0]
            ]
          }
        },
        {
          id: 'w12',
          label: '西1·2홀',
          view: [60, 55, 910, 630],
          half: 12.1,
          cross: [102, 189.4, 265.7, 374.3, 452.2, 515, 589.5, 659],
          // West 1 and West 2 are only connected through the atrium gates.
          split: { x: 519, cross: [300, 380, 573] },
          halls: [['西1', 400, 370], ['西2', 640, 370]],
          wallNames: [['め', 84, 656], ['め', 97, 86], ['め', 406, 280], ['あ', 960, 656], ['あ', 943, 86], ['あ', 636, 280]],
          blocks: [
            ['ふ', 122.6, T_W_TOP], ['ひ', 155.1, T_W_TOP], ['は', 188.5, T_W_TOP], ['の', 220.5, T_W_TOP], ['ね', 254.5, T_W_TOP],
            ['ぬ', 285.9, T_W_26], ['に', 317.4, T_W_26], ['な', 350.1, T_W_28], ['と', 382.3, T_W_28],
            ['て', 424.4, T_W_28], ['つ', 457.7, T_W_28], ['ち', 580.9, T_W_28], ['た', 614.2, T_W_28],
            ['そ', 659.1, T_W_28], ['せ', 691.2, T_W_28], ['す', 723.6, T_W_26], ['し', 755.1, T_W_26],
            ['さ', 787.6, T_W_TOP], ['こ', 820.1, T_W_TOP], ['け', 852.5, T_W_TOP], ['く', 885.5, T_W_TOP], ['き', 919.5, T_W_TOP],
            ['む', 122.6, T_W_LOW], ['み', 155.1, T_W_LOW], ['ま', 188.5, T_W_LOW], ['ほ', 220.5, T_W_LOW], ['へ', 254.5, T_W_LOW],
            ['か', 787.6, T_W_LOW], ['お', 820.1, T_W_LOW], ['え', 852.5, T_W_LOW], ['う', 885.5, T_W_LOW], ['い', 919.5, T_W_LOW]
          ],
          walls: {
            め: [
              [1, 15, 269.3, 672.3, 105.7, 672.3, 0, -13], [16, 18, 83.8, 636.4, 83.8, 613.1, 13, 0],
              [19, 21, 74.7, 585.5, 74.7, 557.8, 22, 0], [22, 24, 83.8, 530.5, 83.8, 507.1, 13, 0],
              [25, 27, 83.8, 437.1, 83.8, 413.8, 13, 0], [28, 30, 83.8, 332.8, 83.8, 309.3, 13, 0],
              [31, 33, 83.8, 241, 83.8, 217.8, 13, 0], [34, 36, 74.7, 192.3, 74.7, 161.2, 22, 0],
              [37, 39, 83.8, 135.4, 83.8, 111.9, 13, 0], [40, 42, 118.4, 81.8, 142.4, 81.8, 0, 14],
              [43, 45, 172.6, 74.7, 202.9, 74.7, 0, 21], [46, 48, 232.5, 81.8, 256, 81.8, 0, 14],
              [49, 51, 337.8, 81.8, 361.6, 81.8, 0, 14], [52, 54, 391.8, 74.7, 424, 74.7, 0, 21],
              [55, 57, 450.1, 81.8, 473.9, 81.8, 0, 14], [58, 61, 369.2, 280, 333.7, 280, 0, -14],
              [66, 69, 298.5, 505, 298.5, 540, -14, 0], [70, 73, 298.9, 604.9, 298.9, 639.9, -14, 0]
            ],
            あ: [
              [1, 15, 773.3, 673.5, 936.7, 673.5, 0, -14],
              [22, 24, 959.9, 530.2, 959.9, 507.2, -14, 0], [25, 27, 959.9, 436.4, 959.9, 412.7, -14, 0],
              [28, 30, 959.6, 332.3, 959.6, 309, -14, 0], [31, 33, 959.3, 240.6, 959.3, 217.3, -14, 0],
              [34, 36, 964.5, 191.9, 964.5, 160.6, -20, 0], [37, 39, 959.3, 135.4, 959.3, 111.8, -14, 0],
              [40, 42, 920.1, 81.8, 896.5, 81.8, 0, 14], [43, 45, 867.9, 74.7, 836.7, 74.7, 0, 21],
              [46, 48, 807.8, 81.8, 784.5, 81.8, 0, 14], [49, 51, 703, 81.8, 679.3, 81.8, 0, 14],
              [52, 54, 650.5, 74.7, 619.5, 74.7, 0, 21], [55, 57, 589.2, 81.8, 565.9, 81.8, 0, 14],
              [58, 61, 672.3, 279.9, 707.9, 279.9, 0, -14],
              [66, 69, 742.1, 505.2, 742.1, 539.6, 14, 0], [70, 73, 742.3, 605.3, 742.3, 639.8, 14, 0]
            ]
          }
        },
        {
          id: 's12',
          label: '南1·2홀',
          view: [40, 60, 960, 480],
          half: 12.9,
          cross: [135, 241, 352, 487],
          halls: [['南1', 275, 80], ['南2', 760, 80]],
          wallNames: [['a', 64, 380], ['a', 943, 112], ['a', 969, 474]],
          blocks: [
            ['t', 121, T_S_44], ['s', 159, T_S_44], ['r', 197.2, T_S_44], ['q', 254.5, T_S_44], ['p', 292.8, T_S_44], ['o', 331.3, T_S_44],
            ['n', 382.7, T_S_46], ['m', 420.4, T_S_46], ['l', 458.5, T_S_46], ['k', 497.2, T_S_46], ['j', 560.1, T_S_46],
            ['i', 601.2, T_S_44], ['h', 643.5, T_S_44], ['g', 705.3, T_S_42], ['f', 748.7, T_S_42], ['e', 793, T_S_42],
            ['d', 835.4, T_S_46], ['c', 879.8, T_S_46], ['b', 918.3, T_S_46]
          ],
          walls: {
            a: [
              [1, 2, 899.2, 517.8, 912, 517.8, 0, -16], [3, 4, 930.9, 517.8, 943.7, 517.8, 0, -16],
              [5, 5, 969.7, 449.8, 969.7, 449.8, -16, 0], [6, 7, 969.7, 432.8, 969.7, 420.7, -16, 0],
              [8, 10, 969.7, 398.5, 969.7, 375.2, -16, 0], [11, 12, 969.7, 355.2, 969.7, 343.3, -16, 0],
              [13, 16, 969.7, 271.2, 969.7, 235.7, -16, 0], [17, 18, 969.7, 211.2, 969.7, 199, -16, 0],
              [19, 19, 969.7, 181.8, 969.7, 181.8, -16, 0], [20, 20, 969.5, 148.8, 969.5, 148.8, -16, 0],
              [21, 22, 912.6, 110, 900, 110, 0, 16], [23, 24, 874.2, 110, 861.8, 110, 0, 16],
              [25, 26, 842.5, 110, 829.9, 110, 0, 16], [27, 29, 772.7, 126.1, 734.2, 126.1, 0, 14],
              [30, 30, 625.7, 110.2, 625.7, 110.2, 0, 16], [31, 32, 598.5, 110.2, 586.1, 110.2, 0, 16],
              [33, 34, 439.6, 110.2, 427.2, 110.2, 0, 16], [35, 36, 401.2, 110.2, 388.8, 110.2, 0, 16],
              [37, 38, 369.2, 110.2, 356.8, 110.2, 0, 16], [39, 41, 242.8, 110.2, 204.4, 110.2, 0, 16],
              [42, 42, 154.4, 110.2, 154.4, 110.2, 0, 16], [43, 44, 104, 110.2, 91.6, 110.2, 0, 16],
              [45, 46, 64.4, 417.7, 64.4, 429.8, 16, 0], [47, 48, 64.4, 452.9, 64.4, 465.1, 16, 0],
              [49, 50, 64.4, 489.4, 64.4, 501.7, 16, 0], [51, 54, 428.2, 507.4, 466.5, 507.4, 0, -14]
            ]
          }
        }
      ]
    }
  };

  const AREA_ORDER = ['東', '西', '南', '北'];
  // How the halls are chained along the Big Sight concourse.
  const HALL_CHAIN = ['e7', 'e123', 'w12', 's12'];

  function getLayout(eventCode) {
    return LAYOUTS[String(eventCode || '').trim().toUpperCase()] || null;
  }

  /** '東ア-01a', '東1ホール ア 01a', '西“あ”12b', '南a-05ab' → { area, block, num, side } */
  function parseSpace(space, hall = '') {
    const norm = (s) => String(s || '').normalize('NFKC').trim();
    let s = norm(space);
    if (!s) return null;
    if (!/^[東西南北]/.test(s) && /^[東西南北]/.test(norm(hall))) s = `${norm(hall)} ${s}`;
    // Prefer a match that names the area; a bare "ア-01a" is accepted only at the very start.
    const body =
      '["\'“”「『]?([ぁ-ゖァ-ヺA-Za-z])["\'“”」』]?\\s*(?:ブロック)?\\s*[-‐‑–—−ー]?\\s*(\\d{1,2})\\s*([abAB]{0,2})(?![A-Za-z0-9])';
    const m =
      s.match(new RegExp(`([東西南北])\\s*(\\d{0,3})\\s*(?:ホール|地区|館|홀)?\\s*${body}`)) ||
      s.match(new RegExp(`^()()${body}`));
    if (!m) return null;
    const area = m[1] || '';
    let block = m[3];
    if (/[A-Za-z]/.test(block)) {
      if (area === '東') block = block.toUpperCase();
      if (area === '南') block = block.toLowerCase();
    }
    return { area, hallNo: m[2] || '', block, num: Number(m[4]), side: (m[5] || '').toLowerCase() };
  }

  function locateInZone(zone, block, num) {
    for (const [first, last, x1, y1, x2, y2, dx, dy] of zone.walls[block] || []) {
      if (num < first || num > last) continue;
      const t = last === first ? 0 : (num - first) / (last - first);
      const x = x1 + (x2 - x1) * t;
      const y = y1 + (y2 - y1) * t;
      return { x, y, sx: x + dx, sy: y + dy, wall: true };
    }
    const def = zone.blocks.find((b) => b[0] === block);
    if (!def) return null;
    const [, bx, tpl] = def;
    const rows = [];
    for (const [top, bottom, n] of tpl.segs) {
      const h = (bottom - top) / n;
      for (let i = 0; i < n; i++) rows.push(top + h * (i + 0.5));
    }
    const n = rows.length;
    if (num < 1 || num > n * 2) return null;
    const right = num <= n;
    const y = right ? rows[n - num] : rows[num - n - 1];
    const dir = right ? 1 : -1;
    return { x: bx + (dir * zone.half) / 2, y, sx: bx + dir * (zone.half + 3), sy: y };
  }

  const AREA_OF_ZONE = { e123: '東', e7: '東', w12: '西', s12: '南' };

  function locate(layout, booth) {
    const p = parseSpace(booth.space, booth.hall);
    if (!layout || !p) return null;
    for (const zone of layout.zones) {
      if (p.area && AREA_OF_ZONE[zone.id] !== p.area) continue;
      const pos = locateInZone(zone, p.block, p.num);
      if (pos) return { zone, ...pos };
    }
    return null;
  }

  // An island standing between two points forces a detour through a cross aisle.
  function isBlocked(zone, a, b) {
    const x1 = Math.min(a.sx, b.sx);
    const x2 = Math.max(a.sx, b.sx);
    const y1 = Math.min(a.sy, b.sy);
    const y2 = Math.max(a.sy, b.sy);
    return zone.blocks.some(
      ([, x, tpl]) => x > x1 && x < x2 && tpl.segs[0][0] < y2 + 1 && tpl.segs[tpl.segs.length - 1][1] > y1 - 1
    );
  }

  function leg(zone, a, b) {
    const dx = Math.abs(a.sx - b.sx);
    const acrossSplit = zone.split && a.sx < zone.split.x !== b.sx < zone.split.x;
    if (!acrossSplit && !isBlocked(zone, a, b)) return { d: dx + Math.abs(a.sy - b.sy), via: null };
    let best = { d: Infinity, via: null };
    for (const c of acrossSplit ? zone.split.cross : zone.cross) {
      const d = Math.abs(a.sy - c) + dx + Math.abs(b.sy - c);
      if (d < best.d) best = { d, via: c };
    }
    return best;
  }

  /** Shortest open path. With fixedStart, index 0 stays first. Nearest-neighbour + 2-opt + relocation. */
  function solvePath(D, fixedStart) {
    const n = D.length;
    if (n < 2) return [...Array(n).keys()];
    const length = (p) => {
      let s = 0;
      for (let i = 1; i < p.length; i++) s += D[p[i - 1]][p[i]];
      return s;
    };
    const improve = (path) => {
      let p = path;
      let better = true;
      const lo = fixedStart ? 1 : 0;
      for (let pass = 0; better && pass < 60; pass++) {
        better = false;
        for (let i = lo; i < n - 1; i++) {
          for (let j = i + 1; j < n; j++) {
            // reverse p[i..j]
            const before = (i > 0 ? D[p[i - 1]][p[i]] : 0) + (j < n - 1 ? D[p[j]][p[j + 1]] : 0);
            const after = (i > 0 ? D[p[i - 1]][p[j]] : 0) + (j < n - 1 ? D[p[i]][p[j + 1]] : 0);
            if (after < before - 1e-6) {
              p = [...p.slice(0, i), ...p.slice(i, j + 1).reverse(), ...p.slice(j + 1)];
              better = true;
            }
          }
        }
        for (let i = lo; i < n; i++) {
          const rest = p.filter((_, k) => k !== i);
          const cutLen = length(rest);
          let bestAt = -1;
          let bestLen = length(p) - 1e-6;
          for (let k = lo; k <= rest.length; k++) {
            const add =
              (k > 0 ? D[rest[k - 1]][p[i]] : 0) +
              (k < rest.length ? D[p[i]][rest[k]] : 0) -
              (k > 0 && k < rest.length ? D[rest[k - 1]][rest[k]] : 0);
            if (cutLen + add < bestLen) {
              bestLen = cutLen + add;
              bestAt = k;
            }
          }
          if (bestAt >= 0) {
            rest.splice(bestAt, 0, p[i]);
            p = rest;
            better = true;
          }
        }
      }
      return { p, len: length(p) };
    };
    const greedy = (start) => {
      const left = new Set(D.keys());
      const p = [start];
      left.delete(start);
      while (left.size) {
        const cur = p[p.length - 1];
        let next = -1;
        for (const k of left) if (next < 0 || D[cur][k] < D[cur][next]) next = k;
        p.push(next);
        left.delete(next);
      }
      return p;
    };
    const starts = fixedStart ? [0] : [...Array(n).keys()];
    const seeds = starts.map(greedy).sort((a, b) => length(a) - length(b)).slice(0, 8);
    let best = null;
    for (const seed of seeds) {
      const r = improve(seed);
      if (!best || r.len < best.len - 1e-6) best = r;
    }
    return best.p;
  }

  function orderStops(zone, stops, leftToRight) {
    const pinned = stops.filter((s) => s.pin).sort((a, b) => a.pin - b.pin);
    const free = stops.filter((s) => !s.pin);
    const nodes = pinned.length ? [pinned[pinned.length - 1], ...free] : free;
    const D = nodes.map((a) => nodes.map((b) => (a === b ? 0 : leg(zone, a.loc, b.loc).d)));
    let path = solvePath(D, pinned.length > 0).map((i) => nodes[i]);
    if (pinned.length) return [...pinned, ...path.slice(1)];
    // The path itself has no direction, so walk it the way the neighbouring zones are visited.
    const goesRight = path.length > 1 && path[0].loc.sx <= path[path.length - 1].loc.sx;
    if (goesRight !== leftToRight) path.reverse();
    return path;
  }

  function blockRank(ch) {
    if (/[ァ-ヺ]/.test(ch)) return 0;
    if (/[ぁ-ゖ]/.test(ch)) return 1;
    return /[A-Z]/.test(ch) ? 2 : 3;
  }

  function compareSpaces(a, b) {
    const pa = parseSpace(a.space, a.hall);
    const pb = parseSpace(b.space, b.hall);
    if (!pa || !pb) return pa ? -1 : pb ? 1 : String(a.circleName).localeCompare(String(b.circleName), 'ja');
    const area = (p) => (AREA_ORDER.includes(p.area) ? AREA_ORDER.indexOf(p.area) : 9);
    return (
      area(pa) - area(pb) ||
      blockRank(pa.block) - blockRank(pb.block) ||
      pa.block.codePointAt(0) - pb.block.codePointAt(0) ||
      pa.num - pb.num ||
      pa.side.localeCompare(pb.side)
    );
  }

  /**
   * booths: [{ id, space, hall, pin }] of one day.
   * Returns zones in visiting order: [{ id, label, zone|null, stops:[{ booth, loc, pin }], reversible }]
   */
  function planRoute(booths, { eventCode = '', zoneOrder = [], reversed = [] } = {}) {
    const layout = getLayout(eventCode);
    const groups = new Map();
    const add = (id, label, zone, stop) => {
      if (!groups.has(id)) groups.set(id, { id, label, zone, stops: [] });
      groups.get(id).stops.push(stop);
    };
    for (const booth of [...booths].sort(compareSpaces)) {
      const stop = { booth, pin: booth.pin || 0, loc: null };
      if (layout) {
        const hit = locate(layout, booth);
        if (hit) {
          stop.loc = hit;
          add(hit.zone.id, hit.zone.label, hit.zone, stop);
        } else {
          add('unknown', '배치도에서 찾지 못한 위치', null, stop);
        }
      } else {
        const area = parseSpace(booth.space, booth.hall)?.area;
        if (area) add(area, `${area} 지구`, null, stop);
        else add('unknown', '위치 정보 없음', null, stop);
      }
    }
    const natural = [...(layout ? HALL_CHAIN : AREA_ORDER), 'unknown'];
    const rank = (id) => {
      if (id === 'unknown') return 999;
      const i = zoneOrder.indexOf(id);
      return i >= 0 ? i : 100 + natural.indexOf(id);
    };
    const out = [...groups.values()].sort((a, b) => rank(a.id) - rank(b.id));
    const mapped = out.filter((g) => g.zone);
    for (const g of out) {
      if (g.zone) {
        // Walking down the chain (東7 → 南) means left → right on every hall map; walking back is the opposite.
        const at = mapped.indexOf(g);
        const [from, to] = at < mapped.length - 1 ? [g, mapped[at + 1]] : [mapped[at - 1] || g, g];
        const downChain = HALL_CHAIN.indexOf(from.id) <= HALL_CHAIN.indexOf(to.id);
        g.stops = orderStops(g.zone, g.stops, downChain !== reversed.includes(g.id));
      } else {
        g.stops.sort((a, b) => (a.pin || Infinity) - (b.pin || Infinity) || 0);
        if (reversed.includes(g.id) && !g.stops.some((s) => s.pin)) g.stops.reverse();
      }
      g.reversible = g.id !== 'unknown' && g.stops.length > 1 && !g.stops.some((s) => s.pin);
    }
    return out;
  }

  // ---------- dividing booths between people ----------
  // Wall booths have the long queues: some people take those, others clear the islands inside.
  const SLOW_WEIGHT = 4; // one wall booth is taken to cost about as much as this many island booths
  const METRES_PER_UNIT = { e7: 0.209, e123: 0.237, w12: 0.212, s12: 0.153 }; // from the 180 cm table pitch
  const HALL_AT_METRES = { e7: 0, e123: 150, w12: 550, s12: 750, 東: 0, 西: 400, 南: 600, 北: 700 }; // rough

  const isWall = (eventCode, booth) => Boolean(locate(getLayout(eventCode), booth)?.wall);

  /** Who takes the walls and who the islands, until the user decides. booths: [{ slow, wants }] */
  function suggestRoles(booths, people) {
    const slow = booths.filter((b) => b.slow).length;
    const quick = booths.length - slow;
    let walls = slow ? people.length : 0;
    if (slow && quick && people.length > 1) {
      const longest = (w) => Math.max((slow * SLOW_WEIGHT) / w, quick / (people.length - w));
      walls = 1;
      for (let w = 2; w < people.length; w++) if (longest(w) < longest(walls)) walls = w;
    }
    // Those who picked the most wall booths themselves go to the walls.
    const taste = (p) => booths.reduce((n, b) => n + (b.wants.includes(p) ? (b.slow ? 1 : -1) : 0), 0);
    const order = [...people].sort((a, b) => taste(b) - taste(a));
    return Object.fromEntries(people.map((p) => [p, order.indexOf(p) < walls ? 'wall' : 'island']));
  }

  /**
   * Give each booth to one person of the matching role: slow booths to 'wall', the rest to 'island'.
   * Island booths on a wall person's way, or awkward to reach for the island person, then go to the walls.
   * booths: [{ id, space, hall, slow, wants: [personId], fixed: [personId] }]; `fixed` booths stay with those people.
   * people: [{ id, role }]. Returns { [boothId]: personId } for the booths that are not fixed.
   */
  function splitBooths(booths, people, opts) {
    const out = {};
    const ids = (role) => people.filter((p) => p.role === role).map((p) => p.id);
    for (const role of ['wall', 'island']) {
      const list = booths.filter((b) => Boolean(b.slow) === (role === 'wall'));
      Object.assign(out, deal(list, ids(role).length ? ids(role) : people.map((p) => p.id), opts));
    }
    handOver(booths, out, ids('wall'), ids('island'), opts);
    if (ids('wall').length && ids('island').length > 1) {
      // Even out what is left for the island people.
      const left = booths.filter((b) => !b.slow && (b.fixed?.length || ids('island').includes(out[b.id])));
      Object.assign(out, deal(left, ids('island'), opts));
    }
    return out;
  }

  const PASSING_BY = 15; // metres of detour that still count as being on the way
  const AWKWARD = 100; // metres spent on a single booth that make a trip awkward
  const HALL_VISIT = 60; // going in and out of one more hall

  /** Moves island booths in `out` to wall people where that saves the island person far more than it costs. */
  function handOver(booths, out, walls, islands, { eventCode = '' } = {}) {
    if (!getLayout(eventCode)) return;
    const routes = new Map(
      [...walls, ...islands].map((p) => {
        const mine = booths.filter((b) => (b.fixed?.length ? b.fixed.includes(p) : out[b.id] === p));
        return [p, planRoute(mine, { eventCode }).filter((g) => g.zone)];
      })
    );
    const metres = (g, a, b) => (a && b ? leg(g.zone, a.loc, b.loc).d * METRES_PER_UNIT[g.id] : 0);
    /** What it costs to visit `stop` between stops[at - 1] and stops[at]. */
    const via = (g, stops, at, stop) => metres(g, stops[at - 1], stop) + metres(g, stop, stops[at]) - metres(g, stops[at - 1], stops[at]);
    /** Cheapest way to add these stops to a walk through the same hall. */
    function join(g, added) {
      const stops = [...g.stops];
      let cost = 0;
      for (const stop of added) {
        let best = 0;
        for (let at = 1; at <= stops.length; at++) if (via(g, stops, at, stop) < via(g, stops, best, stop)) best = at;
        cost += via(g, stops, best, stop);
        stops.splice(best, 0, stop);
      }
      return { cost, stops };
    }
    const span = (groups) => (groups.length ? Math.max(...groups.map((g) => HALL_AT_METRES[g.id])) - Math.min(...groups.map((g) => HALL_AT_METRES[g.id])) : 0);
    // A few extra stops are a favour; more would turn the wall person into an island person.
    let total = Math.ceil(booths.filter((b) => !b.slow).length / 3);
    const room = new Map(walls.map((p) => [p, Math.max(2, Math.ceil(routes.get(p).reduce((n, g) => n + g.stops.length, 0) / 2))]));

    for (;;) {
      let best = null;
      const consider = (from, g, moved, saved, near) => {
        for (const to of walls) {
          const target = routes.get(to).find((x) => x.id === g.id);
          if (!target || Math.min(total, room.get(to)) < moved.length) continue;
          const { cost, stops } = join(target, moved);
          const worth = cost <= saved / 2 && (saved >= AWKWARD || (near && cost <= PASSING_BY));
          if (worth && (!best || saved - cost > best.gain)) best = { gain: saved - cost, from, to, g, target, moved, stops };
        }
      };
      for (const p of islands) {
        const groups = routes.get(p);
        for (const g of groups) {
          const free = g.stops.filter((st) => !st.booth.fixed?.length);
          // A hall visited only for a handful of booths
          if (free.length === g.stops.length && free.length <= 3 && groups.length > 1) {
            const inside = g.stops.reduce((sum, st, i) => sum + metres(g, g.stops[i - 1], st), 0);
            consider(p, g, free, HALL_VISIT + inside + span(groups) - span(groups.filter((x) => x !== g)), false);
          }
          if (g.stops.length > 1) {
            for (const st of free) {
              const rest = g.stops.filter((x) => x !== st);
              consider(p, g, [st], via(g, rest, g.stops.indexOf(st), st), true);
            }
          }
        }
      }
      if (!best) return;
      const { from, to, g, target, moved, stops } = best;
      for (const st of moved) out[st.booth.id] = to;
      target.stops = stops;
      room.set(to, room.get(to) - moved.length);
      total -= moved.length;
      g.stops = g.stops.filter((st) => !moved.includes(st));
      if (!g.stops.length) routes.set(from, routes.get(from).filter((x) => x !== g));
    }
  }

  /** Same number of booths for everyone; then neighbouring booths together; then people's own picks. */
  function deal(booths, people, { eventCode = '' } = {}) {
    const hallOf = new Map(planRoute(booths, { eventCode }).flatMap((g) => g.stops.map((st) => [st.booth.id, HALL_AT_METRES[g.id]])));
    // The way past all free booths, cut into one piece per person.
    const free = planRoute(booths.filter((b) => !b.fixed?.length), { eventCode }).flatMap((g) => g.stops.map((st) => ({ ...st, group: g })));
    const n = free.length;
    const k = people.length;
    if (!n || !k) return {};

    const walked = [0]; // metres from the first stop to stop i
    const hall = []; // hall position; booths without a known place count as "no detour"
    free.forEach((st, i) => {
      hall.push(HALL_AT_METRES[st.group.id] ?? hall[i - 1] ?? 0);
      if (!i) return;
      const prev = free[i - 1];
      let step = 10;
      if (prev.group !== st.group) step = Math.abs(hall[i] - hall[i - 1]);
      else if (st.loc && prev.loc) step = leg(st.group.zone, prev.loc, st.loc).d * METRES_PER_UNIT[st.group.id];
      walked.push(walked[i - 1] + step);
    });
    const load = people.map((p) => {
      const mine = booths.filter((b) => b.fixed?.includes(p));
      const halls = mine.map((b) => hallOf.get(b.id)).filter((v) => v !== undefined);
      const own = [0];
      free.forEach((st, i) => own.push(own[i] + (st.booth.wants?.includes(p) ? 1 : 0)));
      return { count: mine.length, lo: Math.min(...halls), hi: Math.max(...halls), own };
    });
    // Squares keep the counts even: one booth more or less weighs as much as 200 m of walking.
    const cost = (p, i, j) => {
      const l = load[p];
      if (i === j) return l.count ** 2;
      let metres = walked[j - 1] - walked[i];
      if (l.count) metres += Math.max(0, hall[i] - l.lo) + Math.max(0, l.hi - hall[j - 1]);
      return (l.count + j - i) ** 2 + metres / 100 + 0.3 * (j - i - (l.own[j] - l.own[i]));
    };

    // best[mask][j]: the people in mask have taken the first j stops, in whatever order suits best.
    const row = n + 1;
    const best = new Float64Array(row << k).fill(Infinity);
    const from = new Int32Array(row << k);
    const by = new Int8Array(row << k);
    best[0] = 0;
    for (let mask = 0; mask < 1 << k; mask++) {
      for (let p = 0; p < k; p++) {
        if (mask & (1 << p)) continue;
        const to = (mask | (1 << p)) * row;
        for (let i = 0; i <= n; i++) {
          const base = best[mask * row + i];
          if (base === Infinity) continue;
          for (let j = i; j <= n; j++) {
            const c = base + cost(p, i, j);
            if (c < best[to + j]) {
              best[to + j] = c;
              from[to + j] = i;
              by[to + j] = p;
            }
          }
        }
      }
    }
    const out = {};
    for (let mask = (1 << k) - 1, j = n; mask; ) {
      const at = mask * row + j;
      for (let i = from[at]; i < j; i++) out[free[i].booth.id] = people[by[at]];
      j = from[at];
      mask &= ~(1 << by[at]);
    }
    return out;
  }

  globalThis.ShinagakiVenue = { LAYOUTS, getLayout, parseSpace, locate, leg, solvePath, planRoute, isWall, suggestRoles, splitBooths, compareSpaces };
})();
