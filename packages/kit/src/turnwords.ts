import { clockWords } from "@kos/shared";

const SAID: Record<"you" | "kos" | "system", { said: string; thing: string }> = {
  you: { said: "You said", thing: "your message" },
  kos: { said: "KOS said", thing: "KOS's reply" },
  system: { said: "Note", thing: "the note" },
};

/**
 * Who said a message and when, as a screen reader hears it ("KOS said,
 * 6:52 PM"), and what its menu acts on ("KOS's reply, 6:52 PM"), so a
 * list of buttons is not a column of More, More, More. One that is files alone goes by their names.
 */
export function turnWords(role: "you" | "kos" | "system", at?: number, text = "", files: readonly { name: string }[] = []): { label: string; of: string } {
  const when = at ? `, ${clockWords(at)}` : "";
  const start = excerpt(text || files.map((f) => f.name).join(", "));
  return { label: `${SAID[role].said}${when}`, of: `${SAID[role].thing}${start ? ` “${start}”` : ""}${when}` };
}

/** A message's first words, plain, for telling its menu from the next message's said in the same minute. */
export function excerpt(text: string, most = 32): string {
  const plain = text.replace(/[`*_#>[\]()]/g, "").replace(/\s+/g, " ").trim();
  if (plain.length <= most) return plain;
  const cut = plain.slice(0, most);
  return `${cut.slice(0, cut.lastIndexOf(" ") > most / 2 ? cut.lastIndexOf(" ") : most)}…`;
}
