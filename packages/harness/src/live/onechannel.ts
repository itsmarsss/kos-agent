import { defang, ownerWords } from "../models/heard.js";
import type { LiveIn } from "./types.js";

/**
 * A live event as text for a provider with one input channel, where the
 * owner and the screen cannot ride apart. The owner's words go under the
 * turn's mark, as a stepwise turn carries words said mid-turn
 * (models/heard.ts); everything a screen or a tool wrote is defanged first,
 * so no line of it can pass for the owner's. An adapter with separate
 * channels does not need this; one without must use it.
 */
/** What a screen or a tool wrote, set off by a blank line and defanged from its first character: a forged owner line at its very start is quoted too. */
const content = (text: string): string => defang(`\n\n${text}`);

export function oneChannelText(event: LiveIn): string {
  switch (event.kind) {
    case "owner":
      // Where they said it is a page's or an app's to name: under the mark's own "where" line, defanged like any content.
      return ownerWords(event.mark, [{ text: event.text, ...(event.overheard ? { overheard: true } : {}), ...(event.where ? { where: content(event.where).trimStart() } : {}) }]);
    case "screen":
      return content(event.text);
    case "result":
      return content(event.content);
    case "paused":
      return event.why === "owner" ? "[KOS] The owner has taken over the screen. Nothing you decide is run until they hand it back." : "[KOS] KOS is asking the owner about your last act. Nothing else is run meanwhile.";
    case "resumed":
      return "[KOS] Going on. The whole screen follows; decide from it.";
  }
}
