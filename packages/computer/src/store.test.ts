import { isKernelTable, openDatabase, TRUST_TABLES } from "@kos/harness";
import { describe, expect, it } from "vitest";

import { DeviceStore } from "./store.js";

describe("the device store", () => {
  it("makes no table the sql fence does not name, each the owner's alone to write", () => {
    const db = openDatabase(":memory:");
    void new DeviceStore(db);
    const made = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    expect(made).toContain("device_push");
    expect(made.filter((t) => !isKernelTable(t))).toEqual([]);
    expect(made.filter((t) => !t.startsWith("sqlite_") && !TRUST_TABLES.has(t))).toEqual([]);
  });

  it("adds the role column to a store made before it, keeping every device, none of them a cloud browser", () => {
    const db = openDatabase(":memory:");
    db.exec(`CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL, public_key TEXT NOT NULL UNIQUE, paired_at INTEGER NOT NULL, last_seen INTEGER)`);
    db.prepare(`INSERT INTO devices (id, name, platform, public_key, paired_at) VALUES ('dev_a', 'Chrome', 'chrome', 'key', 1)`).run();
    const store = new DeviceStore(db);
    expect(store.get("dev_a")).toEqual({ id: "dev_a", name: "Chrome", platform: "chrome", publicKey: "key", pairedAt: 1, lastSeen: null });
    const cloud = store.add({ name: "Cloud browser", platform: "chrome", publicKey: "key2", role: "cloud" });
    // Opening it again finds the column there and leaves what it holds.
    expect(new DeviceStore(db).get(cloud.id)?.role).toBe("cloud");
    expect(new DeviceStore(db).get("dev_a")).not.toHaveProperty("role");
  });

  it("reads a browser choice it does not know as the default", () => {
    const db = openDatabase(":memory:");
    const store = new DeviceStore(db);
    db.prepare(`INSERT INTO device_settings (key, value) VALUES ('browser', 'nonsense')`).run();
    expect(store.settings().browser).toBe("cloud");
    expect(store.setSettings({ browser: "owner" }).browser).toBe("owner");
  });

  it("keeps the words a device could not be given, the latest fifty for a day, and none for one that is not paired", () => {
    const db = openDatabase(":memory:");
    let now = 1_000;
    const store = new DeviceStore(db, () => now);
    const [a, b] = ["a", "b"].map((name) => store.add({ name, platform: "chrome", publicKey: name }).id);
    const words = (said: string) => ({ chat: "c1", said, error: "Not sent." });
    store.owe(a!, { ...words("one"), unread: "one, twice", gone: true });
    store.owe(b!, { chat: null, said: "two", error: "Not sent." });
    store.owe("dev_nobody", words("three"));
    // Over the same database, as after a restart.
    const [one] = new DeviceStore(db, () => now).owed(a!);
    expect(one).toEqual({ id: expect.any(String), chat: "c1", said: "one", unread: "one, twice", error: "Not sent.", gone: true });
    expect(store.owed("dev_nobody")).toEqual([]);
    store.settle(one!.id);
    expect([store.owed(a!), store.owed(b!)]).toMatchObject([[], [{ chat: null, said: "two", gone: false }]]);
    for (let i = 0; i < 60; i++) store.owe(a!, words(String(i)));
    expect(store.owed(a!).map((w) => w.said)).toEqual(Array.from({ length: 50 }, (_, i) => String(i + 10)));
    store.remove(a!);
    expect(db.prepare("SELECT DISTINCT device FROM device_owed").all()).toEqual([{ device: b }]);
    // A day later they are off the disk as the next are kept, though that device never came back.
    now += 24 * 60 * 60_000 + 1;
    const c = store.add({ name: "c", platform: "chrome", publicKey: "c" }).id;
    store.owe(c, words("three"));
    expect(db.prepare("SELECT said FROM device_owed").all()).toEqual([{ said: "three" }]);
    now += 24 * 60 * 60_000 + 1;
    expect(store.owed(c)).toEqual([]);
    expect(db.prepare("SELECT * FROM device_owed").all()).toEqual([]);
  });

  it("tells of words it lets go of, for their chat to say: the oldest past fifty, a day old, or of a device removed", () => {
    const lost: string[] = [];
    let now = 1_000;
    const store = new DeviceStore(openDatabase(":memory:"), () => now, (w) => lost.push(w.said));
    const { id } = store.add({ name: "a", platform: "chrome", publicKey: "a" });
    const owe = (said: string) => store.owe(id, { chat: "c1", said, error: "Not sent." });
    expect(store.owe("dev_nobody", { chat: null, said: "none", error: "Not sent." })).toBe(false);
    expect([owe("one"), owe("two")]).toEqual([true, true]);
    store.settle(store.owed(id)[0]!.id);
    expect(lost).toEqual([]);
    for (let i = 0; i < 50; i++) owe(String(i));
    expect(lost).toEqual(["two"]);
    now += 24 * 60 * 60_000 + 1;
    owe("late");
    expect(lost).toHaveLength(51);
    store.remove(id);
    expect(lost.at(-1)).toBe("late");
  });
});
