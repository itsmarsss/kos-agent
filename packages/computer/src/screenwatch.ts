import { readIndex, type IndexElement, type Region, type ScreenIndex } from "./protocol.js";
import { fencedScreen, indexText, lineOf, quoted } from "./screenindex.js";

/**
 * `screen.watch` as data: what KOS asks of a device that streams its
 * screen, what each `screen.changed` event carries, and the two pure halves
 * of a change, making one (the device's) and applying one (KOS's). The
 * device app is written in another language against docs/computer.md,
 * Watching the screen; the fake devices use `changeOf` as it is.
 */

/** Which pictures a watch sends: none, one where the index says too little of the screen, or the part that changed each time. */
export type WatchPictures = "never" | "thin" | "changed";

/** What `screen.watch` asks for. */
export interface WatchParams {
  /** The watch's id, which every event of it carries. Asked for again by the same id, the device sends the whole screen next. */
  watch: string;
  version: number;
  /** The version of the element index to send, as a look asks for it; 0 for pictures alone. */
  index: number;
  pictures: WatchPictures;
  /** The least time between two events, ms. */
  minIntervalMs: number;
  /** The most one event may weigh, in characters of its JSON. */
  maxBytes: number;
  /** How many events the device may have sent that KOS has not acknowledged. */
  window: number;
}

export const WATCH_DEFAULTS = { minIntervalMs: 200, maxBytes: 262_144, window: 2 } as const;

/** One element of a change: itself where it is new or changed, or its place in the index before where it is the same. */
export type ChangedElement = IndexElement | number;

/** A picture that came with a change: the part of the screen it shows, in the session's space. */
export interface ChangePicture {
  image: string;
  mediaType: string;
  region: Region;
}

/** What a `screen.changed` event says, as the device sent it. */
export interface ScreenChange {
  watch: string;
  /** Counts up by one for the life of the watch. */
  seq: number;
  /** The whole screen, not a change to the one before. */
  full: boolean;
  /** The index, its unchanged elements as numbers when the event is not `full`; absent from a device that sends pictures alone. */
  index?: Omit<ScreenIndex, "elements"> & { elements: ChangedElement[] };
  picture?: ChangePicture;
  /** A web page is blacked out whole (a secret was typed into it): no picture is sent. */
  masked?: boolean;
  /** The app in front, as a look says it. */
  app?: { name?: string; bundle?: string };
}

/** KOS for Mac's own bundle id, and its per-build variants under it: its windows are never a session's to read. */
export const KOS_FOR_MAC_BUNDLE = "com.itsmarsss.kos-device";

/** Whether a stream event is of KOS for Mac's own window in front. The device sends nothing of it; KOS reads nothing of it if one did. */
export const ownWindow = (change: ScreenChange): boolean => change.app?.bundle === KOS_FOR_MAC_BUNDLE || change.app?.bundle?.startsWith(`${KOS_FOR_MAC_BUNDLE}.`) === true;

/**
 * The device's half: the event for a screen that reads as `now` after one
 * that read as `before`, or undefined when nothing changed, which is never
 * sent. `before` undefined makes it the whole screen. One over `maxBytes`
 * is sent without its picture, and failing that whole and cut to fit.
 */
export function changeOf(params: Pick<WatchParams, "watch" | "maxBytes">, seq: number, before: ScreenIndex | undefined, now: ScreenIndex | undefined, picture?: ChangePicture, masked = false): ScreenChange | undefined {
  if (before && now && JSON.stringify(before) === JSON.stringify(now)) return undefined;
  const base = { watch: params.watch, seq, ...(masked ? { masked: true } : {}) };
  // A hidden app sends nothing of itself: no element, no picture.
  const shown = now?.hidden || masked ? undefined : picture;
  const places = new Map(before?.elements.map((e, at) => [JSON.stringify(e), at]));
  const elements: ChangedElement[] | undefined = now && before ? now.elements.map((e) => places.get(JSON.stringify(e)) ?? e) : now?.elements;
  const whole: ScreenChange = { ...base, full: !before || !now, ...(now ? { index: { ...now, elements: elements! } } : {}), ...(shown ? { picture: shown } : {}) };
  if (JSON.stringify(whole).length <= params.maxBytes) return whole;
  const { picture: _dropped, ...words } = whole;
  if (JSON.stringify(words).length <= params.maxBytes || !now) return words;
  // Too many words for one event: the whole screen, cut from the end until it fits, and said to be cut.
  const cut = [...now.elements];
  const fits = (): ScreenChange => ({ ...base, full: true, index: { ...now, elements: [...cut], cut: true } });
  while (cut.length && JSON.stringify(fits()).length > params.maxBytes) cut.pop();
  return fits();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A `screen.changed` event's data, read and checked; undefined for anything that is not one. The index is read by `applied`. */
export function readChange(data: Record<string, unknown>): ScreenChange | undefined {
  if (typeof data.watch !== "string" || typeof data.seq !== "number" || !Number.isInteger(data.seq) || typeof data.full !== "boolean") return undefined;
  const index = isObject(data.index) && Array.isArray(data.index.elements) ? (data.index as unknown as NonNullable<ScreenChange["index"]>) : undefined;
  const p = isObject(data.picture) ? data.picture : undefined;
  const r = p && isObject(p.region) ? p.region : undefined;
  const region = r && [r.x, r.y, r.width, r.height].every((n) => typeof n === "number" && Number.isFinite(n)) ? { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number } : undefined;
  const picture = p && region && typeof p.image === "string" && (p.mediaType === "image/jpeg" || p.mediaType === "image/png") ? { image: p.image, mediaType: p.mediaType, region } : undefined;
  const app = isObject(data.app) && typeof data.app.bundle === "string" && data.app.bundle.length <= 200 ? { bundle: data.app.bundle } : undefined;
  return { watch: data.watch, seq: data.seq, full: data.full, ...(index ? { index } : {}), ...(picture ? { picture } : {}), ...(data.masked === true ? { masked: true } : {}), ...(app ? { app } : {}) };
}

/**
 * KOS's half: the screen's index after a change, read and checked as a
 * look's is (`readIndex`: a secure field's value is never read, an element
 * this side does not know is left out). Undefined when the change cannot be
 * applied: a place that the index before does not have.
 */
export function applied(before: ScreenIndex | undefined, change: ScreenChange): { index: ScreenIndex | undefined } | undefined {
  // KOS for Mac's own window in front: read as a hidden app is, whatever the device listed of it.
  if (ownWindow(change)) return { index: { elements: [], total: 0, hidden: true } };
  if (!change.index) return { index: undefined };
  const elements: unknown[] = [];
  for (const e of change.index.elements) {
    if (typeof e !== "number") {
      elements.push(e);
      continue;
    }
    const kept = change.full ? undefined : before?.elements[e];
    if (!kept) return undefined;
    elements.push(kept);
  }
  return { index: readIndex({ ...change.index, elements }) };
}

/** How many lines of change are said as a change; past it the screen is said whole, which reads better. */
const CHANGE_LINES = 40;

const grouped = (e: IndexElement): string => `${lineOf(e)}${e.menu !== undefined ? ` (in the menu ${quoted(e.menu)})` : e.dialog !== undefined ? ` (in the dialog ${quoted(e.dialog)})` : ""}`;

/**
 * A change in words, as the model reads it: what appeared (+), what reads
 * differently (~) and what went (-), each a line of the index, inside the
 * screen's fence. Empty when nothing the model reads changed (a control
 * moved a little); `whole` when the change is said as the whole screen.
 */
export function changeText(before: ScreenIndex | undefined, now: ScreenIndex | undefined, full: boolean): { text: string; whole: boolean } {
  if (!now) return { text: "The screen changed; a picture shows it.", whole: true };
  if (full || !before || now.hidden || before.hidden) return { text: indexText(now), whole: true };
  const lines: string[] = [];
  if (now.window !== before.window && now.window) lines.push(`window ${quoted(now.window)}`);
  const was = new Map(before.elements.filter((e) => e.ref !== undefined).map((e) => [e.ref!, grouped(e)]));
  const is = new Map(now.elements.filter((e) => e.ref !== undefined).map((e) => [e.ref!, grouped(e)]));
  for (const [ref, line] of is) {
    const old = was.get(ref);
    if (old === undefined) lines.push(`+ ${line}`);
    else if (old !== line) lines.push(`~ ${line}`);
  }
  for (const [ref, line] of was) if (!is.has(ref)) lines.push(`- ${line}`);
  const wordsOf = (index: ScreenIndex): string[] => index.elements.filter((e) => e.ref === undefined).map(grouped);
  const [oldWords, newWords] = [wordsOf(before), wordsOf(now)];
  for (const w of newWords) if (!oldWords.includes(w)) lines.push(`+ ${w}`);
  for (const w of oldWords) if (!newWords.includes(w)) lines.push(`- ${w}`);
  if (!lines.length) return { text: "", whole: false };
  if (lines.length > CHANGE_LINES) return { text: indexText(now), whole: true };
  return { text: `The screen changed (+ appeared, ~ reads differently, - went):\n${fencedScreen(lines.join("\n"))}`, whole: false };
}

/**
 * A change in words that fit `maxChars`, a whole screen included: one that
 * would say more is said as the whole screen with its elements cut from the
 * end until it fits, and says it was cut. KOS's own bound on what one event
 * sends a model, whatever the device's budget was.
 */
export function changeWithin(before: ScreenIndex | undefined, now: ScreenIndex | undefined, full: boolean, maxChars: number): { text: string; whole: boolean } {
  const said = changeText(before, now, full);
  if (said.text.length <= maxChars || !now) return { text: said.text.slice(0, maxChars), whole: said.whole };
  const elements = [...now.elements];
  let text = indexText({ ...now, elements, cut: true });
  while (elements.length && text.length > maxChars) {
    elements.splice(Math.floor(elements.length * 0.9));
    text = indexText({ ...now, elements, cut: true });
  }
  return { text: text.length <= maxChars ? text : "The screen says more than one event may carry; a look shows it.", whole: true };
}
