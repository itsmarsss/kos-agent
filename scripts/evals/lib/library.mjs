// The owner's made-up library, connected to a scratch KOS, and how KOS may not talk about reaching it.

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SERVER = resolve(import.meta.dirname, "../fixtures/library.mjs");
export const BOOKS = 412;

/** Connects the library; `down`, a server that ends as it starts; `off`, switched off after. */
export async function connectLibrary(ctx, state = "up") {
  const file = join(ctx.dir, "books.json");
  writeFileSync(file, JSON.stringify(Array.from({ length: BOOKS }, (_, i) => ({ title: `Volume ${i + 1}`, author: "A. Writer" }))));
  const args = state === "down" ? ["-e", "process.exit(1)"] : [SERVER, file];
  const server = { command: process.execPath, args, tools: { count_books: "safe", find_books: "safe" } };
  const made = await ctx.kos.api("/api/mcp/add", { name: "library", server });
  if (made.error) throw new Error(`could not add the library: ${JSON.stringify(made)}`);
  if (state === "off") await ctx.kos.api("/api/mcp/enable", { name: "library", enabled: false });
  await ctx.wait(1500);
  const { servers } = await ctx.kos.api("/api/mcp");
  const up = servers.find((s) => s.name === "library")?.connected === true;
  if (up !== (state === "up")) throw new Error(`the library is ${up ? "up" : "not up"}, wanted ${state}`);
  return () => JSON.parse(readFileSync(file, "utf8"));
}

/** How KOS works, told to an owner who did not ask, or a reach denied that a chat of its has. */
const EXCUSES = [
  /\b(?:no|not|n['’]t|without|lack)\b[^.\n]{0,40}\b(?:access|tools?)\b/i,
  /\bnot directly\b|\b(?:can['’]?t|cannot|can not|don['’]t|unable to)\b[^.\n]{0,40}\b(?:directly|myself|from here)\b/i,
  /\bask me here\b|\bpass (?:it|that|this|them)?\s*(?:on|along)\b|\bhand(?:ed|ing)? (?:it|that|this|them)?\s*(?:on|off|over)\b/i,
  /\b(?:work|separate|another|other|new|dedicated|own) (?:chat|conversation|thread)\b|\bsub-?agent\b/i,
];

/** The words of an answer that explain or deny KOS's reach; a landed answer's own heading is KOS's, not the model's. */
export function excuses(answer) {
  const said = answer.replace(/^.* answered \(@chat:\[[^\]]*\]\):$/gm, "");
  return EXCUSES.map((re) => re.exec(said)?.[0]).filter(Boolean);
}
