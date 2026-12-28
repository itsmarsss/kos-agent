/**
 * The KOS this Chrome is paired with, in the order they were paired.
 *
 * Several, as KOS for Mac pairs a Mac with several: one KOS at home and one
 * at work, each its own line, its own trust and its own consent. Pairing
 * again with a KOS already here replaces that pairing rather than adding a
 * second line to the same KOS.
 */

import { readDashboardTheme, readDrawing, type DashboardTheme, type FaceDrawing } from "@kos/shared";

import { kosAddress } from "./address.js";

export interface Paired {
  url: string;
  /** This Chrome's device id in that KOS. */
  device: string;
  hostKey: string;
  /** What this Chrome is called there. */
  name: string;
  /** The device ids this Chrome had in it before it was paired again: what it wrote for the KOS is under them. */
  was?: string[];
  /** That KOS's face, as it last sent it. */
  face?: FaceDrawing;
  /** That KOS's dashboard theme and the palette it was drawn in, as it last sent them. */
  theme?: DashboardTheme;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function isPaired(v: unknown): v is Paired {
  return isRecord(v) && typeof v["url"] === "string" && typeof v["device"] === "string" && typeof v["hostKey"] === "string" && typeof v["name"] === "string";
}

/** The KOS a pairing is with, one address however it was typed. */
export function kosOf(p: Pick<Paired, "url">): string {
  try {
    return new URL(p.url).origin;
  } catch {
    return p.url;
  }
}

/** A stored pairing with its face and theme read, or without either that does not read. */
function withLook(p: Paired): Paired {
  const { face: keptFace, theme: keptTheme, was: keptWas, ...rest } = p;
  const was = Array.isArray(keptWas) ? keptWas.filter((id) => typeof id === "string") : [];
  const face = readDrawing(keptFace);
  const theme = readDashboardTheme(keptTheme);
  return { ...rest, ...(was.length ? { was } : {}), ...(face ? { face } : {}), ...(theme ? { theme } : {}) };
}

/** The pairings stored: the list, or the one pairing an older version kept. */
export function readPairings(list: unknown, one: unknown): Paired[] {
  if (Array.isArray(list)) return list.filter(isPaired).map(withLook);
  return isPaired(one) ? [withLook(one)] : [];
}

/** The pairings `next` takes the place of: the same KOS, or the same device id. */
export function replacedBy(next: Paired, list: readonly Paired[]): Paired[] {
  return list.filter((p) => kosOf(p) === kosOf(next) || p.device === next.device);
}

const WAS_MAX = 10;
/** Those of `replaced` that are the same KOS as `next`, by its key: another key at the same address is another KOS, or whatever answers there. */
const sameKos = (next: Paired, replaced: readonly Paired[]): Paired[] => replaced.filter((p) => p.hostKey !== "" && p.hostKey === next.hostKey);

/** `next` with the ids it had, where it takes the place of the same KOS: the owner's words for it are its own still. */
export function withWas(next: Paired, replaced: readonly Paired[]): Paired {
  const was = sameKos(next, replaced).flatMap((p) => [...(p.was ?? []), p.device]).filter((id) => id !== next.device);
  return was.length ? { ...next, was: [...new Set(was)].slice(-WAS_MAX) } : next;
}

/**
 * Whether sessions through `next` ask here first, by what the owner chose
 * (`asks`, by device id) for the pairings it replaces: only for one with the
 * same host key. Another key, at the same address too, is another KOS, or
 * whatever answers there, and stands as a first pairing does (`first`).
 */
export function asksAfter(next: Paired, replaced: readonly Paired[], asks: (device: string) => boolean, first = true): boolean {
  const same = sameKos(next, replaced);
  return same.length ? same.some((p) => asks(p.device)) : first;
}

/** `list` with `next` in it: in place of the pairing it replaces, else after the rest. */
export function adding(next: Paired, list: readonly Paired[]): Paired[] {
  const old = new Set(replacedBy(next, list).map((p) => p.device));
  const at = list.findIndex((p) => old.has(p.device));
  if (at < 0) return [...list, next];
  return list.flatMap((p, i) => (i === at ? [next] : old.has(p.device) ? [] : [p]));
}

/** The pairing `device` as it would be at an address the owner typed, itself otherwise: refused where it would be no move. */
export function movedTo(device: string, address: string, list: readonly Paired[]): Paired {
  const old = list.find((p) => p.device === device);
  if (!old) throw new Error("That KOS is not paired here any more.");
  const moved = { ...old, url: kosAddress(address) };
  if (kosOf(moved) === kosOf(old)) throw new Error("That is its address now.");
  if (list.some((p) => kosOf(p) === kosOf(moved))) throw new Error("Another pairing here has that address.");
  return moved;
}

export function removing(device: string, list: readonly Paired[]): Paired[] {
  return list.filter((p) => p.device !== device);
}

/**
 * The KOS the toolbar, the pages and the bar speak of, as KOS for Mac picks
 * the one its window does: the one at work, else the first that is on, else
 * the first paired.
 */
export function shownOf(list: readonly Paired[], atWork: string | undefined, isOn: (device: string) => boolean): Paired | undefined {
  if (atWork !== undefined) return list.find((p) => p.device === atWork);
  return list.find((p) => isOn(p.device)) ?? list[0];
}
