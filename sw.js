/* Grinta — service worker: app shell cache, live data always from network */
const CACHE = "alkora-v126";
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./grinta-logo.png", "./grinta-wordmark.png"];

self.addEventListener("install", e => {
  /* cache:"reload" عشان الشيل الجديد ما يتاخدش من كاش HTTP القديم
     (GitHub Pages بيخزن 10 دقايق) فيتخزن قديم جوه الكاش الجديد */
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Push (dormant until a push server + VAPID keys exist): shows goal alerts
   even when the app/site is closed. Payload: {title, body, url, tag} */
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  const title = d.title || "⚽ Grinta";
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    dir: "rtl",
    lang: "ar",
    tag: d.tag || "grinta-goal",
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: d.url || "./" }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || "./", self.location.href).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          if ("navigate" in c) c.navigate(target).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // APIs/news: network only
  const fresh = /feed-posts\.json$/.test(url.pathname);
  if (fresh) {
    // بيانات بتتحدث كل شوية: الشبكة الأول، والكاش بديل لو وقعت
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request, { ignoreSearch: true }))
    );
    return;
  }
  // هيكل التطبيق: يفتح لحظيًا من الكاش، ويتحدّث في الخلفية
  // (stale-while-revalidate) بدل تحميل الملف كله قبل كل فتح
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(cached => {
      /* no-cache: التحديث في الخلفية يجيب أحدث نسخة فعلًا مش نسخة
         كاش HTTP، فالفتح اللي بعده (أو الـreload التلقائي) يبقى جديد */
      const network = fetch(e.request, { cache: "no-cache" })
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
