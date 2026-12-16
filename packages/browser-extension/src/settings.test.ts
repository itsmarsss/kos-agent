import { describe, expect, it } from "vitest";
import { DEFAULTS, STORED_VERSION, readChosen, readSettings, storedOf } from "./settings.js";

describe("settings defaults and what is stored", () => {
  it("gives an owner who never chose the shared defaults", () => {
    expect(DEFAULTS).toMatchObject({ longestMinutes: 60, idleMinutes: 3, takeover: "clicksAndKeys" });
    expect(readSettings(readChosen(undefined))).toEqual(DEFAULTS);
    expect(readChosen(undefined)).toEqual({});
  });

  it("moves an older full record off the old defaults it wrote without asking", () => {
    // Before version 2 every save wrote every setting, so 120 and 5 here were most likely never chosen.
    const old = { longestMinutes: 120, promptWaitSeconds: 60, idleMinutes: 5, takeover: "clicksAndKeys", connectOnStart: true, timeOnIcon: true, theme: "dark", askFirst: { dev_a: false } };
    const chosen = readChosen(old);
    expect(chosen).not.toHaveProperty("longestMinutes");
    expect(chosen).not.toHaveProperty("idleMinutes");
    expect(readSettings(chosen)).toMatchObject({ longestMinutes: 60, idleMinutes: 3, theme: "dark", askFirst: { dev_a: false } });
  });

  it("keeps what an owner of an older version chose away from the old defaults", () => {
    expect(readSettings(readChosen({ longestMinutes: 240, idleMinutes: 10 }))).toMatchObject({ longestMinutes: 240, idleMinutes: 10 });
  });

  it("keeps a choice stored since, even one equal to an old default", () => {
    const stored = storedOf({ longestMinutes: 120, idleMinutes: 5 });
    expect(stored["version"]).toBe(STORED_VERSION);
    expect(readSettings(readChosen(stored))).toMatchObject({ longestMinutes: 120, idleMinutes: 5 });
  });

  it("stores only what was chosen", () => {
    expect(readChosen(storedOf({ theme: "light" }))).toEqual({ theme: "light" });
    expect(Object.keys(storedOf(readChosen(storedOf({ timeOnIcon: false }))))).toEqual(["timeOnIcon", "version"]);
  });
});
