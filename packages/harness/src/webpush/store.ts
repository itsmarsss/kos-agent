import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync } from "node:fs";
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
  /** Which dashboard token it was made under (an HMAC of it, `tokenTag`): a new token drops it. Empty with no token. */
  token: string;
  createdAt: number;
  lastSentAt?: number;
}

/** What a subscription must still answer to: the remembered browsers alive now, and the token's tag. */
export interface PushLive {
  sessions: ReadonlySet<string>;
  token: string;
}

/** The tag a subscription is stamped with for this token: an HMAC, so the file never holds the token. Empty with none. */
export function tokenTag(token: string | undefined): string {
  return token ? createHmac("sha256", token).update("kos-webpush/token", "utf8").digest("hex") : "";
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
const SERVICE_SUFFIXES = [".notify.windows.com"];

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

export interface PushStoreOptions {
  now?: () => number;
  /**
   * What is alive now: read before every look, so a subscription whose
   * remembered browser lapsed, was revoked or went with a rotated token,
   * or that was made under another token, is dropped before it is listed
   * or pushed to. None keeps every subscription (no token, no sessions).
   */
  live?: () => PushLive;
  log?: (line: string) => void;
}

export class PushStore {
  private subs: KeptSubscription[];
  private readonly now: () => number;

  constructor(
    private readonly file: string,
    private readonly options: PushStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.subs = this.read();
    this.prune();
  }

  list(): PushBrowser[] {
    return this.prune().map(shown);
  }

  all(): readonly KeptSubscription[] {
    return this.prune();
  }

  /** The browser holding this endpoint, when it is kept. */
  byEndpoint(endpoint: string): PushBrowser | undefined {
    const kept = this.prune().find((s) => s.endpoint === endpoint);
    return kept ? shown(kept) : undefined;
  }

  /** Keep a browser's subscription; the same endpoint again is the same browser, its keys and name renewed. */
  add(sub: PushSubscriptionKeys, label: string, origin: string, session?: string): PushBrowser {
    const problem = subscriptionProblem(sub);
    if (problem) throw new Error(problem);
    const fields = { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, label: label.slice(0, 80), origin, token: this.options.live?.().token ?? "" };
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

  /** The subscriptions that still answer to a live session and the current token; the rest dropped and written away. */
  private prune(): KeptSubscription[] {
    const live = this.options.live?.();
    if (!live) return this.subs;
    const kept = this.subs.filter((s) => s.token === live.token && (!s.session || live.sessions.has(s.session)));
    if (kept.length !== this.subs.length) {
      this.options.log?.(`push: ${this.subs.length - kept.length} browser${this.subs.length - kept.length === 1 ? "" : "s"} whose sign-in lapsed or changed no longer notified`);
      this.subs = kept;
      this.write();
    }
    return this.subs;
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

  /** The file's subscriptions; one KOS cannot read is set aside, never a reason not to start. */
  private read(): KeptSubscription[] {
    if (!existsSync(this.file)) return [];
    try {
      const parsed = JSON.parse(readPrivate(this.file)) as Partial<PushFile>;
      if (!Array.isArray(parsed.subscriptions)) throw new Error("no subscriptions list");
      return parsed.subscriptions.filter((s) => !subscriptionProblem(s)).map((s) => ({ ...s, token: typeof s.token === "string" ? s.token : "" }));
    } catch (err) {
      const aside = `${this.file}.bad-${this.now()}`;
      try {
        renameSync(this.file, aside);
      } catch {
        // Left where it is; written over at the next change.
      }
      this.options.log?.(`push: ${this.file} could not be read (${err instanceof Error ? err.message : String(err)}); set aside as ${aside}, no browser is notified until turned on again`);
      return [];
    }
  }

  private write(): void {
    const dir = dirname(this.file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const body: PushFile = { v: 1, subscriptions: this.subs };
    writeAtomic(this.file, `${JSON.stringify(body, null, 2)}\n`, dir);
  }
}
