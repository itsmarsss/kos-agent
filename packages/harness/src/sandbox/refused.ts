/**
 * What a program held by the sandbox says it was refused, from its own
 * words: Landlock tells KOS nothing, and "exited with code 1" tells the
 * owner nothing.
 */

const DENIED = /permission denied|EACCES|EPERM|operation not permitted/i;
/** The launcher's own line, when the sandbox itself could not be set up (landlock.ts). */
const NOT_RUN = /^KOS: (not run, .*)$/;
const KEPT = 8_000;

/** The path a line of refusal names: quoted, as Node and Python do, or bare, as a shell does. */
function pathIn(line: string): string | undefined {
  return (/['"`](\/[^'"`]+)['"`]/.exec(line) ?? /(\/[^\s:,'"`]+)(?=:? (?:Permission denied|Operation not permitted))/i.exec(line))?.[1];
}

/** Hears a program's stderr as it comes, a bounded tail of it. */
export class Refusals {
  private text = "";

  hear(chunk: Buffer | string): void {
    this.text = (this.text + chunk.toString()).slice(-KEPT);
  }

  /** What it was refused, for the owner; nothing when it named no refusal. */
  said(): string | undefined {
    const lines = this.text.split("\n");
    const failed = lines.map((line) => NOT_RUN.exec(line)?.[1]).find(Boolean);
    if (failed) return failed;
    const denied = lines.filter((line) => DENIED.test(line));
    if (!denied.length) return undefined;
    const paths = [...new Set(denied.flatMap((line) => pathIn(line) ?? []))].slice(0, 3);
    return `KOS's sandbox refused it ${paths.join(", ") || "something it does not name"}`;
  }
}
