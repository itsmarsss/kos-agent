import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SettingsStore } from "../store/settings.js";
import { Workspace } from "../store/workspace.js";
import { ACTS_ALONE_KEY, CHAT_MODES_KEY, ChatModes, MODES_FLIP_KEY } from "./chatmodes.js";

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
    const m = new ChatModes(settings, () => now, () => halted, { written: (id) => void written.push(id) });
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
    new ChatModes(settings, () => now, () => true, { written: (id) => void booted.push(id) });
    expect(booted).toEqual(["c4"]);
  });

  it("ends every Auto for a halt it never saw thrown: flipped and released between two reads, or while it was down", () => {
    const written: string[] = [];
    let flipped = 5;
    const make = (): ChatModes => new ChatModes(settings, () => now, () => false, { written: (id) => void written.push(id), flips: () => flipped });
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

  it("takes the flips there are as seen on its first look, halted or not, and ends no Auto for them", () => {
    // A workspace from before flips were counted: Auto kept, no mark of what was seen.
    settings.set(CHAT_MODES_KEY, { c1: { mode: "auto" } });
    const up = new ChatModes(settings, () => now, () => false, { flips: () => 7 });
    expect(up.of("c1").mode).toBe("auto");
    expect(settings.get(MODES_FLIP_KEY)).toBe(7);
    // The same first look while the switch is thrown clears, as a halted boot always has, and marks the count seen.
    settings.delete(MODES_FLIP_KEY);
    const written: string[] = [];
    const halted = new ChatModes(settings, () => now, () => true, { flips: () => 7, written: (id) => void written.push(id) });
    expect(halted.kept()).toEqual([]);
    expect(written).toEqual(["c1"]);
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
    expect(settings.get(MODES_FLIP_KEY)).toBe(7);
  });

  it("makes a clear again when its write to the store failed, and marks the flip seen only once it is kept", () => {
    let flips = 1;
    let broken = false;
    const said: string[] = [];
    const flaky = {
      get: <T,>(key: string): T | undefined => settings.get<T>(key),
      set: <T,>(key: string, value: T): void => {
        if (broken && key === CHAT_MODES_KEY) throw new Error("disk full");
        settings.set(key, value);
      },
      delete: (key: string): boolean => settings.delete(key),
    };
    const m = new ChatModes(flaky, () => now, () => false, { flips: () => flips, report: (line) => void said.push(line) });
    m.set("c1", { mode: "auto" });
    // A halt thrown and released elsewhere, found while the store cannot be written.
    flips = 3;
    broken = true;
    expect(m.of("c1").mode).toBe("ask");
    expect(settings.get(CHAT_MODES_KEY)).toEqual({ c1: { mode: "auto" } });
    expect(settings.get(MODES_FLIP_KEY)).toBe(1);
    expect(said).toHaveLength(1);
    // The store back, the next look finds the flip still unseen and the Auto still kept there, and clears it.
    broken = false;
    expect(m.of("c1").mode).toBe("ask");
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
    expect(settings.get(MODES_FLIP_KEY)).toBe(3);
    // So a restart does not bring it back.
    expect(new ChatModes(settings, () => now, () => false, { flips: () => flips }).kept()).toEqual([]);
  });

  it("clears what it holds before it reads the store, so a store that cannot be read fails no clear", () => {
    let unreadable = false;
    let unwritable = false;
    const said: string[] = [];
    const written: string[] = [];
    const flaky = {
      get: <T,>(key: string): T | undefined => {
        if (unreadable && key === CHAT_MODES_KEY) throw new Error("disk I/O error");
        return settings.get<T>(key);
      },
      set: <T,>(key: string, value: T): void => {
        if (unwritable && key === CHAT_MODES_KEY) throw new Error("disk full");
        settings.set(key, value);
      },
      delete: (key: string): boolean => settings.delete(key),
    };
    let halted = false;
    const m = new ChatModes(flaky, () => now, () => halted, { report: (line) => void said.push(line), written: (id) => void written.push(id) });
    m.set("c1", { mode: "auto" });
    m.set("c2", { mode: "auto" });
    written.length = 0;
    // Neither read nor written: the halt still ends every Auto held here, and says both failures.
    unreadable = true;
    unwritable = true;
    halted = true;
    expect(m.clear().sort()).toEqual(["c1", "c2"]);
    expect(m.kept()).toEqual([]);
    expect(said).toHaveLength(2);
    expect(said[0]).toContain("could not be read");
    expect(written).toEqual([]);
    expect(m.of("c1").mode).toBe("ask");
    // Unread but written: the store is cleared unread, so nothing comes back once it reads again.
    said.length = 0;
    unwritable = false;
    expect(m.clear()).toEqual([]);
    expect(said).toHaveLength(1);
    unreadable = false;
    halted = false;
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
    m.reload();
    expect(m.of("c1").mode).toBe("ask");
    expect(m.of("c2").mode).toBe("ask");
  });

  it("clears for a halt whatever its hook does: a throw is said, not passed on", () => {
    const said: string[] = [];
    let halted = false;
    const m = new ChatModes(settings, () => now, () => halted, {
      written: (id) => {
        if (halted) throw new Error(`no row for ${id}`);
      },
      report: (line) => void said.push(line),
    });
    m.set("c1", { mode: "auto" });
    m.set("c2", { mode: "auto" });
    halted = true;
    expect(m.clear().sort()).toEqual(["c1", "c2"]);
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
    expect(said).toHaveLength(2);
    expect(m.of("c1").mode).toBe("ask");
  });

  it("keeps Auto set straight after a halt was released unseen, and none set while it is thrown", () => {
    let flips = 0;
    let halted = false;
    const m = new ChatModes(settings, () => now, () => halted, { flips: () => flips });
    m.set("old", { mode: "auto" });
    // Thrown and released elsewhere; nothing has read a mode since.
    flips = 2;
    m.set("new", { mode: "auto", sessions: true });
    // The halt ended what was there before it, not what the owner set after it.
    expect(m.of("new")).toEqual({ mode: "auto", sessions: true });
    expect(m.of("old").mode).toBe("ask");
    expect(settings.get(CHAT_MODES_KEY)).toEqual({ new: { mode: "auto", sessions: true } });
    // While it is thrown, Auto is not kept at all, in memory or the store.
    halted = true;
    flips = 3;
    m.set("c3", { mode: "auto" });
    expect(m.kept()).toEqual([]);
    expect(settings.get(CHAT_MODES_KEY)).toEqual({});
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
