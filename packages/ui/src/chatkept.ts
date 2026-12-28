import { KeptWords, type LeftWords } from "@kos/kit";

import { api } from "./api.js";
import { onReach, pause, reach } from "./reach.js";

/** The KOS this page is with, as its status names it: another at the same address is not given what was written to this one. */
let kos: string | undefined;

/** What KOS may not have of the owner's words, kept in this browser until they are sent or cleared, or the owner signs out. */
export const chatKept = new KeptWords("kos.unsent", () => kos);

/** What pages closed since left for the KOS this one is with, asked for once KOS has said which it is. */
export async function leftHere(): Promise<LeftWords> {
  await whose();
  return chatKept.left();
}

/** Asks KOS which it is, until it says: what is kept for another goes, and a page of another's starts over, its thread with it. */
async function whose(): Promise<void> {
  for (let time = 0; ; time++) {
    try {
      const { id } = await api.status();
      const other = kos !== undefined && kos !== id;
      kos = id;
      if (other) setTimeout(() => location.reload());
      return void chatKept.only(id === undefined ? [] : [{ id }]);
    } catch {
      await pause(time);
    }
  }
}

// Back after an outage, another KOS may answer here.
let out = false;
onReach(() => {
  const { down } = reach();
  if (out && !down) void whose();
  out = down;
});
