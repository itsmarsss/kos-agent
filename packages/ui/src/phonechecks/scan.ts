import type { Driver } from "./harness.js";
import { DESKTOP, HOME, PHONE, PRESSES, SHELL_PAGES } from "./pages.js";
import type { Leaving, Motion, PageFacts, SeenText } from "./probe.js";

/**
 * The full-page scan (docs/phone-checks.md): every page in pages.ts at a
 * desk and on a phone, what probe.ts measures there turned into violations,
 * each a line of words that names one thing and stays the same from run to
 * run so a ratchet can hold it.
 */

export const CHECKS = ["lostText", "scrollers", "hiddenFocusable", "alignment", "smallTaps", "overflow", "desktopOverflow", "transitions"] as const;
export type Check = (typeof CHECKS)[number];

/** How much of a page there was on the phone: a page that shows far less than it did has lost its content, not its faults. */
export interface Shown {
  rows: number;
  words: number;
}

export interface PageReport {
  violations: Record<Check, string[]>;
  shown: Shown;
  /** What was measured and is not judged: for looking, never committed. */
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
  /** What no baseline can hold: a page that crashed, a widget that failed, a read with no made-up answer, a page with nothing on it. */
  broken: string[];
}

/** The shell's own lost text and unseen controls, found on every page and told once. */
export const SHELL = "(shell)";

const BOUND_MS = 20_000;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Until the page is drawn with its reads in: nothing said to be loading, and the same count of elements and words twice running. */
async function settle(driver: Driver, what: string): Promise<void> {
  let last = "";
  for (const end = Date.now() + BOUND_MS; Date.now() < end; await pause(250)) {
    const now = await driver.evaluate<string>(`window.phoneProbe && document.querySelector("main") ? window.phoneProbe.signature() : ""`).catch(() => "");
    if (now && now === last) return;
    last = now;
  }
  const state = await driver.evaluate<string>(`document.body.innerText.slice(0, 160) + " | still read: " + window.phoneProbe?.reading() + " | reads with no made-up answer: " + (window.UNANSWERED ?? []).join(", ")`).catch(() => "");
  throw new Error(`${what} never settled (${last || "no page drawn"}): ${state}`);
}

async function open(driver: Driver, base: string, page: string): Promise<void> {
  await driver.open(`${base}/?n=${Math.random()}#${page}`);
  await settle(driver, page);
}

const facts = (driver: Driver): Promise<PageFacts> => driver.evaluate<PageFacts>("window.phoneProbe.facts()");
const act = (driver: Driver, how: string): Promise<Motion | null> => driver.evaluate<Motion | null>(`window.phoneProbe.act(${JSON.stringify(how)}).then((m) => m ?? null)`);

const leave = (driver: Driver): Promise<Leaving | null> => driver.evaluate<Leaving | null>("window.phoneProbe.leave().then((l) => l ?? null)");

/** What came onto the screen, and, where it was a dialog, how it went as it was shut. */
interface Watched {
  arrived: Motion;
  left: Leaving | null;
}

/**
 * Text seen at a desk that a phone still holds and does not show: every
 * copy of it on the phone is hidden, and none names a button or a link
 * that shows an icon for it. `absent` is what the phone's document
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
    else if (copies.every((c) => c.hidden && !c.named)) (region === "page" ? page : shell).push(`"${text}" (${(copies.find((c) => c.region === region) ?? copies[0]!).hidden})`);
  }
  return { page: page.sort(), shell: shell.sort(), absent };
}

const wordsSeen = (f: PageFacts): number => f.texts.filter((t) => t.region === "page" && !t.hidden).length;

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

/** Moved, and not only laid out again as its reads landed one after another. */
const slides = (m: Motion): boolean => m.moved && m.slid;
const animated = (m: Motion): boolean => m.moved || m.faded || m.ran.length > 0;
const told = ({ arrived: m, left }: Watched, calm: Motion | null): string =>
  `${m.kind} ${m.entered[0] ?? ""}: ${animated(m) ? [m.moved ? "moves" : "", m.faded ? "fades" : "", ...m.ran].filter(Boolean).join("; ") : "no transition"}${calm ? `; reduced motion: ${slides(calm) ? "moves" : calm.faded ? "fades" : "still"}` : ""}${left ? `; shut: ${left.gone ? [left.moved ? "moves" : "", left.faded ? "fades" : ""].filter(Boolean).join(", ") || "gone at once" : "stays"}` : ""}`;

/**
 * What an interaction did, as violations: a press changed nothing, it
 * changed the screen with no transition, a dialog shut was gone from one frame to the next, or either still moved when asked not to. A fade that
 * stays under reduced motion is not one: nothing moves (it is told in
 * `seen`).
 */
export function motionViolations(how: string, watched: Watched | null, calm: Watched | null): string[] {
  const plain = watched?.arrived, reduced = calm?.arrived;
  const out: string[] = [];
  if (plain?.kind === "nothing" && how !== "route") out.push(`${how}: the press changes nothing`);
  if (plain && plain.kind !== "nothing" && !animated(plain)) out.push(`${how}: ${plain.kind} arrives with no transition`);
  if (reduced && reduced.kind !== "nothing" && slides(reduced)) out.push(`${how}: ${reduced.kind} still moves under reduced motion`);
  if (watched?.left?.gone && !watched.left.moved && !watched.left.faded) out.push(`${how}: ${watched.left.what} is gone at once when shut`);
  if (calm?.left?.moved) out.push(`${how}: ${calm.left.what} still moves away under reduced motion`);
  return out;
}

const empty = (): PageReport => ({
  violations: { lostText: [], scrollers: [], hiddenFocusable: [], alignment: [], smallTaps: [], overflow: [], desktopOverflow: [], transitions: [] },
  shown: { rows: 0, words: 0 },
  seen: { absentOnPhone: 0, rows: 0, gutter: 0, lefts: {}, rights: {}, scrollsNow: [], scrollsWhenLong: [], interactions: {} },
});

export interface Scanned {
  report: ScanReport;
  /** Each page's facts on the phone, for one engine to be set against another. */
  phone: Record<string, PageFacts>;
}

/** Notes what is broken on the screen as it stands, once each. */
type Wrong = (where: string) => Promise<void>;
const noting = (driver: Driver, into: Set<string>): Wrong => async (where) => {
  for (const line of await driver.evaluate<string[]>("window.phoneProbe.broken()")) into.add(`${where}: ${line}`);
};

/** Each page's facts at one size. */
export async function measure(driver: Driver, base: string, pages: string[], view: typeof PHONE | typeof DESKTOP, wrong?: Wrong): Promise<Record<string, PageFacts>> {
  await driver.viewport(view);
  const out: Record<string, PageFacts> = {};
  for (const page of pages) {
    await open(driver, base, page);
    out[page] = await facts(driver);
    await wrong?.(`${page} at ${view.width}`);
  }
  return out;
}

/** Each page reached from the same one, newly opened, the change of route watched: what a page is come to from changes how it arrives. */
async function routeChanges(driver: Driver, base: string, pages: string[], wrong: Wrong): Promise<Record<string, Watched | null>> {
  const out: Record<string, Watched | null> = {};
  for (const page of pages) {
    await open(driver, base, page === HOME ? SHELL_PAGES.at(-1)! : HOME);
    const arrived = await act(driver, `#${page}`);
    await settle(driver, page);
    await wrong(`${page}, come to from another`);
    out[page] = arrived && { arrived, left: await leave(driver) };
  }
  return out;
}

/**
 * Scans these pages. The shell (what is outside `<main>`) is SHELL_PAGES',
 * told once by the part that has Home; a page that hides something of the
 * shell's that they do not has it under its own name.
 */
export async function scan(driver: Driver, base: string, pages: string[]): Promise<Scanned> {
  const report: ScanReport = { pages: {}, broken: [] };
  const broken = new Set<string>();
  const wrong = noting(driver, broken);
  const measured = [...new Set([...SHELL_PAGES, ...pages])];
  const desktop = await measure(driver, base, measured, DESKTOP, wrong);
  const phone = await measure(driver, base, measured, PHONE, wrong);
  const shell = new Set(SHELL_PAGES.flatMap((page) => lostText(desktop[page]!.texts, phone[page]!.texts).shell));
  const shellControls = new Set(SHELL_PAGES.flatMap((page) => phone[page]!.shellHiddenFocusable));
  if (pages.includes(HOME)) {
    const r = (report.pages[SHELL] = empty());
    r.violations.lostText = [...shell].sort();
    r.violations.hiddenFocusable = [...shellControls].sort();
  }
  for (const page of pages) {
    const d = desktop[page]!, p = phone[page]!;
    const lost = lostText(d.texts, p.texts);
    const r = (report.pages[page] = empty());
    r.violations.lostText = [...lost.page, ...lost.shell.filter((t) => !shell.has(t)).map((t) => `shell: ${t}`)].sort();
    r.violations.scrollers = extraScrollers(p);
    r.violations.hiddenFocusable = [...p.hiddenFocusable, ...p.shellHiddenFocusable.filter((c) => !shellControls.has(c)).map((c) => `shell: ${c}`)].sort();
    r.violations.alignment = misaligned(p.alignment);
    r.violations.smallTaps = [...p.smallTaps].sort();
    r.violations.overflow = [...new Set(p.overflow)].sort();
    r.violations.desktopOverflow = [...new Set(d.overflow)].sort();
    r.shown = { rows: p.alignment.rows, words: wordsSeen(p) };
    if (!wordsSeen(d)) broken.add(`${page} at ${DESKTOP.width}: no words on the page`);
    if (!wordsSeen(p) || !p.alignment.rows) broken.add(`${page} at ${PHONE.width}: nothing on the page (${p.alignment.rows} rows, ${wordsSeen(p)} words)`);
    r.seen = { absentOnPhone: lost.absent, rows: p.alignment.rows, gutter: p.alignment.gutter, lefts: p.alignment.lefts, rights: p.alignment.rights, scrollsNow: p.scrollers.now, scrollsWhenLong: p.scrollers.all, interactions: {} };
  }

  // Interactions, on the phone: the route changing, then each kind of press a page has, each from a page newly opened.
  const routes = await routeChanges(driver, base, pages, wrong);
  const presses: Record<string, Record<string, Watched>> = {};
  for (const page of pages) {
    presses[page] = {};
    let fresh = false;
    for (const how of PRESSES) {
      if (!fresh) await open(driver, base, page);
      const m = await act(driver, how);
      fresh = m === null;
      if (!m) continue;
      await wrong(`${page}, its ${how} pressed`);
      presses[page]![how] = { arrived: m, left: await leave(driver) };
    }
  }
  await driver.reducedMotion(true);
  const calmRoutes = await routeChanges(driver, base, pages, wrong);
  for (const page of pages) {
    const r = report.pages[page]!;
    r.violations.transitions.push(...motionViolations("route", routes[page] ?? null, calmRoutes[page] ?? null));
    if (routes[page]) r.seen.interactions.route = told(routes[page], calmRoutes[page]?.arrived ?? null);
    for (const [how, m] of Object.entries(presses[page]!)) {
      let calm: Watched | null = null;
      if (animated(m.arrived)) {
        await open(driver, base, page);
        const arrived = await act(driver, how);
        calm = arrived && { arrived, left: await leave(driver) };
      }
      r.violations.transitions.push(...motionViolations(how, m, calm));
      r.seen.interactions[how] = told(m, calm?.arrived ?? null);
    }
    r.violations.transitions.sort();
  }
  await driver.reducedMotion(false);
  report.broken = [...broken].sort();
  return { report, phone };
}

/** Pages that show less than half the rows or words they are recorded with, and those with no record. */
export function emptied(recorded: Record<string, Shown>, found: Record<string, Shown>): string[] {
  return Object.entries(found).flatMap(([page, now]) => {
    const was = recorded[page];
    if (!was) return [`${page}: how much it shows is not recorded (${now.rows} rows, ${now.words} words)`];
    return now.rows * 2 < was.rows || now.words * 2 < was.words ? [`${page}: ${was.rows} rows and ${was.words} words recorded, ${now.rows} and ${now.words} found`] : [];
  });
}
