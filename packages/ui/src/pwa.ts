import { toast } from "@kos/kit";
import { useSyncExternalStore } from "react";

import { kosFetch } from "./api.js";
import { goTo } from "./navhistory.js";

/**
 * The dashboard as an app on a phone's Home Screen (docs/pwa.md): its
 * service worker, the prompt to reload into a new version, the install
 * prompt Chrome offers, and this browser's notifications from KOS.
 */

/** Whether the dashboard runs as an installed app, not in a browser's tab. */
export function isStandalone(win: Window = window): boolean {
  return win.matchMedia?.("(display-mode: standalone)").matches === true || (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Whether the dashboard is an app opened from an iPhone's or iPad's Home Screen: only iOS says so this way. */
export function isIosApp(win: Window = window): boolean {
  return (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export type Platform = "ios" | "android" | "other";

/** The phone, by its user agent; an iPad says it is a Mac, and touch gives it away. */
export function platformOf(userAgent: string, touchPoints = 0): Platform {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "other";
}

export const platform = (): Platform => platformOf(navigator.userAgent, navigator.maxTouchPoints);

/**
 * Register the service worker, once the page has loaded. Only from the
 * built dashboard over a secure origin (https, or this machine), never in
 * a frame. A new build's worker takes over at once (it serves only files
 * named by their content); the page says so and reloads on Reload.
 */
export function startServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !window.isSecureContext || window.top !== window.self) return;
  const sw = navigator.serviceWorker;
  // A notification pressed while the dashboard is open: go to what it is about.
  sw.addEventListener("message", (event: MessageEvent<{ type?: unknown; url?: unknown }>) => {
    if (event.data?.type === "open" && typeof event.data.url === "string" && event.data.url.startsWith("/#/")) goTo(event.data.url.slice(1));
  });
  // A worker replacing the one this page started under is a new build of KOS; the first worker is not news.
  const replacing = Boolean(sw.controller);
  sw.addEventListener("controllerchange", () => replacing && offerReload());
  window.addEventListener("load", () => {
    void sw.register("/sw.js", { scope: "/" }).then((reg) => {
      // An app left open for days still hears of a new KOS when it comes back to the front.
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reg.update().catch(() => undefined));
    }, () => undefined);
  });
}

let offered = false;

/** A new build is in charge: say so, and reload into it on Reload. */
function offerReload(): void {
  if (offered) return;
  offered = true;
  toast.info("KOS was updated.", {
    description: "Reload to use the new version.",
    duration: null,
    action: { label: "Reload", run: () => window.location.reload() },
  });
}

// —— installing ——

/** Chrome's install prompt, held from the moment it is offered until it is used. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let held: InstallPrompt | null = null;
const installListeners = new Set<() => void>();
const changed = (): void => installListeners.forEach((l) => l());

/** Hold Chrome's install prompt rather than let it show itself; Settings offers it. */
export function watchInstallPrompt(win: Window = window): void {
  win.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    held = e as InstallPrompt;
    changed();
  });
  win.addEventListener("appinstalled", () => {
    held = null;
    changed();
  });
}

/** Whether Chrome offers to install the dashboard here, and a way to ask. */
export function useInstallPrompt(): (() => Promise<void>) | null {
  const prompt = useSyncExternalStore(
    (l) => {
      installListeners.add(l);
      return () => installListeners.delete(l);
    },
    () => held,
  );
  return prompt
    ? async () => {
        await prompt.prompt();
        await prompt.userChoice;
        held = null;
        changed();
      }
    : null;
}

// —— notifications ——

/**
 * Whether this browser can take KOS's notifications: an iPhone only from
 * the Home Screen app (iOS 16.4 and later), any browser only over https.
 */
export type PushSupport = "ok" | "install-first" | "insecure" | "unsupported";

export function pushSupport(win: Window = window): PushSupport {
  const nav = win.navigator;
  const capable = "serviceWorker" in nav && "PushManager" in win && "Notification" in win;
  if (platformOf(nav.userAgent, nav.maxTouchPoints) === "ios" && !isStandalone(win)) return "install-first";
  if (!win.isSecureContext) return "insecure";
  return capable ? "ok" : "unsupported";
}

/** This browser's subscription, when it has one; never asks. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

const asJson = async <T>(res: Response): Promise<T> => {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `KOS answered ${res.status}`);
  return body;
};
const post = (path: string, body: unknown): Promise<Response> => kosFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A browser that has KOS's notifications on, as Settings lists it. */
export interface PushBrowser {
  id: string;
  label: string;
  service: string;
  /** The remembered browser it was turned on in. */
  session?: string;
  createdAt: number;
  lastSentAt?: number;
}

export const pushApi = {
  list: async (): Promise<{ publicKey: string; browsers: PushBrowser[]; remembers: boolean }> => asJson(await kosFetch("/api/push")),
  /** Which kept browser this endpoint is, if any. */
  lookup: async (endpoint: string): Promise<PushBrowser | null> => (await asJson<{ browser: PushBrowser | null }>(await post("/api/push/lookup", { endpoint }))).browser,
  revoke: async (id: string): Promise<void> => void (await asJson(await post("/api/push/unsubscribe", { id }))),
  test: async (id: string): Promise<{ sent: number }> => asJson(await post("/api/push/test", { id })),
};

/**
 * Turn this browser's notifications on: ask leave (from a press, as iOS
 * requires), subscribe with KOS's key, and give KOS the subscription.
 */
export async function subscribeHere(): Promise<PushBrowser> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked for KOS. Allow them in this phone's Settings, then try again." : "KOS was not given leave to notify you.");
  const { publicKey } = await pushApi.list();
  const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription();
  // A subscription under another key (KOS's was made anew) cannot be pushed to: made again.
  if (old && old.options.applicationServerKey && !sameKey(old.options.applicationServerKey, publicKey)) await old.unsubscribe();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(publicKey) }));
  return (await asJson<{ browser: PushBrowser }>(await post("/api/push/subscribe", { subscription: sub.toJSON(), standalone: isStandalone() }))).browser;
}

/** Turn this browser's notifications off, here and on KOS. */
export async function unsubscribeHere(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await asJson(await post("/api/push/unsubscribe", { endpoint: sub.endpoint }));
  await sub.unsubscribe();
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameKey(key: ArrayBuffer, publicKey: string): boolean {
  const want = fromBase64Url(publicKey);
  const have = new Uint8Array(key);
  return have.length === want.length && have.every((b, i) => b === want[i]);
}
