const CACHE_NAME = "its-mytabs-shell-v1";
const PRECACHE_URLS = [
    "/manifest.webmanifest",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon.svg",
];

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
            .then(() => self.skipWaiting()),
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((key) => key.startsWith("its-mytabs-shell-") && key !== CACHE_NAME)
                        .map((key) => caches.delete(key)),
                )
            )
            .then(() => self.clients.claim()),
    );
});

function isStaticAsset(pathname) {
    return (
        pathname.startsWith("/assets/") ||
        pathname.startsWith("/font/") ||
        pathname.startsWith("/soundfont/") ||
        pathname === "/manifest.webmanifest" ||
        pathname === "/apple-touch-icon.png" ||
        pathname === "/icon-192.png" ||
        pathname === "/icon-512.png" ||
        pathname === "/icon.png" ||
        pathname === "/icon.svg" ||
        pathname === "/favicon.ico"
    );
}

self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET" || req.headers.has("range")) {
        return;
    }

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) {
        return;
    }

    if (
        url.pathname === "/sw.js" ||
        url.pathname.startsWith("/api/") ||
        url.pathname === "/register" ||
        url.pathname.startsWith("/socket.io/") ||
        url.pathname.startsWith("/__")
    ) {
        return;
    }

    if (req.mode === "navigate") {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put("/", copy)).catch(() => {});
                    }
                    return res;
                })
                .catch(async () => {
                    const cached = await caches.match("/");
                    return cached || Response.error();
                }),
        );
        return;
    }

    if (isStaticAsset(url.pathname)) {
        event.respondWith(
            caches.match(req).then((cached) => {
                if (cached) {
                    return cached;
                }
                return fetch(req).then((res) => {
                    if (res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                    }
                    return res;
                });
            }),
        );
    }
});
