// Shared constants and default configuration for Comiket Shinagaki Collector

export const DEFAULT_SETTINGS = {
  eventCode: 'C109', // Posts are picked by this code or お品書き in the title (editable in dashboard)
  eventTitle: '코미케 부스 인포 모음 (お品書き)',
  collect: {
    skipAdopted: false // Only look for booths that have no adopted info yet
  },
  sources: {
    circleMs: true,
    pixiv: true,
    x: false // Opt-in: opens a single reused background tab using the user's logged-in X session
  },
  filter: {
    checkLayout: true // Within matching posts, drop pictures that are not laid out like an info sheet
  },
  pixiv: {
    titleScanWorks: 48, // Newest works whose titles are read (one request)
    maxPagesPerWork: 4,
    recencyDays: 60, // An お品書き without the event code must be this new
    delayMs: 750,
    preferOriginal: false
  },
  x: {
    maxTweetsPerProfile: 20, // Posts with pictures read per author
    maxImagesPerBooth: 4,
    delayMs: 4200,
    onlyIfMissing: true,
    searchByName: true // Look up the author's name when the linked account has no sheet (needs an X login)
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

/** The phone app (app/), published by .github/workflows/app.yml */
export const APP_URL = 'https://hinoto04.github.io/comiket-shinagaki/app/';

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
