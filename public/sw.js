/* 潮汐清单 · service worker
   App shell is precached. Safe JSON GET responses are cached network-first.
   Writes are never cached; responses with Set-Cookie are never stored. */

const VERSION = "tide-notes-v3";
const SHELL_CACHE = `${VERSION}-shell`;
const API_CACHE = `${VERSION}-api`;
const SHELL_URLS = [
  "/",
  "/app.js",
  "/styles.css",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/assets/fonts/tide-serif.woff2",
];
const CACHED_API_PATHS = [
  "/api/auth/session",
  "/api/todos",
  "/api/todos/overdue",
  "/api/todos/history",
];

let authScope = "anon";
const SCOPE_META_URL = "/__tide_scope__";

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function scopedCacheUrl(requestUrl, scope = authScope) {
  const url = new URL(requestUrl, self.location.origin);
  url.searchParams.set("__tide_scope", scope || "anon");
  return url.toString();
}

async function cacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  await cache.addAll(SHELL_URLS.map((url) => new Request(url, { cache: "reload" })));
}

async function clearApiCache() {
  authScope = "anon";
  await caches.delete(API_CACHE);
  await caches.open(API_CACHE);
}

async function getScope() {
  if (authScope && authScope !== "anon") return authScope;
  try {
    const cache = await caches.open(API_CACHE);
    const stored = await cache.match(SCOPE_META_URL);
    if (stored) {
      const value = (await stored.text()).trim();
      if (value) {
        authScope = value;
        return value;
      }
    }
  } catch {
    // Cache Storage may be unavailable in private modes; fall back to memory.
  }
  return authScope;
}

async function rememberScope(scope) {
  const raw = scope || "anon";
  authScope = raw === "anon" || raw.startsWith("user:") ? raw : `user:${raw}`;
  try {
    const cache = await caches.open(API_CACHE);
    await cache.put(SCOPE_META_URL, new Response(authScope));
  } catch {
    // Keep the in-memory scope even if persistence is unavailable.
  }
}

async function cacheApiResponse(response, requestUrl) {
  if (!response.ok || response.status !== 200) return;
  if (response.headers.has("set-cookie")) return;

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) return;

  const payload = await response.clone().json().catch(() => null);
  if (!payload || typeof payload !== "object") return;

  const path = new URL(requestUrl, self.location.origin).pathname;
  let scope = await getScope();

  // Never expose one account's identity or tasks to another account. Cached
  // session JSON is only useful when it is anonymous or explicitly scoped.
  if (path === "/api/auth/session" && payload.user && scope === "anon") {
    scope = payload.user.id ? `user:${payload.user.id}` : "anon";
  }
  if (path !== "/api/auth/session" && scope === "anon") return;

  const cache = await caches.open(API_CACHE);
  await cache.put(
    scopedCacheUrl(requestUrl, scope),
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
  );
}

async function networkFirstStatic(request, cacheKey) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(cacheKey, response.clone());
    return response;
  } catch {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
    return new Response("离线，且没有可用缓存。", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function networkFirstApi(request, requestUrl) {
  const path = new URL(requestUrl, self.location.origin).pathname;
  try {
    const response = await fetch(request);
    if (response.ok) await cacheApiResponse(response, requestUrl);
    return response;
  } catch {
    const cache = await caches.open(API_CACHE);
    const scope = await getScope();
    let cached = await cache.match(scopedCacheUrl(requestUrl, scope));
    if (!cached && path === "/api/auth/session") {
      cached = await cache.match(scopedCacheUrl(requestUrl, "anon"));
    }
    if (cached) return cached;
    return jsonResponse(503, {
      error: { code: "OFFLINE", message: "离线，且没有可用缓存。" },
    });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      await cacheShell();
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== API_CACHE)
          .map((key) => caches.delete(key)),
      );
      await clearApiCache();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const message = event.data || {};
  if (message.type === "tide.scope") {
    event.waitUntil(rememberScope(message.scope || "anon"));
  } else if (message.type === "tide.clearApi") {
    event.waitUntil(clearApiCache());
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstStatic(request, new URL("/", self.location.origin).toString()));
    return;
  }

  const path = url.pathname;
  if (SHELL_URLS.includes(path)) {
    event.respondWith(networkFirstStatic(request, new URL(path, self.location.origin).toString()));
    return;
  }

  if (CACHED_API_PATHS.includes(path)) {
    event.respondWith(networkFirstApi(request, url.pathname + url.search));
  }
});
