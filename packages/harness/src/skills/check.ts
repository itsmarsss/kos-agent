import { readFileSync } from "node:fs";

import { HELD_IN_PART, UNHELD } from "@kos/shared";

import { CheckSaid, FINDING_MAX, type CheckAnswer, type CheckState } from "../cron/check.js";
import type { CommandWall } from "../sandbox/landlock.js";
import { runSandbox, type SandboxResult } from "../sandbox/runner.js";
import type { Db } from "../store/db.js";
import type { Workspace } from "../store/workspace.js";
import { readCode } from "./code.js";
import type { KeptSkills } from "./kept.js";
import { MANIFEST_FILE, skillFiles, type SkillRecord } from "./manifest.js";
import { tablesFor } from "./tables.js";

/** Longest reading KOS keeps for a check, as JSON. */
const SEEN_MAX = 64_000;
/** As much of what a failed check wrote as its run says. */
const SAID_MAX = 400;

/** How a check is written, as the tools tell the model. */
export const CHECK_HOW =
  "It reads its last reading, JSON or null the first time, from the file process.env.KOS_CHECK names, looks, and prints one line of JSON last: " +
  '{"news": what changed in words, or null for nothing new, "seen": the reading to compare with next time (ids or hashes, under 64 KB)}. ' +
  "It has the network and process.env.KOS_DB (the project tables its code names). Of files it reads its own folder's alone, none of the workspace's, and it writes nothing: KOS keeps the reading. " +
  "Compare only what matters, never a clock or a counter, and let it fail (throw) when it cannot read what it looks at or finds it in another shape: a failed check is told, a wrong null is not.";

/** Longest script a card carries: the owner reads all of it before a yes. */
const SCRIPT_MAX = 40_000;

/** Every word of a script skill, its helpers under their names, for the owner to read. Throws for one no card can carry. */
export function skillText(ws: Workspace, skill: SkillRecord): string {
  const files = skillFiles(ws, skill.dir).filter((file) => file !== `${skill.dir}/${MANIFEST_FILE}`);
  const texts = files.map((file) => ({ name: file.slice(skill.dir.length + 1), text: readFileSync(ws.resolve(file), "utf8") }));
  const size = texts.reduce((n, { text }) => n + text.length, 0);
  if (size > SCRIPT_MAX || texts.some(({ text }) => text.includes("\0"))) {
    throw new Error(`${skill.manifest.name} is too much to read on a card: a check is a small script of its own, with no packages, under ${SCRIPT_MAX.toLocaleString("en-US")} characters`);
  }
  if (texts.length === 1) return texts[0]!.text;
  // The one that runs first, and said to be.
  const { entry } = skill.manifest;
  return [...texts.filter(({ name }) => name === entry), ...texts.filter(({ name }) => name !== entry)].map(({ name, text }) => `// ${name}${name === entry ? ": this one runs" : ""}\n${text}`).join("\n");
}

/** Words of code that reaches the network, or starts a program that could. */
const NETWORK = ["fetch", "http", "https", "http2", "net", "tls", "dgram", "dns", "websocket", "eventsource", "child_process"];

/** The project tables a script's code names, which are all a check is given, and whether it looks to use the network: read from its words, so one that hides them is not seen (docs/security.md). */
export function checkReach(ws: Workspace, db: Db, skill: SkillRecord): { tables: string[]; fetches: boolean } {
  const code = readCode(ws.resolve(skill.dir), ws.resolve(skill.file));
  return { tables: tablesFor(db, code, []).tables.flatMap((t) => (t.named ? [t.name] : [])), fetches: NETWORK.some((word) => code.words.has(word)) };
}

/** What a yes to a check gives, a short line each: what could leave first and the tables' names last, as a chat's card cuts the end. Where the container's wall holds it in part or not at all, that is said before the rest. */
export function checkGives({ tables, fetches }: ReturnType<typeof checkReach>, wall?: CommandWall): string {
  return [
    ...(wall?.leaves ? [`${HELD_IN_PART}${wall.leaves}`] : []),
    wall?.holds === "none" ? UNHELD : tables.length && fetches ? "Uses the network, could send out what it reads" : "Uses the network",
    "Runs without asking again",
    ...(tables.length && fetches ? [`Reads ${tables.join(", ")}`] : []),
  ].join("\n");
}

export interface CheckRun extends Pick<CheckState, "seen" | "tables"> {
  /** The hash its files must still have at the last moment: the ones the owner said yes to. */
  hash: string;
}

/** Run a script skill as a check and read what it said. Throws for a run that failed, or an answer that is none. */
export async function runCheck(skills: KeptSkills, skill: SkillRecord, { hash, seen, tables }: CheckRun): Promise<CheckAnswer> {
  const { jail } = skills.rules;
  return answerOf(
    await runSandbox({
      workspaceRoot: skills.ws.root,
      entry: skill.file,
      check: {
        last: JSON.stringify(seen),
        tables,
        verify: () => {
          if (skills.hashNow(skill) !== hash) throw new Error(`${skill.manifest.name} changed after it was approved`);
        },
      },
      ...(jail ? { jail } : {}),
    }),
  );
}

/** A promoted script's check, as a schedule runs it: refused when it is gone, off, or not as the owner approved it. */
export async function runKeptCheck(skills: KeptSkills, name: string, { seen, tables }: Pick<CheckState, "seen" | "tables">): Promise<CheckAnswer> {
  const skill = skills.script(name);
  skills.assertOn(skill);
  const hash = skills.hashNow(skill);
  if (hash === undefined || !skills.isPromoted(skill)) throw new Error(`${name} is not as you approved it, so it did not run`);
  const problem = skills.noRunOf(skill);
  if (problem) throw new Error(problem);
  return runCheck(skills, skill, { hash, seen, tables });
}

function answerOf(ran: Pick<SandboxResult, "ok" | "timedOut" | "exitCode" | "stdout" | "stderr">): CheckAnswer {
  if (ran.timedOut) throw new Error("it took too long");
  if (!ran.ok) {
    const why = whyOf(ran.stderr);
    throw why === undefined ? new Error(`it ended with ${ran.exitCode === null ? "an error" : `code ${ran.exitCode}`}`) : new CheckSaid(why);
  }
  const line = ran.stdout.trimEnd().split("\n").at(-1) ?? "";
  let answer: unknown;
  try {
    answer = JSON.parse(line);
  } catch {
    throw new CheckSaid(`its last line is not JSON${said(line)}`);
  }
  const { news, seen } = (typeof answer === "object" && answer !== null ? answer : {}) as { news?: unknown; seen?: unknown };
  if (news !== null && typeof news !== "string") throw new Error('its last line must be {"news": text or null, "seen": its reading}: news is missing');
  if (seen === undefined) throw new Error('its last line must be {"news": text or null, "seen": its reading}: seen is missing');
  if (JSON.stringify(seen).length > SEEN_MAX) throw new Error("its reading is over 64 KB: have it keep ids or hashes");
  const text = news?.trim() ?? "";
  return { news: text === "" ? null : text.length > FINDING_MAX ? `${text.slice(0, FINDING_MAX - CUT.length)}${CUT}` : text, seen };
}

/**
 * Why a script ended badly, from what Node wrote: the error it threw and its
 * cause, without the stack, whose paths differ from run to run. The same
 * failure then reads the same each time, and is told once.
 */
function whyOf(stderr: string): string | undefined {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  const at = lines.findIndex((line) => /^(?:Uncaught )?[\w.]*(?:Error|Exception)\b/.test(line));
  const thrown = at < 0 ? lines.at(-1) : lines[at]?.replace(/^(?:Uncaught )?Error: /, "");
  const cause = at < 0 ? undefined : /^\[cause\]: (.+)$/.exec(lines.slice(at).find((line) => line.startsWith("[cause]:")) ?? "")?.[1];
  const words = [thrown, cause && `(${cause})`].filter(Boolean).join(" ");
  return words ? words.slice(0, SAID_MAX) : undefined;
}

const CUT = "\n(cut here: there is more at the source)";

const said = (text: string): string => {
  const words = text.trim();
  return words ? `: ${words.length > SAID_MAX ? `${words.slice(0, SAID_MAX)}…` : words}` : "";
};
