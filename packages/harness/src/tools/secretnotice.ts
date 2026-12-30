import { caller } from "../kernel/caller.js";
import { type KosNotice, notice, type NoticeFact, places } from "../ops/notice.js";
import type { SecretMeta } from "../secrets/vault.js";

type Named = Pick<SecretMeta, "label" | "handle">;

/** What the owner is told of a secret's use that went wrong, opening the chat it happened in. */
export function secretNotice(meta: Named, title: string, facts: NoticeFact[]): KosNotice {
  const chat = caller.getStore();
  return notice({ title, tone: "needs-you", facts: [{ name: "Secret", value: `${meta.label} (${meta.handle})` }, ...facts], open: chat ? places.chat(chat) : places.secrets() });
}

/** A secret refused again and again in one turn: `last` is why, in KOS's words. */
export const refusedNotice = (meta: Named, times: number, last: string, on?: string): KosNotice =>
  secretNotice(meta, `Secret refused ${times} times`, [...(on ? [{ name: "On", value: on }] : []), { name: "Last", value: last, long: true, outside: true }]);
