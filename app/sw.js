// Keeps a copy of the app on the phone, so it opens without internet.
// The publishing workflow replaces 'dev' with the commit, so every release is stored as one matching set.
const VERSION = 'dev';
const PREFIX = 'shinagaki-app-';
const CACHE = PREFIX + VERSION;
const FILES = [
  './',
  'app.css',
  'app.js',
  'apple-touch-icon.png',
  'booth-editor.js',
  'icon-192.png',
  'icon-512.png',
  'manifest.webmanifest',
  'sheet.js',
  'theme.js',
  '../lib/constants.js',
  '../lib/image-fetcher.js',
  '../lib/image-match.js',
  '../lib/info-filter.js',
  '../lib/platform.js',
  '../lib/scoring.js',
  '../lib/screening.js',
  '../lib/storage.js',
  '../lib/team.js',
  '../lib/transfer.js',
  '../lib/venue-route.js',
  '../ui/device-panel.js',
  '../ui/dom.js',
  '../ui/planner-app.js',
  '../ui/planner-host.js',
  '../ui/planner.css',
  '../ui/team-panel.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'use-new-version') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const stored = () => caches.open(CACHE).then((cache) => cache.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }));
  e.respondWith(
    VERSION === 'dev'
      ? fetch(e.request).catch(async () => (await stored()) || Response.error()) // while developing, always the files as they are now
      : stored().then((hit) => hit || fetch(e.request))
  );
});
