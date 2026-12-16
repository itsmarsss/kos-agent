/**
 * The dashboard's service worker (docs/pwa.md), built to dist/sw.js by
 * scripts/pwa.mjs with this build's shell list. It keeps the built files of
 * one version, so the installed app opens at once; shows the offline page
 * when KOS can't be reached; and shows KOS's notifications and opens what
 * they are about. Nothing of KOS's data is ever kept (swroute.ts).
 */
import { dashboardRoute, OFFLINE_PAGE, swRoute } from "../src/swroute.js";

declare const self: ServiceWorkerGlobalScope;
/** Filled in at build: a hash of the build, and the files the page needs to start. */
declare const __KOS_SHELL__: { version: string; precache: string[] };

const PREFIX = "kos-shell-";
const CACHE = `${PREFIX}${__KOS_SHELL__.version}`;

self.addEventListener("install", (event) => {
  // A new version waits for the page's Reload (pwa.ts); the first one has nothing to wait for.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(__KOS_SHELL__.precache)));
});

self.addEventListener("activate", (event) => {
  // The last version's files go with it.
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if ((event.data as { type?: unknown } | null)?.type === "skip-waiting") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const route = swRoute(event.request, self.location.origin);
  if (route === "pass") return;
  if (route === "navigate") {
    event.respondWith(fetch(event.request).catch(async () => (await caches.match(OFFLINE_PAGE)) ?? Response.error()));
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(event.request);
      if (kept) return kept;
      const res = await fetch(event.request);
      if (res.ok && res.type === "basic") await cache.put(event.request, res.clone());
      return res;
    }),
  );
});

interface Note {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  tag?: unknown;
}

self.addEventListener("push", (event) => {
  let note: Note = {};
  try {
    note = (event.data?.json() ?? {}) as Note;
  } catch {
    // A message KOS did not write is shown as KOS's plain word, never as it came.
  }
  const title = typeof note.title === "string" && note.title ? note.title : "KOS";
  const options: NotificationOptions = {
    body: typeof note.body === "string" ? note.body : "",
    icon: "/icons/icon-192.png",
    data: { url: dashboardRoute(note.url) },
    ...(typeof note.tag === "string" && note.tag ? { tag: note.tag } : {}),
  };
  // Every push shows a notification: Safari takes the subscription back from a worker that shows none.
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = dashboardRoute((event.notification.data as { url?: unknown } | null)?.url);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        // The open dashboard goes to the route itself (pwa.ts), without a reload.
        open.postMessage({ type: "open", url });
        await open.focus();
        return;
      }
      await self.clients.openWindow(url);
    }),
  );
});
