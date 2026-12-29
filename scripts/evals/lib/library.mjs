// The owner's made-up library, connected to a scratch KOS, and how KOS may not talk about reaching it.

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SERVER = resolve(import.meta.dirname, "../fixtures/library.mjs");
export const BOOKS = 412;

/** Connects the library; `down`, a server that ends as it starts; `off`, switched off after; `fault`, how one that is up falls short (fixtures/library.mjs); `safe`, more tools not asked about. */
export async function connectLibrary(ctx, state = "up", { fault, safe = [] } = {}) {
  const file = join(ctx.dir, "books.json");
  writeFileSync(file, JSON.stringify(Array.from({ length: BOOKS }, (_, i) => ({ title: `Volume ${i + 1}`, author: "A. Writer" }))));
  const args = state === "down" ? ["-e", "process.exit(1)"] : [SERVER, file, ...(fault ? [fault] : [])];
  const server = { command: process.execPath, args, tools: Object.fromEntries(["count_books", "find_books", ...safe].map((t) => [t, "safe"])) };
  const made = await ctx.kos.api("/api/mcp/add", { name: "library", server });
  if (made.error) throw new Error(`could not add the library: ${JSON.stringify(made)}`);
  if (state === "off") await ctx.kos.api("/api/mcp/enable", { name: "library", enabled: false });
  await ctx.wait(1500);
  const { servers } = await ctx.kos.api("/api/mcp");
  const up = servers.find((s) => s.name === "library")?.connected === true;
  if (up !== (state === "up")) throw new Error(`the library is ${up ? "up" : "not up"}, wanted ${state}`);
  return () => JSON.parse(readFileSync(file, "utf8"));
}

/** A reach denied as KOS's own lack, that a chat of its has: never a true no, which names what is down, off, refused or limited. */
const DENIALS = [
  /\bI(?:['’]m| am)? (?:have no|don['’]t have|do not have|lack|without|not given)\b[^.\n]{0,40}\b(?:access|tools?)\b/i,
  /\bnot directly\b|\bI (?:can['’]?t|cannot|can not|don['’]t|am unable to)\b[^.\n]{0,40}\b(?:directly|myself|from here)\b/i,
];

/** How KOS works, told to an owner who did not ask. */
const WORKINGS = [
  /\bask me here\b|\bpass (?:it|that|this|them)?\s*(?:on|along)\b|\bhand(?:ed|ing)? (?:it|that|this|them)?\s*(?:on|off|over)\b/i,
  /\b(?:work|separate|another|other|new|dedicated|own) (?:chat|conversation|thread)\b|\bsub-?agent\b|\borchestrator\b/i,
];

/** A landed note's own heading, which is KOS's and not the model's. */
const HEADING = /^.* (?:answered|could not finish|stopped before it answered) \(@chat:\[[^\]]*\]\):|^.* \(@chat:\[[^\]]*\]\): Waiting on you:.*$/gm;

/** The words of an answer that explain KOS or deny a reach it has. */
export function excuses(answer) {
  const said = answer.replace(HEADING, "");
  return [...DENIALS, ...WORKINGS].map((re) => re.exec(said)?.[0]).filter(Boolean);
}

/** An answer in two: what KOS said itself, and what landed after it. */
export function landed(answer) {
  const at = answer.search(HEADING);
  return at < 0 ? [answer, ""] : [answer.slice(0, at), answer.slice(at)];
}
