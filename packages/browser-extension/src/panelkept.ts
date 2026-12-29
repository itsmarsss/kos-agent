import { KeptWords } from "@kos/kit";

import type { KosState } from "./worker.js";

/** The box of a chat, by its KOS and the chat: "id/" is that KOS's with no chat made or shown yet, and "" the one before any KOS is known. */
export const boxOf = (kos: string | null, chat: string | null): string => (kos ? `${kos}/${chat ?? ""}` : "");
/** A box's KOS and chat; none of either it does not name. */
export function boxParts(box: string): { kos: string | null; chat: string | null } {
  const at = box.indexOf("/");
  return { kos: box.slice(0, Math.max(at, 0)) || null, chat: box.slice(at + 1) || null };
}

/** Words KOS may not have, and boxes with words given back, kept in this Chrome until they are sent or cleared, or their KOS is unpaired; a chat goes by its box's name. */
export const panelKept = new KeptWords("kos.unsent", (box) => boxParts(box).kos ?? undefined);

/** Only what is for the KOS this Chrome is paired with stays, whichever of its pages is open; one paired again has its own under its new id. The boxes that moved. */
export const keepWords = (kos: readonly KosState[]): [from: string, to: string][] => panelKept.only(kos.filter((k) => k.link !== "unpaired").map(({ id, was = [] }) => ({ id, was })));
