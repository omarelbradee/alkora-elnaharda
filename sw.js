/* Grinta — service worker: app shell cache, live data always from network */
const CACHE = "alkora-v245";
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png"];
const VERSION = CACHE.replace("alkora-", "");
/* نخزن وقت تخزين الصفحة عشان ما نعيدش تنزيلها (حوالي 1MB مضغوطة)
   في الخلفية مع كل فتح وينافس جلب الماتشات على النت والمعالج:
   إعادة التحقق مرة كل ربع ساعة بس، والتحديثات بتوصل أصلًا عن
   طريق تحديث الـSW نفسه. */
async function putIndex(c, res) {
  const buf = await res.clone().arrayBuffer();
  const headers = new Headers(res.headers);
  headers.set("x-grinta-cached-at", String(Date.now()));
  const stamped = new Response(buf, { status: res.status, statusText: res.statusText, headers });
  await c.put("./index.html", stamped.clone());
  await c.put("./", stamped);
}

self.addEventListener("install", e => {
  /* النسخة الجديدة تفعّل فورًا: بنخزّن الصفحة نفسها الأول (بكسر كاش
     GitHub Pages اللي بيخزّن 10 دقايق عن طريق ?sw=) وبعدين skipWaiting
     على طول — الأيقونات best-effort ومش بتعطّل التفعيل ولا بتوقّعه
     لو واحدة فشلت (addAll القديمة كانت all-or-nothing). */
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    try {
      const res = await fetch("./index.html?sw=" + VERSION, { cache: "reload" });
      if (res && res.ok) {
        await putIndex(c, res);
      }
    } catch (_) { /* أوفلاين وقت التثبيت: الكاش القديم لسه موجود */ }
    self.skipWaiting();
    /* باقي الشيل في الخلفية، فشل أي ملف ما يوقّعش التثبيت */
    Promise.allSettled(SHELL.slice(2).map(u =>
      fetch(u + "?sw=" + VERSION, { cache: "reload" })
        .then(r => { if (r && r.ok) return c.put(u, r); })
    ));
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* الصفحة تقدر تطلب تفعيل النسخة المنتظرة فورًا */
self.addEventListener("message", e => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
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
  /* فتح الصفحة نفسها (navigation): الشبكة الأول بـno-cache عشان أحدث
     نسخة توصل من أول فتح على طول من غير ما تستنى دورة تحديث الـSW،
     ولو النت بطيء/واقع بنرجع للكاش بعد مهلة قصيرة فالفتح ما يعلّقش. */
  const isNav = e.request.mode === "navigate" ||
    url.pathname.endsWith("/") || /\/index\.html$/.test(url.pathname);
  if (isNav) {
    /* الفتح فوري من الكاش (كان بيستنى الشبكة لحد 3 ثواني حتى والكاش
       موجود فالبرنامج يبان بيحمّل)، والتحديث في الخلفية: النسخة
       الجديدة تتخزن وتظهر الفتح الجاي، ولو الـSW نفسه اتحدث الصفحة
       بتعمل reload مرة واحدة زي ما هي. */
    e.respondWith((async () => {
      const cached = await caches.match("./index.html", { ignoreSearch: true });
      const age = cached ? Date.now() - (+cached.headers.get("x-grinta-cached-at") || 0) : Infinity;
      if (cached && age < 15 * 60 * 1000) return cached; /* فتح فوري من غير أي تنزيل خلفي */
      const network = fetch(e.request, { cache: "no-cache" })
        .then(res => {
          if (res && res.ok) caches.open(CACHE).then(c => putIndex(c, res));
          return res;
        })
        .catch(() => null);
      if (cached) { e.waitUntil(network); return cached; }
      const res = await network;
      return res || cached;
    })());
    return;
  }
  // باقي هيكل التطبيق (أيقونات/مانيفست): كاش الأول ويتحدّث في الخلفية
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(cached => {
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
