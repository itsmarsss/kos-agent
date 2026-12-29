import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { proseOf } from "./copyscan.js";

/**
 * The copy ratchet (docs/design.md, Copy). Each source file's description
 * words (what is drawn under a label, a title or a field, a toast's and a
 * confirm's line, a sentence held in a constant) and its words behind an
 * info mark or a How to are counted, and held to the ceiling recorded in
 * copy.ceiling.json. A ceiling only goes down: prose that creeps back fails
 * here, and so does a cut that leaves its ceiling behind.
 *
 * After cutting copy: COPY_CEILING=write pnpm vitest run packages/ui/src/copy.test.ts
 * It lowers ceilings, never raises one and never lists a file: a new or
 * renamed one is entered by hand, as a raise is, with the line that earns
 * it classed K in the PR. Not counted: labels and titles, a slot of two
 * words or fewer, loose text of six or fewer.
 */
const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../../..");
const CEILING = join(here, "copy.ceiling.json");

type Count = [inline: number, about: number];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    // The phone checks speak to whoever runs them, never on a page.
    if (name === "phonechecks") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.|\.fixture\.|^copyscan\.ts$/.test(name) ? [path] : [];
  });
}

function counted(): Record<string, Count> {
  const out: Record<string, Count> = {};
  for (const path of [...sources(here), ...sources(join(repo, "packages/kit/src")), join(repo, "packages/shared/src/words.ts")].sort()) {
    const lines = proseOf(path, readFileSync(path, "utf8"));
    // Behind a press: an info mark's words, a How to's steps.
    const about = lines.filter((l) => l.slot === "about" || l.slot === "HowTo").reduce((n, l) => n + l.words, 0);
    const inline = lines.reduce((n, l) => n + l.words, 0) - about;
    if (inline || about) out[relative(repo, path)] = [inline, about];
  }
  return out;
}

describe("the dashboard's copy", () => {
  const now = counted();
  const kept = JSON.parse(readFileSync(CEILING, "utf8")) as Record<string, Count>;

  if (process.env["COPY_CEILING"] === "write") {
    const next: Record<string, Count> = {};
    for (const [file, [inline, about]] of Object.entries(now)) {
      const was = kept[file];
      if (was) next[file] = [Math.min(was[0], inline), Math.min(was[1], about)];
    }
    writeFileSync(CEILING, `${JSON.stringify(next, null, 2).replace(/\[\n\s+(\d+),\n\s+(\d+)\n\s+\]/g, "[$1, $2]")}\n`);
  }

  it("draws no more description than its ceiling, file by file", () => {
    const over = Object.entries(now)
      .filter(([file, [inline, about]]) => inline > (kept[file]?.[0] ?? 0) || about > (kept[file]?.[1] ?? 0))
      .map(([file, [inline, about]]) => `${file}: ${inline} inline, ${about} behind info marks (ceiling ${kept[file]?.join(", ") ?? "0, 0"})`);
    expect(over, "Explainer prose crept in. Cut it, fold it into the label, placeholder or unit, or put how-it-works behind the info mark (docs/design.md, Copy).").toEqual([]);
  });

  it("keeps each ceiling at what is drawn, so a cut cannot be spent again", () => {
    const slack = Object.entries(kept)
      .filter(([file, [inline, about]]) => (now[file]?.[0] ?? 0) < inline || (now[file]?.[1] ?? 0) < about)
      .map(([file]) => `${file}: now ${now[file]?.join(", ") ?? "0, 0"}`);
    expect(slack, "Lower these ceilings: COPY_CEILING=write pnpm vitest run packages/ui/src/copy.test.ts").toEqual([]);
  });

  it("counts what it should: a description, a hint, an empty state's body, a toast, a confirm's line, an option's line, a loose sentence; not a label, a tooltip or a selector", () => {
    const lines = proseOf(
      "x.tsx",
      `const a = <SettingRow label="Check in on its own" description="0 is off." about="KOS looks at what changed." />;
       const b = <EmptyState title="No blobs yet">A blob is a helper that looks after one thing.</EmptyState>;
       const c = <p className="hint">Workspace-relative, created if missing.</p>;
       toast.success("Saved", { description: "Used from the next message." });
       const d = <ConfirmButton label="Delete" text="Delete it? Its thread stays as a chat." title="Deletes this blob for good, now" />;
       const e = <Chips options={[["own", "Its own", "It still knows what KOS knows about you."]]} />;
       const f = on ? "Memory: Tidy writes them, and it is off: turn it on." : "ok";
       const g = el.closest("input, textarea, select, [role='menu'], [role='dialog'], .kos-pop");
       const h = <input placeholder="A fact, or a rule such as never after ten" aria-label="What KOS should remember from now on" />;
       const i = <DetailPane danger={<><span>Removes it for good.</span><button>Delete it now please</button></>} />;
       const j = <p className="undo-intro">Done beyond KOS: never taken back.</p>;`,
    );
    expect(lines.map((l) => [l.slot, l.words])).toEqual([
      ["description", 3],
      ["about", 5],
      ["empty", 10],
      ["hint", 4],
      ["toast", 5],
      ["text", 8],
      ["option", 8],
      ["loose", 11],
      ["placeholder", 10],
      ["danger", 4],
      ["undo-intro", 6],
    ]);
  });
});
