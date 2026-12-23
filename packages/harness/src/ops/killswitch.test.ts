import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../store/db.js";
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

  it("tells its listeners of every halt, and of a resume only when it flips", () => {
    const ks = new PersistentKillSwitch(ws.db);
    const heard: boolean[] = [];
    const off = ks.onChange((halted) => heard.push(halted));
    ks.halt();
    // Halted already, by this process or another: live turns here are stopped all the same.
    ks.halt();
    ks.resume();
    ks.resume();
    off();
    ks.halt();
    expect(heard).toEqual([true, true, false]);
    expect(ks.flips).toBe(3);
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

  /** The store with something done just before a statement that matches is run, as another process would between two of this one's. */
  const between = (matches: RegExp, first: () => void): Db =>
    new Proxy(ws.db, {
      get(db, prop) {
        const run = (name: "exec" | "prepare") => (sql: string) => {
          if (matches.test(sql)) first();
          return name === "exec" ? db.exec(sql) : db.prepare(sql);
        };
        if (prop === "exec" || prop === "prepare") return run(prop);
        const value: unknown = Reflect.get(db, prop, db);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(db) : value;
      },
    });

  it("boots when another process adds the flips column first, and passes on any other failure to add it", () => {
    new PersistentKillSwitch(ws.db).halt();
    ws.db.exec(`ALTER TABLE kill_switch DROP COLUMN flips`);
    const add = /^ALTER TABLE kill_switch ADD COLUMN flips/;
    // Both looked and saw no column; the other added it first.
    const second = new PersistentKillSwitch(between(add, () => void ws.db.exec(`ALTER TABLE kill_switch ADD COLUMN flips INTEGER NOT NULL DEFAULT 0`)));
    expect(second.halted).toBe(true);
    expect(second.flips).toBe(0);
    ws.db.exec(`ALTER TABLE kill_switch DROP COLUMN flips`);
    expect(
      () =>
        new PersistentKillSwitch(
          between(add, () => {
            throw new Error("database is locked");
          }),
        ),
    ).toThrow("database is locked");
  });

  it("counts one flip when two processes halt at the same moment, and both tell their own listeners", () => {
    const cli = new PersistentKillSwitch(ws.db);
    let raced = false;
    // The other's halt lands after this one was asked to and before its write.
    const here = new PersistentKillSwitch(
      between(/^UPDATE kill_switch/, () => {
        if (raced) return;
        raced = true;
        cli.halt();
      }),
    );
    const heard: boolean[] = [];
    here.onChange((halted) => heard.push(halted));
    here.halt();
    expect(here.halted).toBe(true);
    expect(here.flips).toBe(1);
    // The other made the flip; this one's live turns are stopped at once all the same.
    expect(heard).toEqual([true]);
    here.resume();
    expect(here.flips).toBe(2);
    expect(heard).toEqual([true, false]);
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
