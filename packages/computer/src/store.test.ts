import { openDatabase } from "@kos/harness";
import { describe, expect, it } from "vitest";

import { DeviceStore } from "./store.js";

describe("the device store", () => {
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
});
