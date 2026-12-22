import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SettingsStore } from "../store/settings.js";
import { Workspace } from "../store/workspace.js";
import { ACTS_ALONE_KEY, CHAT_MODES_KEY, ChatModes } from "./chatmodes.js";

describe("ChatModes", () => {
  let root: string;
  let ws: Workspace;
  let settings: SettingsStore;
  let now: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-modes-"));
    ws = Workspace.open(root);
    settings = new SettingsStore(ws.db);
    now = 1_000_000;
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  const modes = (): ChatModes => new ChatModes(settings, () => now);

  it("keeps Auto per chat and forgets Ask", () => {
    const m = modes();
    expect(m.of("c1")).toEqual({ mode: "ask" });
    m.set("c1", { mode: "auto", sessions: true });
    expect(m.of("c1")).toEqual({ mode: "auto", sessions: true });
    expect(m.of("c2").mode).toBe("ask");
    expect(m.autoChats()).toEqual(["c1"]);
    m.set("c1", { mode: "ask" });
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
  });

  it("reads Auto past its time as Ask, and drops it", () => {
    const m = modes();
    m.set("c1", { mode: "auto", until: now + 60_000 });
    expect(m.of("c1").mode).toBe("auto");
    now += 60_000;
    expect(m.of("c1").mode).toBe("ask");
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
  });

  it("ends Auto set for this task when the chat's turn ends, and no other", () => {
    const m = modes();
    m.set("c1", { mode: "auto", until: "task" });
    m.set("c2", { mode: "auto" });
    expect(m.taskEnded("c1")).toBe(true);
    expect(m.taskEnded("c2")).toBe(false);
    expect(m.of("c1").mode).toBe("ask");
    expect(m.of("c2").mode).toBe("auto");
  });

  it("sets the chats that acted alone in the owner's Chrome back to Ask, once, naming them", () => {
    settings.set(ACTS_ALONE_KEY, ["c1", 7, "c2"]);
    const m = modes();
    expect(m.migrated).toEqual(["c1", "c2"]);
    expect(m.of("c1").mode).toBe("ask");
    expect(settings.get(ACTS_ALONE_KEY)).toBeUndefined();
    expect(modes().migrated).toEqual([]);
  });

  it("clears every chat's Auto, as the kill switch does", () => {
    const m = modes();
    m.set("c1", { mode: "auto" });
    m.set("c2", { mode: "auto", until: "task" });
    expect(m.clear()).toEqual(["c1", "c2"]);
    expect(m.autoChats()).toEqual([]);
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
  });

  it("reads every chat as Ask, and forgets its Auto, once the kill switch is thrown anywhere", () => {
    let halted = false;
    const m = new ChatModes(settings, () => now, () => halted);
    m.set("c1", { mode: "auto" });
    halted = true;
    expect(m.of("c1").mode).toBe("ask");
    expect(m.autoChats()).toEqual([]);
    halted = false;
    expect(m.of("c1").mode).toBe("ask");
    // Thrown before this boot: Auto is gone as it starts.
    m.set("c2", { mode: "auto" });
    expect(new ChatModes(settings, () => now, () => true).autoChats()).toEqual([]);
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
  });

  it("tells of every chat whose mode it writes, the ones it drops on its own too", () => {
    const written: string[] = [];
    let halted = false;
    const m = new ChatModes(settings, () => now, () => halted, (id) => written.push(id));
    m.set("c1", { mode: "auto", until: now + 1000 });
    m.set("c2", { mode: "auto", until: "task" });
    m.set("c3", { mode: "auto" });
    expect(written.splice(0)).toEqual(["c1", "c2", "c3"]);
    // Auto that ran out is dropped where it is found: listed, or read.
    now += 2000;
    expect(m.kept()).toEqual(["c1", "c2", "c3"]);
    expect(m.autoChats()).toEqual(["c2", "c3"]);
    expect(written.splice(0)).toEqual(["c1"]);
    expect(m.of("c1").mode).toBe("ask");
    expect(written).toEqual([]);
    // Ended with its task.
    expect(m.taskEnded("c2")).toBe(true);
    expect(written.splice(0)).toEqual(["c2"]);
    // A halt thrown by another process fires nothing here: it is found on the next read, and told then.
    halted = true;
    expect(m.of("c9").mode).toBe("ask");
    expect(written.splice(0)).toEqual(["c3"]);
    // A boot while halted clears what was kept, and tells as it does.
    halted = false;
    m.set("c4", { mode: "auto" });
    written.length = 0;
    const booted: string[] = [];
    new ChatModes(settings, () => now, () => true, (id) => booted.push(id));
    expect(booted).toEqual(["c4"]);
  });

  it("ends every Auto for a halt it never saw thrown: flipped and released between two reads, or while it was down", () => {
    const written: string[] = [];
    let flipped = 5;
    const make = (): ChatModes => new ChatModes(settings, () => now, () => false, (id) => written.push(id), () => flipped);
    const m = make();
    m.set("c1", { mode: "auto" });
    m.set("c2", { mode: "auto", sessions: true });
    written.length = 0;
    expect(m.of("c1").mode).toBe("auto");
    // Thrown and released elsewhere: never read as halted here.
    flipped = 9;
    expect(m.of("c1").mode).toBe("ask");
    expect(written.splice(0).sort()).toEqual(["c1", "c2"]);
    expect(m.autoChats()).toEqual([]);
    // Auto set since is the owner's, and stays until the next flip.
    m.set("c1", { mode: "auto" });
    written.length = 0;
    expect(m.of("c1").mode).toBe("auto");
    // Flipped while this process was down: found as the next one starts.
    flipped = 12;
    expect(make().kept()).toEqual([]);
    expect(written).toEqual(["c1"]);
  });

  it("reads the store again over what it holds, for writes that were rolled back", () => {
    const m = modes();
    m.set("c1", { mode: "auto" });
    settings.set(CHAT_MODES_KEY, {});
    expect(m.of("c1").mode).toBe("auto");
    m.reload();
    expect(m.of("c1").mode).toBe("ask");
  });

  it("ignores a kept value it cannot read", () => {
    settings.set(CHAT_MODES_KEY, { c1: { mode: "sure" }, c2: "auto", c3: { mode: "auto", until: "later" } });
    const m = modes();
    expect(m.of("c1").mode).toBe("ask");
    expect(m.of("c2").mode).toBe("ask");
    expect(m.of("c3")).toEqual({ mode: "auto" });
  });
});
