import { encrypt } from "./ece.js";
import type { KeptSubscription, PushStore } from "./store.js";
import { vapidAuthorization, type VapidKey } from "./vapid.js";

/**
 * Notifications to the owner's browsers over the Web Push protocol (RFC
 * 8030), encrypted for each browser (RFC 8291) and signed with KOS's VAPID
 * key (RFC 8292): the dashboard installed on a phone's Home Screen hears of
 * an ask, a reminder or a failure with the app shut.
 *
 * What a message carries is a title, one short line and the dashboard route
 * it opens, plain text, scrubbed of every secret value: never arguments,
 * steps, page content or anything to fetch. The push service carries it
 * encrypted and cannot read it.
 */

/** A notification as KOS sends it. */
export interface PushNote {
  title: string;
  body: string;
  /** The dashboard route it opens, as a hash route: "/#/inbox/41". Anything else opens the dashboard. */
  url: string;
  /** One of a kind replaces the last on the phone, and one waiting at the push service. */
  tag?: string;
  /** An ask is high; news is normal. */
  urgency?: "high" | "normal";
  /** How long the push service keeps it for a browser that is offline, in seconds. */
  ttl?: number;
}

const TITLE_MAX = 60;
const BODY_MAX = 180;
const DAY_S = 24 * 60 * 60;
const SEND_TIMEOUT_MS = 10_000;

/** Characters a notification never shows: controls, and the marks that turn text around. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

/**
 * Text as a notification shows it: one plain line, the markup a chat
 * surface reads (bold, code, links, a Discord time or mention) taken out,
 * cut to `max`. The OS draws it as text, never markup; this keeps what it
 * shows readable and short.
 */
export function plainLine(text: string, max: number, timeZone?: string): string {
  const line = text
    .replace(/<t:(\d{1,12})(?::[tTdDfFR])?>/g, (_, s: string) => clock(Number(s) * 1000, timeZone))
    .replace(/<[@#][!&]?\d+>/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/```[a-z]*\n?|`|\*\*|__|~~|^#+\s|^>\s?/gim, "")
    .replace(UNSEEN, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

function clock(ms: number, timeZone?: string): string {
  try {
    return new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
  } catch {
    return new Date(ms).toISOString();
  }
}

/** A dashboard hash route, or the dashboard itself: a notification opens nothing else. */
export function safeRoute(url: string): string {
  return /^\/#\/[A-Za-z0-9/_%.:-]*$/.test(url) ? url : "/";
}

/** The message a browser is sent, cut and cleaned: what the service worker shows. */
export function payloadOf(note: PushNote, scrub: (text: string) => string = (t) => t, timeZone?: string): { title: string; body: string; url: string; tag?: string } {
  const tag = note.tag ? topicOf(note.tag) : undefined;
  return { title: plainLine(scrub(note.title), TITLE_MAX, timeZone) || "KOS", body: plainLine(scrub(note.body), BODY_MAX, timeZone), url: safeRoute(note.url), ...(tag ? { tag } : {}) };
}

/** A Topic header (RFC 8030 5.4): at most 32 characters of base64url's alphabet. */
const topicOf = (tag: string): string => tag.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32);

/** A VAPID contact as RFC 8292 takes one, or undefined: a mailto: or https: URL. */
export function vapidSubject(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v && /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(v) ? v : undefined;
}

export interface WebPushDeps {
  store: PushStore;
  /** KOS's VAPID key, loaded or made on first use. */
  key: () => VapidKey;
  scrub?: (text: string) => string;
  /**
   * The contact every push service is given (VAPID's `sub`): a mailto: or
   * https: URL. Unset, the dashboard's own address as the browser reached it,
   * which tells the push service the tailnet's name.
   */
  subject?: string;
  /** The owner's zone, for a time a message names. */
  timeZone?: () => string | undefined;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  now?: () => number;
}

/** What one send came to. */
export interface PushOutcome {
  sent: number;
  /** Browsers the push service no longer knows (404, 410): forgotten. */
  dropped: number;
  failed: number;
}

export class WebPush {
  private readonly fetch: typeof fetch;
  private readonly log: (line: string) => void;
  private vapid: VapidKey | undefined;

  constructor(private readonly deps: WebPushDeps) {
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.log = deps.log ?? ((line) => console.error(line));
  }

  /** The key a browser subscribes with. Made on first use. */
  publicKey(): string {
    return this.key().publicKey;
  }

  /** Whether any browser would hear a send. */
  get reaches(): boolean {
    return this.deps.store.all().length > 0;
  }

  /** One notification to every browser, or to the one named. A browser its service has forgotten is forgotten here too. */
  async send(note: PushNote, only?: string): Promise<PushOutcome> {
    const targets = this.deps.store.all().filter((s) => only === undefined || s.id === only);
    const outcome: PushOutcome = { sent: 0, dropped: 0, failed: 0 };
    if (!targets.length) return outcome;
    const body = Buffer.from(JSON.stringify(payloadOf(note, this.deps.scrub, this.deps.timeZone?.())));
    await Promise.all(
      targets.map(async (sub) => {
        const status = await this.post(sub, body, note).catch((err: unknown) => {
          this.log(`push: to ${sub.label} (${hostOf(sub)}) not sent: ${err instanceof Error ? err.message : String(err)}`);
          return 0;
        });
        if (status >= 200 && status < 300) {
          outcome.sent += 1;
          this.deps.store.sent(sub.id);
        } else if (status === 404 || status === 410) {
          outcome.dropped += 1;
          this.deps.store.remove({ id: sub.id });
          this.log(`push: ${sub.label} (${hostOf(sub)}) is no longer subscribed (${status}); forgotten`);
        } else {
          outcome.failed += 1;
          if (status) this.log(`push: to ${sub.label} (${hostOf(sub)}) refused: ${status}`);
        }
      }),
    );
    return outcome;
  }

  private key(): VapidKey {
    this.vapid ??= this.deps.key();
    return this.vapid;
  }

  private async post(sub: KeptSubscription, plaintext: Buffer, note: PushNote): Promise<number> {
    const body = encrypt(plaintext, { uaPublic: Buffer.from(sub.p256dh, "base64url"), authSecret: Buffer.from(sub.auth, "base64url") });
    // The contact is the dashboard's own address, as the browser reached it; Apple asks for one.
    const subject = this.deps.subject ?? (sub.origin.startsWith("https://") ? sub.origin : "mailto:kos@localhost");
    const res = await this.fetch(sub.endpoint, {
      method: "POST",
      headers: {
        authorization: vapidAuthorization(this.key(), sub.endpoint, subject, this.deps.now?.()),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(Math.max(0, Math.min(note.ttl ?? DAY_S, 28 * DAY_S))),
        urgency: note.urgency ?? "normal",
        ...(note.tag ? { topic: topicOf(note.tag) } : {}),
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    // The answer is the service's; nothing in it is read.
    await res.body?.cancel().catch(() => undefined);
    return res.status;
  }
}

/** A browser's push service for the log: never the endpoint, which is the key to its lock screen. */
const hostOf = (sub: KeptSubscription): string => new URL(sub.endpoint).hostname;
