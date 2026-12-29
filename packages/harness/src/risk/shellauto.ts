import { asksFor, done, needsNetwork, type Place, type Verdict } from "./argv.js";
import { READERS } from "./readers.js";
import { callsOf, homeRest, inWorkspace, shown, varies, type Call } from "./shellwords.js";
import { foldName } from "../kernel/files.js";
import { rootPath, SAFE_ASSIGNMENTS, SAME_AGAIN, WORKERS } from "./workers.js";

/**
 * Which shell lines a chat's Auto may run unasked: an allow-list, not a
 * deny-list. A line is covered only when it can be surely read
 * (shellwords.ts) and every program in it is one that reads, or builds and
 * tests inside the workspace, called in a way that stays so and that
 * neither changes nor removes a file that is there. Anything else asks,
 * whatever the chat is set to: a deny-list is a list of the bypasses not
 * yet found.
 */

/** Every program Auto knows. Not cd: what comes after it would be judged from the wrong folder. */
const PROGRAMS = { ...READERS, ...WORKERS };

/** Why one call is beyond Auto, or what it does. */
function judge(call: Call, place: Place): Verdict {
  let words = call.words;
  // An assignment before the program changes its environment, and some (GIT_CONFIG_*, PATH, LD_PRELOAD) change what runs: only a few harmless ones are covered.
  for (let set; (set = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[0] ?? "")); words = words.slice(1)) {
    // make reads its environment as variables, so a value is held to what is the same again; a * is DEBUG's.
    if (!SAFE_ASSIGNMENTS.test(set[1]!) || !SAME_AGAIN.test(shown(set[2]!).replaceAll("*", ""))) return `sets ${set[1]}, which a chat's Auto does not set unasked`;
  }
  const [name, ...args] = words;
  if (name === undefined) return {};
  // A program named by its path is not the one on the list, whatever it is called.
  if (name.includes("/")) return `runs ${shown(name)}, a program by its path`;
  return Object.hasOwn(PROGRAMS, name) ? done(name, PROGRAMS[name]!, args, place) : asksFor(shown(name));
}

/** Why a write to `path` is beyond Auto, or false. */
function writeBeyond(path: string, { file, cwd }: Place, does: "overwrites" | "adds to"): string | false {
  if (varies(path)) return `writes ${shown(path)}, a name only the shell knows`;
  if (!inWorkspace(path)) return `writes ${shown(path)}, outside the workspace`;
  // git's own folder holds config and hooks git runs: a line that writes there changes what runs next.
  if ((homeRest(path) ?? path).split("/").some((part) => foldName(part) === ".git")) return `writes ${shown(path)}, inside git's own folder`;
  return file(rootPath(path, cwd)) && `${does} ${shown(path)}`;
}

/** Whether a call puts a link where another write on the line would go through it. */
const placesLinks = ({ words }: Call): boolean => words.includes("mv") || words.includes("cp") && words.some((w) => /^-[A-Za-z]*[rRaP]/.test(w) || w === "--recursive" || w === "--archive");

/**
 * Why a shell line is beyond a chat's Auto, or false: it cannot be surely
 * read, it runs a program not on the list or one in a way that runs code,
 * deletes or reaches the network, or it writes outside the workspace or
 * changes, replaces or moves away what is there. `file` and `folder` say
 * what is there now outside scratch, given the path from the workspace
 * root; `cwd` is where the line runs, from the root; ~ and $HOME are the
 * root, the child's home. A `folder` not given takes all that is there for
 * one as well. With `online`, for a yes kept for the program, a call that
 * only reads from the network is not beyond it.
 */
export function shellBeyondAuto(line: string, file: (path: string) => boolean, cwd = ".", folder = file, online = false): string | false {
  const calls = callsOf(line);
  if (typeof calls === "string") return `${calls}, which hides what runs`;
  const place = { file, folder, cwd };
  let writing = 0;
  for (const call of calls) {
    const targets = call.redirects.filter((r) => r.does !== "reads" && !["/dev/null", "/dev/stdout", "/dev/stderr"].includes(r.target));
    for (const { target, does } of targets) {
      const beyond = writeBeyond(target, place, does === "changes" ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    const verdict = judge(call, place);
    if (typeof verdict === "string") return verdict;
    if (verdict.online && !online) return needsNetwork(call.words.slice(0, 2).map(shown).join(" "));
    const { writes = [], adds = [], removes = [] } = verdict;
    for (const path of [...writes, ...adds]) {
      const beyond = writeBeyond(path, place, adds.includes(path) ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    const gone = removes.find((path) => file(rootPath(path, cwd)) || folder(rootPath(path, cwd)));
    if (gone !== undefined) return `moves away ${shown(gone)}`;
    if (targets.length || writes.length || adds.length) writing++;
  }
  return writing > 1 && calls.some(placesLinks) ? "writes beside a copy or a move that may place a link" : false;
}
