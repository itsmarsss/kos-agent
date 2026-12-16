import { describe, expect, it } from "vitest";
import { DEFAULTS, readChosen, readSettings, storedOf } from "./settings.js";

describe("settings defaults and what is stored", () => {
  it("gives an owner who never chose the shared defaults", () => {
    expect(DEFAULTS).toMatchObject({ longestMinutes: 60, idleMinutes: 3, takeover: "clicksAndKeys" });
    expect(readSettings(readChosen(undefined))).toEqual(DEFAULTS);
    expect(readChosen(undefined)).toEqual({});
  });

  it("keeps every value an older record stored, the old defaults too: none is migrated", () => {
    const old = { longestMinutes: 120, promptWaitSeconds: 60, idleMinutes: 5, takeover: "clicksAndKeys", connectOnStart: true, timeOnIcon: true, theme: "dark", askFirst: { dev_a: false } };
    expect(readSettings(readChosen(old))).toMatchObject({ longestMinutes: 120, idleMinutes: 5, theme: "dark", askFirst: { dev_a: false } });
  });

  it("gives the new default only to a setting never stored", () => {
    expect(readSettings(readChosen({ theme: "light" }))).toMatchObject({ longestMinutes: 60, idleMinutes: 3, theme: "light" });
  });

  it("stores only what was chosen", () => {
    expect(readChosen(storedOf({ theme: "light" }))).toEqual({ theme: "light" });
    expect(Object.keys(storedOf(readChosen(storedOf({ timeOnIcon: false }))))).toEqual(["timeOnIcon"]);
  });
});
