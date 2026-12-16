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
  // Takes over at once: it serves only files whose names are their content,
  // so an open page loses nothing, and a fixed worker is not left waiting.
  // The page still offers Reload to load the new build (pwa.ts).
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(__KOS_SHELL__.precache)).then(() => self.skipWaiting()));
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
      if (keepable(res)) await cache.put(event.request, res.clone());
      return res;
    }),
  );
});

/** A built file as KOS answers one: this origin's, whole, never a page and never one KOS said not to keep. */
function keepable(res: Response): boolean {
  const type = res.headers.get("content-type") ?? "";
  return res.ok && res.type === "basic" && !type.startsWith("text/html") && !/no-store/i.test(res.headers.get("cache-control") ?? "");
}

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
      // The dashboard's own window, never a frame inside a page.
      const open = windows.find((w) => w.frameType === "top-level" && new URL(w.url).origin === self.location.origin);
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
