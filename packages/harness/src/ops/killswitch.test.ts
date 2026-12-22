import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { PersistentKillSwitch } from "./killswitch.js";

describe("PersistentKillSwitch", () => {
  let root: string;
  let ws: Workspace;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-kill-"));
    ws = Workspace.open(root);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("tells its listeners when it flips, and only then", () => {
    const ks = new PersistentKillSwitch(ws.db);
    const heard: boolean[] = [];
    const off = ks.onChange((halted) => heard.push(halted));
    ks.halt();
    ks.halt();
    ks.resume();
    off();
    ks.halt();
    expect(heard).toEqual([true, false]);
  });

  it("counts its flips, whichever switch on the store made them, and not a halt of what is halted", () => {
    const here = new PersistentKillSwitch(ws.db);
    const cli = new PersistentKillSwitch(ws.db);
    expect(here.flips).toBe(0);
    cli.halt();
    cli.halt();
    cli.resume();
    expect(here.halted).toBe(false);
    expect(here.flips).toBe(2);
  });

  it("gives a switch from before flips were counted the column, at 0, its state kept", () => {
    const old = new PersistentKillSwitch(ws.db);
    old.halt();
    ws.db.exec(`ALTER TABLE kill_switch DROP COLUMN flips`);
    const up = new PersistentKillSwitch(ws.db);
    expect(up.halted).toBe(true);
    expect(up.flips).toBe(0);
    up.resume();
    expect(new PersistentKillSwitch(ws.db).flips).toBe(1);
  });

  it("defaults to not halted and toggles", () => {
    const ks = new PersistentKillSwitch(ws.db);
    expect(ks.halted).toBe(false);
    ks.halt();
    expect(ks.halted).toBe(true);
    ks.resume();
    expect(ks.halted).toBe(false);
  });

  it("persists the halted state across instances", () => {
    new PersistentKillSwitch(ws.db).halt();
    const reopened = new PersistentKillSwitch(ws.db);
    expect(reopened.halted).toBe(true);
  });
});
