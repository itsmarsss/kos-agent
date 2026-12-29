/**
 * The owner's settings for this Chrome, kept in this Chrome.
 *
 * The same choices KOS for Mac offers on a Mac, where a browser has them:
 * the longest session, how long the ask waits, the idle limit, what of the
 * owner's hand pauses KOS, how its cursor moves, whether it connects when
 * Chrome opens, sounds, the time left on the icon, whether KOS's full bar shows on a page, whether Chrome's speech
 * recognition may hear the owner, the sites KOS never sees, per KOS whether it asks
 * first, and the theme. Nothing KOS sends reaches them; only the
 * extension's own pages change them, and what is stored is read through
 * here, so a bad value is the default rather than a surprise.
 *
 * What is stored is only what the owner chose: a setting never chosen is
 * absent and follows the default, so a changed default reaches exactly the
 * owners who never chose.
 */

import { readDashboardTheme, type ThemeMode } from "@kos/shared/design";

/** What of the owner's own hand on a KOS tab pauses KOS, as on the Mac: clicks and keys (the default), a real move of the pointer too, or any move and a scroll. */
export type Takeover = "anyInput" | "realMove" | "clicksAndKeys";

export const TAKEOVERS: readonly Takeover[] = ["anyInput", "realMove", "clicksAndKeys"];

/** How far the owner's pointer goes in one movement, in CSS px, before it is them taking over, as the Mac's `Takeover.travel`; none, and moving it never is. */
export const travelOf = (t: Takeover): number | undefined => ({ anyInput: 6, realMove: 40, clicksAndKeys: undefined })[t];

/** How KOS's cursor goes to a point: at a pace the owner can follow, or quickly (the default). */
export type Pace = "shown" | "quick";

/** How the extension's pages and the bar on a page are drawn: as the dashboard is (the default), or this Chrome's own choice. */
export type ThemeChoice = "dashboard" | ThemeMode;

export const THEME_CHOICES: readonly ThemeChoice[] = ["dashboard", "light", "dark", "system"];

/** Where the worker keeps the dashboard theme of the KOS the toolbar speaks of, in chrome.storage.local, for the pages to follow. */
export const SENT_THEME_KEY = "dashboardTheme";

/**
 * The mode a choice draws, given what KOS last sent. The dashboard's is the
 * palette it is drawn in when KOS has heard one, so "system" there is the
 * dashboard's browser's, not this one's; else its mode, and the system's
 * before anything has been sent.
 */
export function themeOf(choice: ThemeChoice, sent: unknown): ThemeMode {
  if (choice !== "dashboard") return choice;
  const theme = readDashboardTheme(sent);
  return theme?.drawn ?? theme?.mode ?? "system";
}

export interface ExtensionSettings {
  /** The longest a session may run, whatever KOS asks for. */
  longestMinutes: number;
  /** How long the ask waits for an answer before it is a no. */
  promptWaitSeconds: number;
  /** How long a session may sit with nothing asked of it before it ends. */
  idleMinutes: number;
  takeover: Takeover;
  pace: Pace;
  /** Each KOS dials when Chrome opens; off, it waits for Connect. */
  connectOnStart: boolean;
  /** A chime when KOS asks, when a session starts without asking, and when one ends: off unless the owner turns it on. */
  sounds: boolean;
  /** The time a session has left, on the KOS icon. */
  timeOnIcon: boolean;
  /** KOS's full bar on a page it works in; off, a small Stop with KOS's face takes its place, beside the glowing border. */
  fullBar: boolean;
  /** Talking to KOS in the side panel through Chrome's own speech recognition, which sends the audio to Google: off unless the owner turns it on. */
  chromeSpeech: boolean;
  /** While KOS works this Chrome, hands-free takes Stop and nothing else. Off, what the owner says steers the work. */
  onlyStopInSession: boolean;
  /** Sites KOS never opens, never acts on and never sees: hosts, each with its subdomains. */
  hiddenSites: string[];
  /**
   * The owner's standing grants, per KOS by this Chrome's device id there:
   * sites, each one origin, where that KOS's session starts without the ask
   * and its ordinary steps are not asked one by one. A grant belongs to the
   * KOS it was given to and goes when that KOS is unpaired. Made only by
   * the owner's own Always allow on this Chrome's ask, removed in its
   * popup; nothing KOS sends reaches it.
   */
  grantedSites: Record<string, string[]>;
  /** Per KOS, by this Chrome's device id there: false lets that KOS's approval queue decide. */
  askFirst: Record<string, boolean>;
  theme: ThemeChoice;
}

export const CHOICES = {
  longestMinutes: [15, 30, 60, 120, 240, 480],
  promptWaitSeconds: [30, 60, 120, 300],
  idleMinutes: [1, 3, 5, 10, 15],
} as const;

/** Password managers' web vaults, hidden from the start, as KOS for Mac hides the apps. */
export const DEFAULT_HIDDEN = ["1password.com", "bitwarden.com", "lastpass.com", "dashlane.com", "keepersecurity.com"];

export const DEFAULTS: ExtensionSettings = {
  longestMinutes: 60,
  promptWaitSeconds: 60,
  idleMinutes: 3,
  takeover: "clicksAndKeys",
  pace: "quick",
  connectOnStart: true,
  sounds: false,
  timeOnIcon: true,
  fullBar: true,
  chromeSpeech: false,
  onlyStopInSession: false,
  hiddenSites: DEFAULT_HIDDEN,
  grantedSites: {},
  askFirst: {},
  theme: "dashboard",
};

/** Where the owner's pause of KOS in this Chrome is kept: apart from the settings, so no change to those is a way round it. */
export const PAUSED_KEY = "pausedHere";

/** Whether KOS is paused in this Chrome, from what was stored: never kept (a fresh install, or one from before the pause) or turned off is not; anything that cannot be read as off is. */
export const readPaused = (stored: unknown): boolean => stored !== undefined && stored !== false;

/** What the side panel says when words heard while paused did not go. */
export const PAUSED_NOT_SENT = "KOS is paused in this Chrome, so that was not sent.";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = (choices: readonly number[], v: unknown, fallback: number): number => (typeof v === "number" && choices.includes(v) ? v : fallback);

/** Settings from what was stored, each value checked, each missing one the default. */
export function readSettings(raw: unknown): ExtensionSettings {
  const r = isRecord(raw) ? raw : {};
  const askFirst: Record<string, boolean> = {};
  if (isRecord(r["askFirst"])) for (const [k, v] of Object.entries(r["askFirst"])) if (typeof v === "boolean") askFirst[k] = v;
  const sites = Array.isArray(r["hiddenSites"]) ? r["hiddenSites"].filter((s): s is string => typeof s === "string").map(siteOf).filter((s): s is string => !!s) : DEFAULTS.hiddenSites;
  return {
    longestMinutes: oneOf(CHOICES.longestMinutes, r["longestMinutes"], DEFAULTS.longestMinutes),
    promptWaitSeconds: oneOf(CHOICES.promptWaitSeconds, r["promptWaitSeconds"], DEFAULTS.promptWaitSeconds),
    idleMinutes: oneOf(CHOICES.idleMinutes, r["idleMinutes"], DEFAULTS.idleMinutes),
    takeover: TAKEOVERS.find((t) => t === r["takeover"]) ?? DEFAULTS.takeover,
    pace: r["pace"] === "shown" ? "shown" : DEFAULTS.pace,
    connectOnStart: typeof r["connectOnStart"] === "boolean" ? r["connectOnStart"] : DEFAULTS.connectOnStart,
    sounds: r["sounds"] === true,
    timeOnIcon: typeof r["timeOnIcon"] === "boolean" ? r["timeOnIcon"] : DEFAULTS.timeOnIcon,
    fullBar: typeof r["fullBar"] === "boolean" ? r["fullBar"] : DEFAULTS.fullBar,
    // Only a stored true turns it on: anything else keeps the owner's voice away from Google.
    chromeSpeech: r["chromeSpeech"] === true,
    onlyStopInSession: r["onlyStopInSession"] === true,
    hiddenSites: [...new Set(sites)],
    grantedSites: readGrants(r["grantedSites"]),
    askFirst,
    theme: THEME_CHOICES.find((t) => t === r["theme"]) ?? DEFAULTS.theme,
  };
}

/** The settings the owner chose, as stored: one never chosen is absent. */
export type Chosen = Partial<ExtensionSettings>;

/**
 * The owner's choices from what was stored, each checked. Whatever is stored
 * is kept as chosen, an older record's too: a value an older version wrote
 * without asking cannot be told from one the owner picked, so none is moved.
 */
export function readChosen(raw: unknown): Chosen {
  const r: Record<string, unknown> = isRecord(raw) ? raw : {};
  const read = readSettings(r);
  return Object.fromEntries(Object.keys(DEFAULTS).filter((key) => key in r).map((key) => [key, read[key as keyof ExtensionSettings]])) as Chosen;
}

/** What to store for the owner's choices: those alone, so a setting never chosen follows the default. */
export const storedOf = (chosen: Chosen): Record<string, unknown> => ({ ...chosen });

/**
 * A page's origin as a standing grant is keyed by it: scheme, host and
 * port, of a web page only. One origin and no more: not its subdomains,
 * not the same host on another scheme or port.
 */
export function originOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname ? u.origin.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** Grants from what was stored: per KOS, origins and nothing else; a KOS left with none is not kept. */
function readGrants(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!isRecord(raw)) return out;
  for (const [kos, sites] of Object.entries(raw)) {
    const origins = [...new Set((Array.isArray(sites) ? sites : []).map((s) => (typeof s === "string" ? originOf(s) : undefined)).filter((s): s is string => s !== undefined))];
    if (kos && origins.length) out[kos] = origins;
  }
  return out;
}

type Granting = Pick<ExtensionSettings, "grantedSites" | "hiddenSites">;

/**
 * Whether a standing grant covers a page for a KOS: its origin is one the
 * owner said Always for to that KOS, and the site is not hidden. Another
 * KOS paired with this Chrome has no part in it, and a hidden site is never
 * covered, whatever was granted before it was hidden.
 */
export function grantCovers(settings: Granting, kos: string, url: string | undefined): boolean {
  const origin = url ? originOf(url) : undefined;
  return origin !== undefined && !isHidden(url!, settings.hiddenSites) && (settings.grantedSites[kos] ?? []).includes(origin);
}

/** The grants with one more for a KOS: the same record for a page that is no site, a hidden one, or one granted already. */
export function withGrant(settings: Granting, kos: string, url: string): Record<string, string[]> {
  const origin = originOf(url);
  const held = settings.grantedSites[kos] ?? [];
  return origin === undefined || !kos || isHidden(url, settings.hiddenSites) || held.includes(origin) ? settings.grantedSites : { ...settings.grantedSites, [kos]: [...held, origin] };
}

/** The grants without one of a KOS's, without all of a KOS's (no site), or with none at all (no KOS). */
export function withoutGrant(grants: Record<string, string[]>, kos?: string, site?: string): Record<string, string[]> {
  if (kos === undefined) return {};
  const left = site === undefined ? [] : (grants[kos] ?? []).filter((s) => s !== site);
  const { [kos]: _gone, ...rest } = grants;
  return left.length ? { ...rest, [kos]: left } : rest;
}

/**
 * Whether a start asks though a grant covers it: the owner pressed Stop on
 * that KOS's work here, and has not typed to it in this Chrome's own panel
 * since. Stop means stop until they say otherwise; their own next message
 * here is them saying otherwise.
 */
export function asksAfterStop(stoppedAt: number | undefined, saidAt: number | undefined): boolean {
  return stoppedAt !== undefined && !(saidAt !== undefined && saidAt > stoppedAt);
}

/** The owner's Stops and their own words since, per KOS, as kept across the worker's sleeps. */
export interface Stops {
  stoppedAt: Record<string, number>;
  saidAt: Record<string, number>;
}

/**
 * The Stops after a KOS's `session.end`: one that says `stopped: true` (the
 * owner pressed Stop on the session's chat somewhere off this Chrome) is
 * remembered for that KOS as a Stop pressed here is, so its next start asks,
 * grant or not. Said by the KOS itself, it can only make its own next start
 * ask; any other `session.end` changes nothing.
 */
export function afterEndSaid(stops: Stops, kos: string, params: Record<string, unknown>, now: number): Stops {
  return params["stopped"] === true ? { ...stops, stoppedAt: { ...stops.stoppedAt, [kos]: now } } : stops;
}

/** Stops from what was kept: times per KOS and nothing else. */
export function readStops(raw: unknown): Stops {
  const times = (v: unknown): Record<string, number> =>
    Object.fromEntries(Object.entries(isRecord(v) ? v : {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
  const r = isRecord(raw) ? raw : {};
  return { stoppedAt: times(r["stoppedAt"]), saidAt: times(r["saidAt"]) };
}

/**
 * The Stops after the owner allowed a start for a KOS: that, and their own
 * words to it, are the only things that end a Stop. A start that was asked
 * and refused, or left unanswered, ends nothing: the next one asks again.
 */
export function afterAllowed(stops: Stops, kos: string): Stops {
  const { [kos]: _gone, ...rest } = stops.stoppedAt;
  return { ...stops, stoppedAt: rest };
}

/** Whether a KOS asks here before each session: yes unless the owner said otherwise for it. */
export function asksFirst(settings: ExtensionSettings, kos: string): boolean {
  return settings.askFirst[kos] ?? true;
}

/**
 * What the owner typed or the tab is, as a site to hide: its host, lower
 * case, without a leading `www.` or `*.`, since a site is hidden with every
 * subdomain. Nothing when it is not a site.
 */
export function siteOf(text: string): string | undefined {
  const typed = text.trim().toLowerCase();
  if (!typed) return undefined;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(typed) ? typed : `https://${typed}`).hostname;
  } catch {
    return undefined;
  }
  host = host.replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || host === "localhost" ? host : undefined;
}

/**
 * Whether a page's address is on a hidden site, or a subdomain of one: by
 * its host as Chrome resolves it (lower case, in punycode, without the one
 * trailing dot a fully qualified name may carry), and a blob or a
 * filesystem address by the address inside it.
 */
export function isHidden(url: string, sites: readonly string[]): boolean {
  let host: string;
  try {
    host = new URL(url.replace(/^(blob|filesystem):/i, "")).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return host !== "" && sites.some((site) => host === site || host.endsWith(`.${site}`));
}
