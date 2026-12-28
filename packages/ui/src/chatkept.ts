import { KeptWords, type LeftWords } from "@kos/kit";

import { api } from "./api.js";
import { onReach, pause, reach } from "./reach.js";

/** The KOS this page is with, as its status names it: another at the same address is not given what was written to this one. */
let kos: string | undefined;
/** How often a page that is to start over looks whether it may. */
const START_OVER_MS = 1_000;

/** What KOS may not have of the owner's words, kept in this browser until they are sent or cleared, or the owner signs out. */
export const chatKept = new KeptWords("kos.unsent", () => kos);

/** What pages closed since left for the KOS this one is with, asked for once KOS has said which it is. */
export async function leftHere(): Promise<LeftWords> {
  await whose();
  return chatKept.left();
}

/** The chats' page, where another KOS answers: `drop` takes the first one's messages out, and the page is not reloaded over what it is `typing`. */
export const chatHand = { typing: (): boolean => false, drop: (): void => undefined };

/** The asking under way: a later one stands for those before it. */
let asked: Promise<void> | undefined;
let asks = 0;
const whose = (): Promise<void> => (asked = ask(++asks));

/** Asks KOS which it is, until it says; an answer with no id is a proxy's or an older KOS's, and says nothing. Another id is asked for twice: what is kept for the first goes then. */
async function ask(mine: number): Promise<void> {
  let other: string | undefined;
  for (let time = 0; ; time++) {
    const id = await api.status().then((s) => s.id, () => undefined);
    if (mine !== asks) return asked;
    if (id !== undefined && (kos === undefined || id === kos || id === other)) {
      const moved = id === other;
      kos = id;
      chatKept.only([{ id }]);
      if (moved) {
        chatHand.drop();
        startOver();
      }
      return;
    }
    if (id !== undefined && id !== other) time = 0;
    other = id;
    await pause(time);
  }
}

/** The page anew, as another KOS's, once nothing is being typed in it. */
function startOver(): void {
  if (chatHand.typing()) setTimeout(startOver, START_OVER_MS);
  else location.reload();
}

// Back after an outage, another KOS may answer here.
let out = false;
onReach(() => {
  const { down } = reach();
  if (out && !down) void whose();
  out = down;
});
