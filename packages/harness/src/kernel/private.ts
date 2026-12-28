import { SECRET_VALUES } from "@kos/shared";

/**
 * Anything in a message that is nobody's business but the owner's, taken out
 * before the words become a chat's title.
 *
 * A title is shown on every surface, a shared Discord thread among them, and
 * a chat's first words are sent to the cheap route to name it, which may be
 * another provider than the turn's. A key or an address is never what a chat
 * is about, so neither the placeholder, the model's prompt nor a fallback
 * title carries one.
 */
const PRIVATE: readonly RegExp[] = [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ...SECRET_VALUES];

export function withoutPrivate(text: string): string {
  return PRIVATE.reduce((out, pattern) => out.replace(pattern, " "), text).replace(/[ \t]+/g, " ").trim();
}
