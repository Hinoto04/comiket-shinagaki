// Shared constants and default configuration for Comiket Shinagaki Collector

export const DEFAULT_SETTINGS = {
  eventCode: 'C109', // Used for scoring/searching posts (editable in dashboard)
  eventTitle: '코미케 부스 인포 모음 (お品書き)',
  sources: {
    circleMs: true,
    pixiv: true,
    x: false // Opt-in: opens a single reused background tab using the user's logged-in X session
  },
  pixiv: {
    maxRecentWorks: 10,
    maxPagesPerWork: 4,
    recencyDays: 60,
    minScore: 4,
    delayMs: 750,
    preferOriginal: false
  },
  x: {
    maxTweetsPerProfile: 20,
    maxImagesPerBooth: 4,
    minScore: 3,
    delayMs: 4200,
    useSearchQuery: true,
    onlyIfMissing: true
  },
  circleMs: {
    delayMs: 900,
    useTabFallback: true
  },
  images: {
    embedInHtml: true,
    maxWidth: 1600,
    jpegQuality: 0.86
  },
  prompt: {
    language: 'ko', // 'ko' | 'ja' | 'en'
    batchSize: 10,
    includeJsonSchema: true,
    onlyUnresolved: true
  }
};

// High-signal keywords for identifying お品書き / booth price-list images
export const SHINAGAKI_KEYWORDS = {
  strong: [
    'お品書き',
    'おしながき',
    '品書き',
    'しながき',
    '頒布物一覧',
    '頒布物リスト',
    '頒布リスト',
    '新刊セット',
    'メニュー',
    'menu',
    'shinagaki',
    'oshinagaki',
    '시나가키',
    '인포',
    '품목표',
    '가격표'
  ],
  medium: [
    '頒布物',
    '頒布情報',
    '新刊情報',
    '既刊',
    '新刊',
    'グッズ',
    'ポスター',
    '告知',
    'おしらせ',
    'お知らせ',
    'コミケ',
    'コミックマーケット',
    'スペース',
    'お取り置き',
    '取り置き',
    '会場限定',
    'イベント頒布',
    '即売会',
    'comiket',
    '코미케',
    '신간',
    '구간',
    '굿즈',
    '통판',
    '부스'
  ],
  priceHints: [
    '¥',
    '￥',
    '円',
    '円〜',
    '円～',
    '00円',
    '無料',
    '無料配布',
    '価格',
    'セット'
  ],
  negative: [
    '依頼',
    'skeb',
    'commission',
    'rkgk',
    '落書き',
    'らくがき',
    'wip',
    '練習',
    '誕生日',
    'birthday',
    'fanbox始めました',
    '通販のみ'
  ]
};

export const DAY_ORDER = ['1일차', '2일차', '3일차', '4일차', '미분류'];

export const COLOR_TAG_MAP = {
  '1': { name: '오렌지', hex: '#f97316' },
  '2': { name: '핑크', hex: '#ec4899' },
  '3': { name: '옐로우', hex: '#eab308' },
  '4': { name: '그린', hex: '#22c55e' },
  '5': { name: '블루', hex: '#3b82f6' },
  '6': { name: '스카이', hex: '#06b6d4' },
  '7': { name: '퍼플', hex: '#a855f7' },
  '8': { name: '브라운', hex: '#a16207' },
  '9': { name: '레드', hex: '#ef4444' }
};

export const STATUS_LABELS = {
  pending: { label: '대기', badge: 'pending', emoji: '⏳' },
  found: { label: '확보', badge: 'found', emoji: '✅' },
  candidate: { label: '후보', badge: 'candidate', emoji: '⚠️' },
  missing: { label: '미확인', badge: 'missing', emoji: '❌' },
  manual: { label: '수동/Gemini', badge: 'manual', emoji: '🤖' },
  error: { label: '오류', badge: 'error', emoji: '⛔' }
};

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function jitter(baseMs, ratio = 0.25) {
  const delta = baseMs * ratio;
  return Math.max(150, Math.round(baseMs - delta + Math.random() * delta * 2));
}
