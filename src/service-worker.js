// Lets the app open without a connection. The build fills in the lists; see vite.config.ts.

/** Changes with any file of the app. */
const VERSION = '__VERSION__';
/** Everything but the FFmpeg engines, saved on the first visit. */
const APP = __APP__;
/** Large, so each is saved once an export or a subtitle search has needed it. */
const ENGINES = __ENGINES__;
/** Changes with the headers the host sends. The names of the engines don't, and saved ones keep their old headers. */
const HEADERS = '__HEADERS__';

// With the address, as copies of the app on one host share their storage.
const PREFIX = `video-cropper:${self.registration.scope}:`;
const APP_CACHE = `${PREFIX}app-${VERSION}`;
const ENGINE_CACHE = `${PREFIX}engines-${HEADERS}`;

const absolute = (path) => new URL(path, self.registration.scope).href;
const home = absolute('./');
const app = new Set(APP.map(absolute));
const engines = new Set(ENGINES.map(absolute));

self.addEventListener('install', (event) => {
  // Past the browser's own cache, which could still hold an older page.
  const files = [...app].map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.addAll(files)));
});

// A new version only gets here once no page uses the old one, so nothing still needs the old files.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(PREFIX) && name !== APP_CACHE && name !== ENGINE_CACHE) await caches.delete(name);
      }
      const cache = await caches.open(ENGINE_CACHE);
      for (const request of await cache.keys()) if (!engines.has(request.url)) await cache.delete(request);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = request.url.split(/[?#]/)[0];
  if (request.mode === 'navigate') {
    if (url === home || url === `${home}index.html`) event.respondWith(page(request));
  } else if (engines.has(url)) event.respondWith(engine(event, url));
  else if (request.destination === 'worker' && app.has(url)) event.respondWith(worker(request, url));
  else if (app.has(url)) event.respondWith(saved(APP_CACHE, url).then((response) => response ?? fetch(request)));
});

/** Once a file is gone, some hosts send a page in its place, and so do networks that want a login first. */
const isPage = (response) => response.headers.get('Content-Type')?.includes('html') ?? false;

const saved = async (name, url) => (await caches.open(name)).match(url);

/** The newest page when there is a connection, and otherwise the saved one, whose files are saved with it. */
async function page(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const response = await saved(APP_CACHE, home);
    if (response) return response;
    throw error;
  }
}

/**
 * Browsers refuse a worker whose headers don't match the page's. As the page comes from the host, its workers do too,
 * or headers added by the host would stop FFmpeg for as long as an older version is saved.
 */
async function worker(request, url) {
  try {
    const response = await fetchWorker(url);
    if (response.ok && !isPage(response)) return response;
  } catch {
    // Offline.
  }
  return (await saved(APP_CACHE, url)) ?? fetch(request);
}

/** How long a worker's script is shared, in milliseconds. */
const SHARED_FOR = 10_000;
const workers = new Map();

/** Multi-threaded FFmpeg starts dozens of workers from one script, which all share a single download. */
async function fetchWorker(url) {
  let fetching = workers.get(url);
  if (!fetching) {
    fetching = fetch(url, { cache: 'reload' });
    workers.set(url, fetching);
    const forget = () => workers.delete(url);
    fetching.then((response) => (response.ok && !isPage(response) ? setTimeout(forget, SHARED_FOR) : forget()), forget);
  }
  return (await fetching).clone();
}

async function engine(event, url) {
  const known = await saved(ENGINE_CACHE, url);
  // Earlier versions could save a page here.
  if (known && !isPage(known)) return known;
  // Past the browser's own cache, which could still hold one with older headers.
  const response = await fetch(url, { cache: 'reload' });
  if (response.ok && !isPage(response)) {
    const copy = response.clone();
    // Without enough room, FFmpeg still works, but only online.
    event.waitUntil(caches.open(ENGINE_CACHE).then((cache) => cache.put(url, copy)).catch(() => {}));
  }
  return response;
}
