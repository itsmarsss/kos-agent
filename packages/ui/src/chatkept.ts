import { KeptWords, type LeftWords } from "@kos/kit";

import { api } from "./api.js";
import { pause } from "./reach.js";

/** The KOS this page is with, as its status names it: another at the same address is not given what was written to this one. */
let kos: string | undefined;

/** What KOS may not have of the owner's words, kept in this browser until they are sent or cleared, or the owner signs out. */
export const chatKept = new KeptWords("kos.unsent", () => kos);

/** What pages closed since left for the KOS this one is with, asked for once KOS has said which it is. */
export async function leftHere(): Promise<LeftWords> {
  for (;;) {
    try {
      const { id } = await api.status();
      kos = id;
      chatKept.only(id === undefined ? [] : [{ id }]);
      return await chatKept.left();
    } catch {
      await pause();
    }
  }
}
