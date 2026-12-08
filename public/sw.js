// 部署時以提交編號區分版本，整組外殼下載成功才啟用。
const BUILD = "__BUILD__";
const CACHE = `tabi-shell-${BUILD}`;
const SHELL = [
  "/",
  "/styles.css",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-180.png",
  "/src/app.js",
  "/src/talk.js",
  "/src/stream.js",
  "/src/image.js",
  "/src/zh.js",
  "/vendor/opencc/core.js",
  "/vendor/opencc/dict/STCharacters.js",
  "/vendor/opencc/dict/TWPhrases.js",
  "/vendor/opencc/dict/TWVariantsPhrases.js",
  "/vendor/opencc/dict/TWVariants.js",
];

const cacheable = (response) => response.ok && response.type === "basic" && !response.redirected;
const offline = () => new Response("離線中，且尚未快取這個頁面。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const responses = await Promise.all(SHELL.map((url) => fetch(url, { cache: "no-store" })));
      // 有任何一個檔案沒抓到（例如登入過期被轉址）就放棄這次安裝，沿用舊版，下次再試。
      if (!responses.every(cacheable)) throw new Error("shell incomplete");
      await Promise.all(SHELL.map((url, i) => cache.put(url, responses[i])));
      await self.skipWaiting();
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("tabi-shell-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  // Access 重新登入必須取得網路回應，讓瀏覽器處理登入轉址。
  if (url.pathname === "/" && url.searchParams.has("relogin")) {
    event.respondWith(fetch(request, { cache: "no-store", redirect: "manual" }));
    return;
  }
  if (request.mode === "navigate") {
    // 只接管首頁；Access 登入回呼（/cdn-cgi/…）等其他頁面交給瀏覽器直接走網路。
    if (url.pathname !== "/") return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match("/");
        if (cached) return cached;
        try {
          return await fetch(request, { cache: "no-store", redirect: "manual" });
        } catch {
          return offline();
        }
      })(),
    );
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      try {
        return await fetch(request, { cache: "no-cache" });
      } catch {
        return offline();
      }
    }),
  );
});
