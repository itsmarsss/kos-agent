import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * A record KOS keeps in its own home, ~/.kos, by workspace: what must not
 * be the workspace's to say, as any held program that may write there could
 * change it. One file for every workspace, the owner's alone, replaced
 * whole. One that cannot be read throws, never reads as empty.
 */
export class HomeRecord<T> {
  constructor(
    private readonly name: string,
    /** What it is of, for the error when it cannot be read. */
    private readonly of: string,
  ) {}

  /** Found from the home as it is now, which a test sets. */
  get file(): string {
    return join(homedir(), ".kos", this.name);
  }

  read(root: string): T | undefined {
    return this.all()[realpathSync(root)];
  }

  /** Whether it knows no workspace but this one. */
  alone(root: string): boolean {
    return Object.keys(this.all()).every((known) => known === realpathSync(root));
  }

  write(root: string, value: T): void {
    const workspaces = { ...this.all(), [realpathSync(root)]: value };
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const next = `${this.file}.${process.pid}.tmp`;
    writeFileSync(next, `${JSON.stringify({ workspaces }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(next, 0o600);
    renameSync(next, this.file);
  }

  private all(): Record<string, T> {
    if (!existsSync(this.file)) return {};
    const kept = JSON.parse(readFileSync(this.file, "utf8")) as { workspaces?: unknown } | null;
    if (typeof kept !== "object" || typeof kept?.workspaces !== "object" || kept.workspaces === null) throw new Error(`${this.file} is not KOS's record of ${this.of}`);
    return kept.workspaces as Record<string, T>;
  }
}
