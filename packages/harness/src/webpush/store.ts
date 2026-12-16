import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { readPrivate, writeAtomic } from "../secrets/vaultfs.js";

/**
 * The browsers the owner turned KOS's notifications on in: each one's push
 * endpoint and keys, the name it was given, and the dashboard's address as
 * it was reached there. In `~/.kos/webpush.json` (`webpush-<port>.json` on
 * another port, so a scratch host never pushes to the owner's phone), 0600,
 * written whole: outside the workspace and denied to every jailed program,
 * since an endpoint with its keys is what reaches the owner's lock screen.
 */

export interface PushSubscriptionKeys {
  endpoint: string;
  /** The browser's P-256 key, uncompressed, base64url. */
  p256dh: string;
  /** The browser's 16-byte auth secret, base64url. */
  auth: string;
}

/** One browser as Settings lists it: never its endpoint or keys. */
export interface PushBrowser {
  id: string;
  label: string;
  /** The push service that carries its messages (Apple's, Google's, Mozilla's, Microsoft's), by host. */
  service: string;
  /** The remembered browser it was turned on in, by its session id; it goes when that is revoked. */
  session?: string;
  createdAt: number;
  lastSentAt?: number;
}

export interface KeptSubscription extends PushSubscriptionKeys {
  id: string;
  label: string;
  /** The dashboard's origin as this browser reached it: its push's contact, and where a notification opens. */
  origin: string;
  session?: string;
  createdAt: number;
  lastSentAt?: number;
}

interface PushFile {
  v: 1;
  subscriptions: KeptSubscription[];
}

/** The most browsers kept; past it the owner revokes one first. */
export const SUBSCRIPTIONS_MAX = 20;

/**
 * The push services a browser may name. An endpoint is a URL KOS posts to,
 * so it is one of these over https and nothing else: never an address on
 * this machine or the owner's network.
 */
const SERVICES = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const SERVICE_SUFFIXES = [".push.apple.com", ".notify.windows.com"];

export function isPushService(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return SERVICES.includes(host) || SERVICE_SUFFIXES.some((s) => host.endsWith(s));
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Why a subscription the browser gave is refused, or undefined when it is one KOS can push to. */
export function subscriptionProblem(sub: Partial<PushSubscriptionKeys>): string | undefined {
  if (typeof sub.endpoint !== "string" || sub.endpoint.length > 2048 || !isPushService(sub.endpoint)) return "that is not a push service KOS sends to";
  if (typeof sub.p256dh !== "string" || !B64URL.test(sub.p256dh) || Buffer.from(sub.p256dh, "base64url").length !== 65) return "the subscription's p256dh key is not a P-256 key";
  if (typeof sub.auth !== "string" || !B64URL.test(sub.auth) || Buffer.from(sub.auth, "base64url").length !== 16) return "the subscription's auth secret is not 16 bytes";
  return undefined;
}

/** Where a host on this port keeps its browsers' subscriptions. */
export function pushStorePath(port: number): string {
  return join(homedir(), ".kos", port === 4317 ? "webpush.json" : `webpush-${port}.json`);
}

const shown = (s: KeptSubscription): PushBrowser => ({ id: s.id, label: s.label, service: new URL(s.endpoint).hostname, ...(s.session ? { session: s.session } : {}), createdAt: s.createdAt, ...(s.lastSentAt ? { lastSentAt: s.lastSentAt } : {}) });

export class PushStore {
  private subs: KeptSubscription[];

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.subs = this.read();
  }

  list(): PushBrowser[] {
    return this.subs.map(shown);
  }

  all(): readonly KeptSubscription[] {
    return this.subs;
  }

  /** The browser holding this endpoint, when it is kept. */
  byEndpoint(endpoint: string): PushBrowser | undefined {
    const kept = this.subs.find((s) => s.endpoint === endpoint);
    return kept ? shown(kept) : undefined;
  }

  /** Keep a browser's subscription; the same endpoint again is the same browser, its keys and name renewed. */
  add(sub: PushSubscriptionKeys, label: string, origin: string, session?: string): PushBrowser {
    const problem = subscriptionProblem(sub);
    if (problem) throw new Error(problem);
    const fields = { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, label: label.slice(0, 80), origin };
    const same = this.subs.find((s) => s.endpoint === sub.endpoint);
    if (same) {
      Object.assign(same, fields);
      if (session) same.session = session;
      else delete same.session;
    }
    else {
      if (this.subs.length >= SUBSCRIPTIONS_MAX) throw new Error(`KOS keeps at most ${SUBSCRIPTIONS_MAX} browsers' notifications; revoke one in Settings, Devices first`);
      this.subs.push({ id: randomBytes(6).toString("hex"), ...fields, ...(session ? { session } : {}), createdAt: this.now() });
    }
    this.write();
    return shown(same ?? this.subs[this.subs.length - 1]!);
  }

  /** Forget a browser, by id or by its endpoint; whether one was kept. */
  remove(by: { id?: string; endpoint?: string }): boolean {
    const before = this.subs.length;
    this.subs = this.subs.filter((s) => !((by.id && s.id === by.id) || (by.endpoint && s.endpoint === by.endpoint)));
    if (this.subs.length === before) return false;
    this.write();
    return true;
  }

  /** Remembered browsers revoked: what was turned on in them goes too. How many went. */
  removeSessions(ids: readonly string[]): number {
    const before = this.subs.length;
    this.subs = this.subs.filter((s) => !s.session || !ids.includes(s.session));
    if (this.subs.length !== before) this.write();
    return before - this.subs.length;
  }

  /** A push reached it. Written at most once a minute per browser. */
  sent(id: string): void {
    const kept = this.subs.find((s) => s.id === id);
    if (!kept) return;
    const at = this.now();
    if (kept.lastSentAt && at - kept.lastSentAt < 60_000) return;
    kept.lastSentAt = at;
    this.write();
  }

  private read(): KeptSubscription[] {
    if (!existsSync(this.file)) return [];
    const parsed = JSON.parse(readPrivate(this.file)) as Partial<PushFile>;
    return Array.isArray(parsed.subscriptions) ? parsed.subscriptions.filter((s) => !subscriptionProblem(s)) : [];
  }

  private write(): void {
    const dir = dirname(this.file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const body: PushFile = { v: 1, subscriptions: this.subs };
    writeAtomic(this.file, `${JSON.stringify(body, null, 2)}\n`, dir);
  }
}
