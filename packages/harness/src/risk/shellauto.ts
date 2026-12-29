import { asksFor, done, type Place, type Verdict } from "./argv.js";
import { READERS } from "./readers.js";
import { callsOf, hasVariable, inWorkspace, shown, upToVaries, varies, type Call } from "./shellwords.js";
import { heldWrite } from "../sandbox/topkept.js";
import { quotedIn } from "./words.js";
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
  if (name.includes("/")) return `runs ${quotedIn(shown(name))}, a program by its path`;
  return Object.hasOwn(PROGRAMS, name) ? done(name, PROGRAMS[name]!, args, place) : asksFor(shown(name));
}

/** Why a path is not one a line may make or write, whatever is there: only the shell knows it, it is outside the workspace, or it is held by its name or where its links lead. */
function nameBeyond(path: string, { cwd, leads }: Place, does: "makes" | "may write over" | "adds to"): string | false {
  if (varies(path)) return `${does} ${quotedIn(shown(path))}, a name only the shell knows`;
  if (!inWorkspace(path)) return `writes ${quotedIn(shown(path))}, outside the workspace`;
  const at = rootPath(path, cwd);
  const to = leads(at);
  const why = to === undefined ? "a place KOS can't tell" : (heldWrite(at) ?? heldWrite(to));
  return why !== undefined && `writes ${quotedIn(shown(path))}, ${why}`;
}

/** Why a write to `path` is beyond Auto, or false. */
function writeBeyond(path: string, place: Place, does: "overwrites" | "adds to"): string | false {
  return nameBeyond(path, place, does === "adds to" ? does : "may write over") || (place.file(rootPath(path, place.cwd)) && `${does} ${quotedIn(shown(path))}`);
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
 * one as well. `leads` says where a path's links lead, itself where not given.
 */
export function shellBeyondAuto(line: string, file: (path: string) => boolean, cwd = ".", folder = file, leads: Place["leads"] = (path) => path): string | false {
  const calls = callsOf(line);
  if (typeof calls === "string") return `${calls}, which hides what runs`;
  const place = { file, folder, cwd, leads };
  let writing = 0;
  for (const call of calls) {
    const targets = call.redirects.filter((r) => r.does !== "reads" && !["/dev/null", "/dev/stdout", "/dev/stderr"].includes(r.target));
    for (const { target, does } of targets) {
      const beyond = writeBeyond(target, place, does === "changes" ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    const verdict = judge(call, place);
    if (typeof verdict === "string") return verdict;
    const { writes = [], adds = [], removes = [], makes = [] } = verdict;
    for (const path of [...writes, ...adds]) {
      const beyond = writeBeyond(path, place, adds.includes(path) ? "adds to" : "overwrites");
      if (beyond) return beyond;
    }
    for (const path of makes) {
      // mkdir out/{a,b} is daily work: where no name in a group or a glob starts with a dot, it is judged by what stands before it.
      const plain = varies(path) && !hasVariable(path) && !/(?:^|[/{,}])\./.test(shown(path));
      const beyond = nameBeyond(plain ? upToVaries(path) : path, place, "makes");
      if (beyond) return beyond;
    }
    const gone = removes.find((path) => file(rootPath(path, cwd)) || folder(rootPath(path, cwd)));
    if (gone !== undefined) return `moves away ${quotedIn(shown(gone))}`;
    if (targets.length || writes.length || adds.length) writing++;
  }
  return writing > 1 && calls.some(placesLinks) ? "may write through a link it places" : false;
}
