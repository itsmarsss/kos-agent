import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { askView, type AskBar, type AskInput } from "./ask.js";
import { ASK_WHOLE_MAX, askWhole } from "./askwhole.js";

const AT_ROOT = { home: { folder: "" }, root: "/ws" };
const whole = (tool: string, args: Record<string, unknown>, over: Partial<AskInput> = {}): string[] | undefined => {
  const input = { tool, args, where: AT_ROOT, ...over };
  return askWhole(askView(input), args, null, input.where);
};

describe("an ask said whole in a few short lines", () => {
  it("is its act, where, and every line its card says beside it", () => {
    expect(whole("files.rm", { path: "notes/old.md" })).toEqual(["Delete notes/old.md", "In notes"]);
    expect(whole("shell.run", { command: "git push origin main", cwd: "projects/kos" }, { reason: "runs a command that may write" })).toEqual(["Run: git push origin main", "In projects/kos", "Runs a command that may write."]);
    const typed = { secret: "mill", target: "#key", intent: "Sign in" };
    expect(askWhole({ title: "Type mill into #key", place: "On your Mac", said: "Sign in" }, typed, null, AT_ROOT)).toEqual(["Type mill into #key", "On your Mac", "KOS says: “Sign in”"]);
    expect(whole("chats.list", {})).toEqual(["List conversations"]);
    // As the host keeps them, a line of JSON; one that does not read says nothing.
    const kept = askView({ tool: "chats.list", args: "{}" });
    expect(askWhole(kept, "{}", null, AT_ROOT)).toEqual(["List conversations"]);
    for (const args of ["{", "[]", ""]) expect(askWhole(kept, args, null, AT_ROOT)).toBeUndefined();
  });

  it("is nothing where any of what it would do is unsaid", () => {
    expect(whole("files.write", { path: "notes/list.md", content: "the list" })).toBeUndefined();
    expect(whole("mcp.gmail.send_email", { to: ["ana@example.com"], subject: "Friday", body: "Hi" })).toBeUndefined();
    // A server's tool has its arguments in a block.
    expect(whole("mcp.board.move", { card: "beds", from: "todo", to: "done" })).toBeUndefined();
    // Said once is not said for two.
    expect(whole("files.rm", { path: "notes/old.md", also: "notes/old.md" })).toBeUndefined();
    // A flag, a number, an empty value or one short enough to be in the words by chance says nothing of itself.
    for (const extra of [true, false, null, "", 3, "to", [], { deep: "notes" }]) expect(whole("files.rm", { path: "notes/to.md", extra })).toBeUndefined();
    // Said only in the model's own words, or as part of another word, is not said.
    expect(whole("files.rm", { path: "notes/old.md", scope: "everything", intent: "Remove everything" })).toBeUndefined();
    expect(whole("files.rm", { path: "notes/older.md", kind: "old" })).toBeUndefined();
  });

  it("is nothing where the words are cut, too many, or not as they read", () => {
    expect(whole("shell.run", { command: `echo ${"x".repeat(ASK_WHOLE_MAX)}` })).toBeUndefined();
    expect(whole("shell.run", { command: "echo hi\nrm -r notes" })).toBeUndefined();
    expect(whole("files.rm", { path: "notes/\u202Eold.md" })).toBeUndefined();
    expect(whole("files.rm", { path: "notes/old\u200B.md" })).toBeUndefined();
  });

  it("is nothing for an ask only its button approves, or one nobody judged, though its words would fit", () => {
    const act = { tool: "files.rm", args: { path: "notes/seeds.md" } };
    const view = askView(act);
    expect(askWhole(view, act.args, null, AT_ROOT)?.[0]).toContain("seeds");
    for (const category of ["money", "deletes", "secret", "sends", "permanent", "access", "other", "unknown"] satisfies AskBar["category"][]) expect(askWhole(view, act.args, { reason: "may spend money", category }, AT_ROOT)).toBeUndefined();
    expect(askWhole(view, act.args, undefined, AT_ROOT)).toBeUndefined();
    // Not a key's, but plain, as KOS says: a press on a row is a press. Never after outside text, whatever it says.
    const plain: AskBar = { reason: "the chat's Auto would have run it", category: "other", plain: true };
    expect(askWhole(view, act.args, plain, AT_ROOT)).toBeDefined();
    expect(askWhole(askView({ ...act, taint: [{ kind: "page", where: "a.example" }] }), act.args, plain, AT_ROOT)).toBeUndefined();
  });

  it("is nothing where the card warns, or has more than these words to it", () => {
    const args = { command: "docker ps" };
    expect(whole("shell.run", args)).toEqual(["Run: docker ps", "In the workspace"]);
    expect(whole("shell.run", args, { reason: "can reach Docker", fullAccess: true })).toBeUndefined();
    expect(whole("shell.run", args, { detached: "stopped" })).toBeUndefined();
    expect(whole("shell.run", args, { taint: [{ kind: "page", where: "a.example" }] })).toBeUndefined();
    expect(whole("shell.run", args, { taint: [{ kind: "page", where: "a.example" }], heldByTaint: true })).toBeUndefined();
    expect(whole("browser.act", { actions: [{ press: "Meta+S" }, { press: "Enter" }] })).toBeUndefined();
    // A head of an ask is not it, though its words would fit.
    expect(askView({ tool: "files.write", args: { path: "a.md", content: "y".repeat(150_000) } }).cut).toBe(true);
    expect(askWhole({ title: "Run: docker ps", cut: true }, args, null, AT_ROOT)).toBeUndefined();
    // A block beside the title, or whatever a card comes to have: not in these lines, so not in sight.
    const view = askView({ tool: "shell.run", args });
    expect(askWhole({ ...view, post: "docker ps" }, args, null, AT_ROOT)).toBeUndefined();
    expect(askWhole({ ...view, later: "a line nobody taught this" } as typeof view, args, null, AT_ROOT)).toBeUndefined();
  });

  it("says the folder a command runs in, and is nothing where that is not known or not as written", () => {
    const garden = { home: { folder: "projects/garden" }, root: "/ws" };
    const run = (cwd: string | undefined, where: AskInput["where"]) => whole("shell.run", { command: "git status", ...(cwd === undefined ? {} : { cwd }) }, { where });
    expect(run(undefined, garden)).toEqual(["Run: git status", "In projects/garden"]);
    expect(run("src", garden)).toEqual(["Run: git status", "In projects/garden/src"]);
    expect(run("../shop", garden)).toBeUndefined();
    expect(run(undefined, undefined)).toBeUndefined();
    expect(run("src", undefined)).toBeUndefined();
  });

  it("is nothing where a line holds what is not seen", () => {
    for (const unseen of ["\u{FE0F}", "\u{E0101}", "\u{3164}", "\u{FFA0}", "\u{2028}", "\u{2029}", "\u{200B}", "\u{202E}", "\u{2800}", "\u{0}"]) expect(whole("files.rm", { path: `notes/${unseen}old.md` })).toBeUndefined();
    // Nor shown as its code point: a line that needs that is weighed on the card. An emoji's own are seen.
    expect(whole("files.rm", { path: "notes/old.md", run: "a\u200Bb" })).toBeUndefined();
    expect(askWhole({ title: "Delete a.md", notice: "Has ⟨U+200B⟩ in it." }, { path: "a.md" }, null, AT_ROOT)).toBeUndefined();
    expect(whole("files.rm", { path: "notes/❤️.md" })?.[0]).toBe("Delete notes/❤️.md");
  });

  it("is what the device pictures' samples say, for one KOS says is plain", () => {
    const { status } = JSON.parse(readFileSync(new URL("../fixtures/rowasks.json", import.meta.url), "utf8")) as { status: { tool: string; args: Record<string, unknown>; whole: string[] } };
    expect(askWhole(askView({ ...status, where: AT_ROOT }), status.args, { reason: "runs a command on KOS's machine", category: "other", plain: true }, AT_ROOT)).toEqual(status.whole);
  });
});
