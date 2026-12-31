import { createContext, useContext, type ReactElement } from "react";

import { chatAge, clockWords, momentWords, timeCard, timeWords } from "@kos/shared";

import { TimeCard } from "./ChatTime.js";
import { Tooltip } from "./Tooltip.js";

/** The words a moment is said in: how long ago or off, a chat's age, the moment, or the clock time alone. */
const SAY = { ago: timeWords, age: chatAge, moment: momentWords, clock: (at: number) => clockWords(at) } as const;

/** Whether a time said here stands at the end of a phone's row, where it is an age alone: the room is the name's. `Row` says so for its `time`; a phone's list of its own rows (the Overview's) says it for itself. */
export const ShortTimes = createContext(false);

/**
 * A moment as a list says it: how long ago or how far off, in the one short
 * vocabulary (`timeWords`: "5m ago", "in 3h"); with `say`, how old a chat is
 * in the list of them ("5m", `chatAge`), the moment
 * ("Tomorrow 8:00 AM", `momentWords`) or, in a list grouped by day, the
 * clock time alone ("4:09 PM", `clockWords`). Hovered or focused, it opens
 * the one time card a chat's times open: the date in full over the clock
 * time, which is also its row's description for a screen reader. The words
 * in the row never change, so nothing moves. Plain words,
 * never a link: what a row opens, its title opens. At the end of a phone's row
 * (`ShortTimes`) how long ago is an age alone, "5h", as in the chats; a screen
 * reader still hears "5h ago".
 */
export function When({ at, now, say = "ago" }: { at: number; now?: number; say?: keyof typeof SAY }): ReactElement {
  const short = useContext(ShortTimes) && say === "ago" && at <= (now ?? Date.now());
  const age = short ? chatAge(at, now) : "";
  return (
    <Tooltip tip={<TimeCard seconds={at / 1000} />} describe={timeCard(at / 1000).join(" ")}>
      <time className="when" dateTime={new Date(at).toISOString()}>
        {short ? age === "now" ? <><span className="sr-only">just </span>now</> : <>{age}<span className="sr-only"> ago</span></> : SAY[say](at, now)}
      </time>
    </Tooltip>
  );
}
