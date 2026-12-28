import { describe, expect, it } from "vitest";
import { DEFAULTS, afterAllowed, afterEndSaid, asksAfterStop, readStops, grantCovers, originOf, readChosen, readPaused, readSettings, storedOf, withGrant, withoutGrant } from "./settings.js";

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

  it("keeps Chrome's speech recognition off unless the owner turned it on", () => {
    expect(DEFAULTS.chromeSpeech).toBe(false);
    for (const stored of [undefined, {}, { chromeSpeech: "true" }, { chromeSpeech: 1 }]) expect(readSettings(stored).chromeSpeech).toBe(false);
    expect(readSettings({ chromeSpeech: true }).chromeSpeech).toBe(true);
  });

  it("lets what is heard during a session steer it unless the owner chose Stop alone", () => {
    expect(DEFAULTS.onlyStopInSession).toBe(false);
    for (const stored of [undefined, {}, { onlyStopInSession: "true" }]) expect(readSettings(stored).onlyStopInSession).toBe(false);
    expect(readSettings({ onlyStopInSession: true }).onlyStopInSession).toBe(true);
  });

  it("stores only what was chosen", () => {
    expect(readChosen(storedOf({ theme: "light" }))).toEqual({ theme: "light" });
    expect(Object.keys(storedOf(readChosen(storedOf({ timeOnIcon: false }))))).toEqual(["timeOnIcon"]);
  });
});

describe("standing grants for sites", () => {
  const none = { grantedSites: {} as Record<string, string[]>, hiddenSites: ["1password.com"] };
  const A = "dev_a";
  const B = "dev_b";

  it("are one origin each: not a subdomain, another scheme, another port, or a look-alike", () => {
    const granted = { ...none, grantedSites: withGrant(none, A, "https://mail.example.com/inbox?x=1#top") };
    expect(granted.grantedSites).toEqual({ [A]: ["https://mail.example.com"] });
    expect(grantCovers(granted, A, "https://mail.example.com/compose")).toBe(true);
    for (const other of ["https://example.com/", "https://evil.mail.example.com/", "http://mail.example.com/", "https://mail.example.com:8443/", "https://mail.example.com.evil.test/", "https://mail-example.com/", "about:blank", "chrome://settings", undefined]) {
      expect(grantCovers(granted, A, other), String(other)).toBe(false);
    }
  });

  it("belong to the KOS they were given to, and go with it", () => {
    const granted = { ...none, grantedSites: withGrant(none, A, "https://mail.example.com/") };
    // Another KOS paired with this Chrome starts nothing on it.
    expect(grantCovers(granted, B, "https://mail.example.com/")).toBe(false);
    expect(grantCovers(granted, "", "https://mail.example.com/")).toBe(false);
    expect(withGrant(none, "", "https://mail.example.com/")).toBe(none.grantedSites);
    const both = withGrant(granted, B, "https://shop.example/");
    // One removed, a KOS unpaired, all removed.
    expect(withoutGrant(both, A, "https://mail.example.com")).toEqual({ [B]: ["https://shop.example"] });
    expect(withoutGrant(both, B)).toEqual({ [A]: ["https://mail.example.com"] });
    expect(withoutGrant(both)).toEqual({});
    expect(withoutGrant(both, A, "https://other.example")).toEqual(both);
  });

  it("are never made for a hidden site, and one made before a site was hidden is dead while it is", () => {
    expect(withGrant(none, A, "https://my.1password.com/vault")).toEqual({});
    const granted = { grantedSites: { [A]: ["https://my.1password.com"] }, hiddenSites: [] as string[] };
    expect(grantCovers(granted, A, "https://my.1password.com/")).toBe(true);
    expect(grantCovers({ ...granted, hiddenSites: ["1password.com"] }, A, "https://my.1password.com/")).toBe(false);
  });

  it("are made for web pages only, once each", () => {
    expect(withGrant(none, A, "chrome-extension://abc/panel.html")).toEqual({});
    expect(withGrant(none, A, "file:///etc/hosts")).toEqual({});
    expect(withGrant(none, A, "not a url")).toEqual({});
    const once = withGrant(none, A, "https://a.example/");
    expect(withGrant({ ...none, grantedSites: once }, A, "https://a.example/other")).toBe(once);
    expect(originOf("HTTPS://A.Example/")).toBe("https://a.example");
  });

  it("read from storage as origins per KOS and nothing else", () => {
    const read = readSettings({ grantedSites: { [A]: ["https://a.example/path", "https://a.example", "javascript:alert(1)", 7, "b.example", null], [B]: "https://a.example", c: [] } });
    expect(read.grantedSites).toEqual({ [A]: ["https://a.example"] });
    // The list an earlier build of this branch kept for the whole Chrome is no KOS's: read as none.
    expect(readSettings({ grantedSites: ["https://a.example"] }).grantedSites).toEqual({});
    expect(DEFAULTS.grantedSites).toEqual({});
  });

  it("remembers a Stop pressed on the chat off this Chrome, as the KOS says it when it ends the session, for that KOS alone", () => {
    const stops = { stoppedAt: { other: 3 }, saidAt: { kos: 5 } };
    const told = afterEndSaid(stops, "kos", { session: "s1", stopped: true }, 10);
    expect(told).toEqual({ stoppedAt: { other: 3, kos: 10 }, saidAt: { kos: 5 } });
    // Its next start asks, grant or not, until the owner types to it here again.
    expect(asksAfterStop(told.stoppedAt["kos"], told.saidAt["kos"])).toBe(true);
    expect(asksAfterStop(told.stoppedAt["kos"], 11)).toBe(false);
    // An end that is not the owner's Stop, or says so in any other way, is remembered as nothing.
    expect(afterEndSaid(stops, "kos", { session: "s1" }, 10)).toBe(stops);
    expect(afterEndSaid(stops, "kos", { session: "s1", stopped: "true" }, 10)).toBe(stops);
  });

  it("ask again after the owner's Stop, until they type to that KOS here", () => {
    expect(asksAfterStop(undefined, undefined)).toBe(false);
    expect(asksAfterStop(undefined, 5)).toBe(false);
    expect(asksAfterStop(10, undefined)).toBe(true);
    // Typed before the Stop, or at the same moment, is not saying otherwise.
    expect(asksAfterStop(10, 9)).toBe(true);
    expect(asksAfterStop(10, 10)).toBe(true);
    expect(asksAfterStop(10, 11)).toBe(false);
  });

  it("keep a Stop through a no or a lapse: only an allowed start or the owner's words end it", () => {
    const stopped = { stoppedAt: { dev_a: 10, dev_b: 12 }, saidAt: {} };
    // Asked and refused: nothing changes, so the next start asks again.
    expect(asksAfterStop(stopped.stoppedAt["dev_a"], undefined)).toBe(true);
    // Allowed for one KOS: that Stop is over, the other's stands.
    const allowed = afterAllowed(stopped, "dev_a");
    expect(asksAfterStop(allowed.stoppedAt["dev_a"], undefined)).toBe(false);
    expect(asksAfterStop(allowed.stoppedAt["dev_b"], undefined)).toBe(true);
  });

  it("read a kept Stop back after the worker slept, and nothing that is not a time", () => {
    expect(readStops({ stoppedAt: { dev_a: 10, dev_b: "soon", dev_c: Number.NaN }, saidAt: { dev_a: 4 }, more: 1 })).toEqual({ stoppedAt: { dev_a: 10 }, saidAt: { dev_a: 4 } });
    expect(readStops(undefined)).toEqual({ stoppedAt: {}, saidAt: {} });
    expect(readStops([1])).toEqual({ stoppedAt: {}, saidAt: {} });
  });
});

describe("the pause in this Chrome", () => {
  it("is off in a Chrome that never had it, and once it is ended", () => {
    expect(readPaused(undefined)).toBe(false);
    expect(readPaused(false)).toBe(false);
  });

  it("is on when stored so, and when what is stored cannot be read", () => {
    for (const stored of [true, null, 0, "", "false", {}, []]) expect(readPaused(stored)).toBe(true);
  });
});
