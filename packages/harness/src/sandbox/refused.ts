import { resolve } from "node:path";

/**
 * What a program held by the sandbox says it was refused, in its own
 * words: Landlock tells KOS nothing, and "exited with code 1" tells the
 * owner nothing.
 */

const DENIED = /permission denied|EACCES|EPERM|operation not permitted/i;
/** What the launcher ends with when the sandbox could not be set up, and its line then (landlock.ts, jailrun.ts): the program's own words but for that code. */
const NOT_RUN_CODE = 126;
const NOT_RUN = /^(?:KOS: (?=not run, )|kos jail: )(.*)$/;
const KEPT = 8_000;
/** Most of its words told of. */
const LONGEST = 300;

/** The path a line of refusal names: quoted after the words, as Node and Python do, or bare before them, as a shell does. */
function pathIn(line: string): string | undefined {
  return (/(?:denied|permitted)\b[^'"`]*['"`]([^'"`]+)['"`]/i.exec(line) ?? /(\/[^\s:,'"`]+)(?=:? (?:Permission denied|Operation not permitted))/i.exec(line))?.[1];
}

/** Hears a program's stderr as it comes, a bounded tail of it. */
export class Refusals {
  private text = "";

  /** `cwd`: where it runs, which a path it names may be from. */
  constructor(private readonly cwd: string) {}

  hear(chunk: Buffer | string): void {
    this.text = (this.text + chunk.toString()).slice(-KEPT);
  }

  /** The paths its lines of refusal name, as it wrote them. */
  paths(): string[] {
    return [...new Set(this.text.split("\n").filter((line) => DENIED.test(line)).flatMap((line) => pathIn(line) ?? []))];
  }

  /** Whether it says it was refused anything. */
  any(): boolean {
    return DENIED.test(this.text);
  }

  /** Why KOS's launcher did not run it, given what it ended with. */
  notRun(code: number | null): string | undefined {
    return code === NOT_RUN_CODE ? this.text.split("\n").map((line) => NOT_RUN.exec(line)?.[1]).find(Boolean)?.slice(0, LONGEST) : undefined;
  }

  /** What it says it was refused, for the owner, given what it ended with; nothing when it named no refusal. */
  said(code: number | null): string | undefined {
    const failed = this.notRun(code);
    if (failed) return failed;
    const denied = this.text.split("\n").filter((line) => DENIED.test(line));
    if (!denied.length) return undefined;
    const paths = [...new Set(this.paths().map((path) => resolve(this.cwd, path)))].slice(0, 3);
    return `it says it was refused ${paths.join(", ").slice(0, LONGEST) || "something it does not name"}`;
  }
}
