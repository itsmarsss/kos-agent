import type { Driver } from "./harness.js";
import { DESKTOP, PAGES, PHONE, PRESSES } from "./pages.js";
import type { Motion, PageFacts, SeenText } from "./probe.js";

/**
 * The full-page scan (docs/phone-checks.md): every page in pages.ts at a
 * desk and on a phone, what probe.ts measures there turned into violations,
 * each a line of words that names one thing and stays the same from run to
 * run so a ratchet can hold it.
 */

export const CHECKS = ["lostText", "scrollers", "hiddenFocusable", "alignment", "smallTaps", "overflow", "desktopOverflow", "transitions"] as const;
export type Check = (typeof CHECKS)[number];

export interface PageReport {
  violations: Record<Check, string[]>;
  /** What was measured and is not judged: read beside the violations, never ratcheted. */
  seen: {
    /** Texts seen at a desk that a phone's document does not hold at all (a page's own code left them out). */
    absentOnPhone: number;
    rows: number;
    gutter: number;
    lefts: Record<string, number>;
    rights: Record<string, number>;
    scrollsNow: string[];
    scrollsWhenLong: string[];
    interactions: Record<string, string>;
  };
}

export interface ScanReport {
  pages: Record<string, PageReport>;
}

/** The shell's own lost text and unseen controls, found on every page and told once. */
export const SHELL = "(shell)";

const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Until the page is drawn with its reads in: the same count of elements and words twice running. */
async function settle(driver: Driver, what: string): Promise<void> {
  let last = "";
  for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(250)) {
    const now = await driver.evaluate<string>(`window.phoneProbe && document.querySelector("main") ? window.phoneProbe.signature() : ""`).catch(() => "");
    if (now && now === last) return;
    last = now;
  }
  const state = await driver.evaluate<string>(`document.body.innerText.slice(0, 160) + " | reads with no made-up answer: " + (window.UNANSWERED ?? []).join(", ")`).catch(() => "");
  throw new Error(`${what} never settled (${last || "no page drawn"}): ${state}`);
}

async function open(driver: Driver, base: string, page: string): Promise<void> {
  await driver.open(`${base}/?n=${Math.random()}#${page}`);
  await settle(driver, page);
}

const facts = (driver: Driver): Promise<PageFacts> => driver.evaluate<PageFacts>("window.phoneProbe.facts()");
const act = (driver: Driver, how: string): Promise<Motion | null> => driver.evaluate<Motion | null>(`window.phoneProbe.act(${JSON.stringify(how)}).then((m) => m ?? null)`);

/**
 * Text seen at a desk that a phone still holds and does not show: every
 * copy of it on the phone is hidden. `absent` is what the phone's document
 * does not hold at all.
 */
export function lostText(desktop: SeenText[], phone: SeenText[]): { page: string[]; shell: string[]; absent: number } {
  const onPhone = new Map<string, SeenText[]>();
  for (const t of phone) onPhone.set(t.text, [...(onPhone.get(t.text) ?? []), t]);
  // Where a desk shows each text: the page, if any copy of it is the page's.
  const atDesk = new Map<string, SeenText["region"]>();
  for (const t of desktop) if (!t.hidden && atDesk.get(t.text) !== "page") atDesk.set(t.text, t.region);
  const page: string[] = [], shell: string[] = [];
  let absent = 0;
  for (const [text, region] of atDesk) {
    const copies = onPhone.get(text);
    if (!copies) absent++;
    else if (copies.every((c) => c.hidden)) (region === "page" ? page : shell).push(`"${text}" (${(copies.find((c) => c.region === region) ?? copies[0]!).hidden})`);
  }
  return { page: page.sort(), shell: shell.sort(), absent };
}

/** The x values rows start and end at that are more than 1 px off the gutter. */
export function misaligned(a: PageFacts["alignment"]): string[] {
  const off = (xs: Record<string, number>, at: number, side: string): string[] => Object.keys(xs).filter((x) => Math.abs(Number(x) - at) > 1).map((x) => `${side} x=${x}`);
  return [...off(a.lefts, a.left, "left"), ...off(a.rights, a.right, "right")].sort();
}

/** One scroller to a phone screen: every one named when there are more, and a page whose rows nothing scrolls. */
export function extraScrollers(f: PageFacts): string[] {
  if (f.scrollers.all.length > 1) return f.scrollers.all.map((s) => `scrolls: ${s}`);
  return f.scrollers.all.length === 0 && f.alignment.rows > 0 ? ["nothing scrolls its rows"] : [];
}

const animated = (m: Motion): boolean => m.moved || m.faded || m.ran.length > 0;
const told = (m: Motion, calm: Motion | null): string =>
  `${m.kind} ${m.entered[0] ?? ""}: ${animated(m) ? [m.moved ? "moves" : "", m.faded ? "fades" : "", ...m.ran].filter(Boolean).join("; ") : "no transition"}${calm ? `; reduced motion: ${calm.moved ? "moves" : calm.faded ? "fades" : "still"}` : ""}`;

/**
 * What an interaction did, as violations: it changed the screen with no
 * transition, or what arrived still moved when asked not to. A fade that
 * stays under reduced motion is not one: nothing moves (it is told in
 * `seen`).
 */
export function motionViolations(how: string, plain: Motion | null, reduced: Motion | null): string[] {
  const out: string[] = [];
  if (plain && plain.kind !== "nothing" && !animated(plain)) out.push(`${how}: ${plain.kind} arrives with no transition`);
  if (reduced && reduced.kind !== "nothing" && reduced.moved) out.push(`${how}: ${reduced.kind} still moves under reduced motion`);
  return out;
}

const empty = (): PageReport => ({
  violations: { lostText: [], scrollers: [], hiddenFocusable: [], alignment: [], smallTaps: [], overflow: [], desktopOverflow: [], transitions: [] },
  seen: { absentOnPhone: 0, rows: 0, gutter: 0, lefts: {}, rights: {}, scrollsNow: [], scrollsWhenLong: [], interactions: {} },
});

export interface Scanned {
  report: ScanReport;
  /** Each page's facts on the phone, for one engine to be set against another. */
  phone: Record<string, PageFacts>;
}

/** Each page's facts at one size. */
export async function measure(driver: Driver, base: string, pages: string[], view: typeof PHONE | typeof DESKTOP): Promise<Record<string, PageFacts>> {
  await driver.viewport(view);
  const out: Record<string, PageFacts> = {};
  for (const page of pages) {
    await open(driver, base, page);
    out[page] = await facts(driver);
  }
  return out;
}

/** Each page reached from the one before it in the list, the change of route watched. */
async function routeChanges(driver: Driver, base: string, pages: string[]): Promise<Record<string, Motion | null>> {
  const out: Record<string, Motion | null> = {};
  await open(driver, base, pages.at(-1)!);
  for (const page of pages) {
    out[page] = await act(driver, `#${page}`);
    await settle(driver, page);
  }
  return out;
}

export async function scan(driver: Driver, base: string, pages: string[] = PAGES): Promise<Scanned> {
  const report: ScanReport = { pages: { [SHELL]: empty() } };
  const desktop = await measure(driver, base, pages, DESKTOP);
  const phone = await measure(driver, base, pages, PHONE);
  const shell = new Set<string>(), shellControls = new Set<string>();
  for (const page of pages) {
    const d = desktop[page]!, p = phone[page]!;
    const lost = lostText(d.texts, p.texts);
    for (const t of lost.shell) shell.add(t);
    const r = (report.pages[page] = empty());
    r.violations.lostText = lost.page;
    r.violations.scrollers = extraScrollers(p);
    r.violations.hiddenFocusable = [...new Set(p.hiddenFocusable)].sort();
    for (const c of p.shellHiddenFocusable) shellControls.add(c);
    r.violations.alignment = misaligned(p.alignment);
    r.violations.smallTaps = [...new Set(p.smallTaps)].sort();
    r.violations.overflow = [...new Set(p.overflow)].sort();
    r.violations.desktopOverflow = [...new Set(d.overflow)].sort();
    r.seen = { absentOnPhone: lost.absent, rows: p.alignment.rows, gutter: p.alignment.gutter, lefts: p.alignment.lefts, rights: p.alignment.rights, scrollsNow: p.scrollers.now, scrollsWhenLong: p.scrollers.all, interactions: {} };
  }
  report.pages[SHELL]!.violations.lostText = [...shell].sort();
  report.pages[SHELL]!.violations.hiddenFocusable = [...shellControls].sort();

  // Interactions, on the phone: the route changing, then each kind of press a page has, each from a page newly opened.
  const routes = await routeChanges(driver, base, pages);
  const presses: Record<string, Record<string, Motion>> = {};
  for (const page of pages) {
    presses[page] = {};
    let fresh = false;
    for (const how of PRESSES) {
      if (!fresh) await open(driver, base, page);
      const m = await act(driver, how);
      fresh = m === null;
      if (m) presses[page]![how] = m;
    }
  }
  await driver.reducedMotion(true);
  const calmRoutes = await routeChanges(driver, base, pages);
  for (const page of pages) {
    const r = report.pages[page]!;
    r.violations.transitions.push(...motionViolations("route", routes[page] ?? null, calmRoutes[page] ?? null));
    if (routes[page]) r.seen.interactions.route = told(routes[page], calmRoutes[page] ?? null);
    for (const [how, m] of Object.entries(presses[page]!)) {
      let calm: Motion | null = null;
      if (animated(m)) {
        await open(driver, base, page);
        calm = await act(driver, how);
      }
      r.violations.transitions.push(...motionViolations(how, m, calm));
      r.seen.interactions[how] = told(m, calm);
    }
    r.violations.transitions.sort();
  }
  await driver.reducedMotion(false);
  return { report, phone };
}

/** Every violation of a report as one line, the page and the check before it: what a ratchet counts. */
export function violationKeys(report: ScanReport): string[] {
  const out: string[] = [];
  for (const [page, r] of Object.entries(report.pages)) for (const check of CHECKS) for (const v of r.violations[check]) out.push(`${page} | ${check} | ${v}`);
  return out;
}

/** A report with only the violations a set of lines still names: what a shrink-only write keeps. */
export function keeping(report: ScanReport, keys: Set<string>): ScanReport {
  const pages: ScanReport["pages"] = {};
  for (const [page, r] of Object.entries(report.pages)) {
    const violations = { ...r.violations };
    for (const check of CHECKS) violations[check] = r.violations[check].filter((v) => keys.has(`${page} | ${check} | ${v}`));
    pages[page] = { violations, seen: r.seen };
  }
  return { pages };
}
