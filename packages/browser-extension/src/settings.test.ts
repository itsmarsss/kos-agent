import { describe, expect, it } from "vitest";
import { DEFAULTS, grantCovers, originOf, readChosen, readSettings, storedOf, withGrant } from "./settings.js";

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

  it("stores only what was chosen", () => {
    expect(readChosen(storedOf({ theme: "light" }))).toEqual({ theme: "light" });
    expect(Object.keys(storedOf(readChosen(storedOf({ timeOnIcon: false }))))).toEqual(["timeOnIcon"]);
  });
});

describe("standing grants for sites", () => {
  const none = { grantedSites: [] as string[], hiddenSites: ["1password.com"] };

  it("are one origin each: not a subdomain, another scheme, another port, or a look-alike", () => {
    const granted = { ...none, grantedSites: withGrant(none, "https://mail.example.com/inbox?x=1#top") };
    expect(granted.grantedSites).toEqual(["https://mail.example.com"]);
    expect(grantCovers(granted, "https://mail.example.com/compose")).toBe(true);
    for (const other of ["https://example.com/", "https://evil.mail.example.com/", "http://mail.example.com/", "https://mail.example.com:8443/", "https://mail.example.com.evil.test/", "https://mail-example.com/", "about:blank", "chrome://settings", undefined]) {
      expect(grantCovers(granted, other), String(other)).toBe(false);
    }
  });

  it("are never made for a hidden site, and one made before a site was hidden is dead while it is", () => {
    expect(withGrant(none, "https://my.1password.com/vault")).toEqual([]);
    const granted = { grantedSites: ["https://my.1password.com"], hiddenSites: [] as string[] };
    expect(grantCovers(granted, "https://my.1password.com/")).toBe(true);
    expect(grantCovers({ ...granted, hiddenSites: ["1password.com"] }, "https://my.1password.com/")).toBe(false);
  });

  it("are made for web pages only, once each", () => {
    expect(withGrant(none, "chrome-extension://abc/panel.html")).toEqual([]);
    expect(withGrant(none, "file:///etc/hosts")).toEqual([]);
    expect(withGrant(none, "not a url")).toEqual([]);
    const once = withGrant(none, "https://a.example/");
    expect(withGrant({ ...none, grantedSites: once }, "https://a.example/other")).toBe(once);
    expect(originOf("HTTPS://A.Example/")).toBe("https://a.example");
  });

  it("read from storage as origins and nothing else", () => {
    const read = readSettings({ grantedSites: ["https://a.example/path", "https://a.example", "javascript:alert(1)", 7, "b.example", null] });
    expect(read.grantedSites).toEqual(["https://a.example"]);
    expect(readSettings({ grantedSites: "https://a.example" }).grantedSites).toEqual([]);
    expect(DEFAULTS.grantedSites).toEqual([]);
  });
});
