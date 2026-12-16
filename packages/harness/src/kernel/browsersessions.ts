import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { readPrivate, writeAtomic } from "../secrets/vaultfs.js";

/**
 * Remembered browsers: a browser the owner signed in with the dashboard
 * token, kept signed in by a cookie so a new tab does not ask again.
 *
 * The cookie holds a random secret of its own, never the token. KOS keeps
 * only an HMAC of that secret keyed by the current token, with when it was
 * made, last used and lapses, and the browser's name, in
 * `~/.kos/browser-sessions.json` (`browser-sessions-<port>.json` on another
 * port): outside the workspace, denied to every
 * jailed program. A copy of the file opens nothing, and rows written into
 * it by someone without the token match no cookie. A new token matches none
 * of the old rows, and they are dropped when KOS starts with it.
 */

export interface BrowserSession {
  id: string;
  /** The browser it was made in, as its user agent names it ("Chrome on macOS"). */
  label: string;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
}

interface Kept extends BrowserSession {
  hash: string;
  /** When the browser was last sent the cookie, so its lifetime slides with the session's. */
  cookieAt: number;
}

interface SessionFile {
  v: 1;
  /** Which token the rows were made under. */
  token: string;
  sessions: Kept[];
}

/** Where a host on this port keeps its remembered browsers, beside its write key. */
export function browserSessionsPath(port: number): string {
  return join(homedir(), ".kos", port === 4317 ? "browser-sessions.json" : `browser-sessions-${port}.json`);
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a remembered browser lasts unused; each use moves it on. */
export const SESSION_TTL_MS = 90 * DAY_MS;
/** Uses closer together than this are not written down: a page makes many requests a second. */
const TOUCH_MS = 60 * 1000;
/** How often the browser is sent the cookie again, with its lifetime moved on. */
const RENEW_MS = DAY_MS;

/** The cookie's name over https: __Host- makes the browser hold it to this host, Secure and Path=/. */
export const SECURE_COOKIE = "__Host-kos-session";
/** Its name over plain http, where __Host- is refused. */
export const PLAIN_COOKIE = "kos-session";

export class BrowserSessions {
  private readonly dir: string;
  private readonly tag: string;
  private sessions: Kept[];
  private readonly revokedListeners = new Set<(ids: readonly string[]) => void>();

  constructor(
    private readonly token: string,
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.dir = dirname(file);
    this.tag = this.mac("kos-browser-sessions/token");
    const kept = this.read();
    const live = kept && kept.token === this.tag ? kept.sessions.filter((s) => s.expiresAt > this.now()) : [];
    this.sessions = live;
    // A rotated token, or lapsed rows: the file is written without them.
    if (kept && (kept.token !== this.tag || live.length !== kept.sessions.length)) this.write();
  }

  /** A new remembered browser; the cookie's value comes back once and only its HMAC is kept. */
  create(label: string): { session: BrowserSession; cookie: string } {
    const id = randomBytes(6).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const at = this.now();
    const kept: Kept = { id, label: label.slice(0, 80), createdAt: at, lastUsedAt: at, expiresAt: at + SESSION_TTL_MS, hash: this.hashOf(id, secret), cookieAt: at };
    this.sessions.push(kept);
    this.write();
    return { session: shown(kept), cookie: `${id}.${secret}` };
  }

  /** The session a cookie's value opens, noting the use; undefined for one lapsed, revoked, made under another token or never made. */
  verify(cookie: string | undefined): BrowserSession | undefined {
    const kept = this.match(cookie);
    if (!kept) return undefined;
    const at = this.now();
    if (at - kept.lastUsedAt >= TOUCH_MS) {
      kept.lastUsedAt = at;
      kept.expiresAt = at + SESSION_TTL_MS;
      this.write();
    }
    return shown(kept);
  }

  /** Whether the browser holding this cookie is due to be sent it again, its lifetime moved on; true marks it sent. */
  renew(cookie: string | undefined): boolean {
    const kept = this.match(cookie);
    if (!kept || this.now() - kept.cookieAt < RENEW_MS) return false;
    kept.cookieAt = this.now();
    this.write();
    return true;
  }

  list(): BrowserSession[] {
    const at = this.now();
    return this.sessions.filter((s) => s.expiresAt > at).sort((a, b) => b.lastUsedAt - a.lastUsedAt).map(shown);
  }

  revoke(id: string): boolean {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.sessions.length === before) return false;
    this.write();
    this.revoked([id]);
    return true;
  }

  /** Told the ids of sessions as they are revoked, so what each opened (a socket) closes with it. Returns what stops telling. */
  onRevoked(listener: (ids: readonly string[]) => void): () => void {
    this.revokedListeners.add(listener);
    return () => this.revokedListeners.delete(listener);
  }

  private revoked(ids: readonly string[]): void {
    for (const listener of this.revokedListeners) listener(ids);
  }

  /** Give a remembered browser a name of the owner's; undefined when there is none by that id. */
  rename(id: string, label: string): BrowserSession | undefined {
    const kept = this.sessions.find((s) => s.id === id);
    const named = label.trim().slice(0, 80);
    if (!kept || !named) return undefined;
    kept.label = named;
    this.write();
    return shown(kept);
  }

  revokeAll(): number {
    const ids = this.sessions.map((s) => s.id);
    this.sessions = [];
    this.write();
    this.revoked(ids);
    return ids.length;
  }

  private match(cookie: string | undefined): Kept | undefined {
    const dot = cookie?.indexOf(".") ?? -1;
    if (!cookie || dot < 1) return undefined;
    const id = cookie.slice(0, dot);
    const kept = this.sessions.find((s) => s.id === id);
    if (!kept || kept.expiresAt <= this.now()) return undefined;
    const want = Buffer.from(kept.hash, "hex");
    const got = Buffer.from(this.hashOf(id, cookie.slice(dot + 1)), "hex");
    return want.length === got.length && timingSafeEqual(want, got) ? kept : undefined;
  }

  private hashOf(id: string, secret: string): string {
    return this.mac(`kos-browser-session/1|${id}|${secret}`);
  }

  private mac(text: string): string {
    return createHmac("sha256", this.token).update(text, "utf8").digest("hex");
  }

  private read(): SessionFile | undefined {
    if (!existsSync(this.file)) return undefined;
    try {
      const parsed = JSON.parse(readPrivate(this.file)) as Partial<SessionFile>;
      return typeof parsed.token === "string" && Array.isArray(parsed.sessions) ? { v: 1, token: parsed.token, sessions: parsed.sessions } : undefined;
    } catch {
      return undefined;
    }
  }

  private write(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file: SessionFile = { v: 1, token: this.tag, sessions: this.sessions };
    writeAtomic(this.file, `${JSON.stringify(file, null, 2)}\n`, this.dir);
  }
}

function shown(kept: Kept): BrowserSession {
  return { id: kept.id, label: kept.label, createdAt: kept.createdAt, lastUsedAt: kept.lastUsedAt, expiresAt: kept.expiresAt };
}

/** A session cookie a request carries, and whether it came under the __Host- name. */
export interface HeldCookie {
  value: string;
  secure: boolean;
}

/**
 * Every remembered browser's cookie a request carries, the __Host- ones
 * first. Each is tried: a page on another port of the same host (the sites)
 * can set a cookie of the same name, and the browser may send it first, so
 * taking only the first would let it hide the owner's.
 */
export function sessionCookiesOf(cookieHeader: string | undefined): HeldCookie[] {
  if (!cookieHeader) return [];
  const pairs = cookieHeader.split(";").map((p) => p.trim().split("="));
  const named = (name: string, secure: boolean): HeldCookie[] => pairs.filter(([k]) => k === name).map((p) => ({ value: p.slice(1).join("="), secure })).filter((c) => c.value !== "");
  return [...named(SECURE_COOKIE, true), ...named(PLAIN_COOKIE, false)];
}

/**
 * The Set-Cookie that hands a browser its session, or with no value takes it
 * back: HttpOnly so no script reads it, SameSite=Strict so no other site's
 * page sends it, and over https Secure under the __Host- name.
 */
export function sessionCookie(value: string | null, secure: boolean): string {
  const name = secure ? SECURE_COOKIE : PLAIN_COOKIE;
  const age = value === null ? 0 : Math.floor(SESSION_TTL_MS / 1000);
  return [`${name}=${value ?? ""}`, "Path=/", `Max-Age=${age}`, "HttpOnly", "SameSite=Strict", ...(secure ? ["Secure"] : [])].join("; ");
}

/**
 * Whether the browser reached KOS over https: a proxy in front (tailscale
 * serve) says so in X-Forwarded-Proto, and the page's own Origin says so
 * too. Either is enough. A caller lying about it only makes the cookie
 * stricter: a browser on plain http would not keep a Secure one.
 */
export function overHttps(proto: string | undefined, origin: string | undefined): boolean {
  return proto?.split(",")[0]?.trim().toLowerCase() === "https" || (origin?.toLowerCase().startsWith("https://") ?? false);
}

/** The browsers a user agent may name, most specific first, each with where its version is. */
const BROWSERS: Array<[name: string, version: RegExp]> = [
  ["Edge", /Edg\/(\d+)/],
  ["Opera", /OPR\/(\d+)/],
  ["Firefox", /Firefox\/(\d+)/],
  ["Chrome", /Chrome\/(\d+)/],
  ["Safari", /Version\/(\d+)[^]*Safari\//],
];

/** A browser's name from its user agent, in a few words: "Chrome 131 on macOS". */
export function browserLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const known = BROWSERS.map(([name, version]) => [name, version.exec(ua)?.[1]] as const).find(([, version]) => version !== undefined);
  const browser = known ? `${known[0]} ${known[1]}` : "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : undefined;
  return os ? `${browser} on ${os}` : browser;
}
