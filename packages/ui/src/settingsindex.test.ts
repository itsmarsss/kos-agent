import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { hrefFor, parseRoute } from "./routes.js";
import { INNER, REDIRECTS, SETTINGS, TABS, fuzzy, searchSettings, settingsPlace } from "./settingsindex.js";

/**
 * Finding a setting by a few letters of its name, the list of settings kept
 * in step with the tabs that draw them, and every address the old tabs had
 * landing on the new home.
 */

const here = dirname(fileURLToPath(import.meta.url));

/** The tab each file that draws Settings' rows draws them in, by its path under src. */
const FILES: Record<string, string> = {
  "settings/General.tsx": "general",
  "settings/Models.tsx": "models",
  "settings/ClaudeCodeRow.tsx": "models",
  "settings/Connections.tsx": "connections",
  "settings/Devices.tsx": "devices",
  "settings/Behaviour.tsx": "behaviour",
  "settings/Memory.tsx": "memory",
  "settings/upkeep.tsx": "memory",
  "settings/Security.tsx": "security",
  "settings/Extensions.tsx": "extensions",
  "settings/System.tsx": "system",
  "settings/Updates.tsx": "system",
  "ConnectionsPanel.tsx": "connections",
  "calendar/CalendarSettings.tsx": "connections",
  "DevicesPanel.tsx": "devices",
  "PhoneApp.tsx": "devices",
  "TokenGate.tsx": "security",
};

/** Rows that say a list is empty: nothing to find, so not in the index. */
const EMPTY = new Set(["Not set up", "Nothing installed yet", "Nothing connected yet", "None of your own yet", "No accounts yet", "No account connected", "Nothing kept yet", "The calendar is switched off", "Nothing paired yet"]);

/** Every literal row label the files write, of any kind of row. */
function labelsInTabs(): { tab: string; label: string }[] {
  const out: { tab: string; label: string }[] = [];
  for (const [file, tab] of Object.entries(FILES)) {
    const source = readFileSync(join(here, file), "utf8");
    for (const m of source.matchAll(/<(?:Row|SettingRow|MenuRow|TextRow|NumberRow|SwitchRow|BehaviourNumber|BehaviourSwitch|SecretRow|PushText)\b[^>]*?\blabel="([^"]+)"/gs)) if (!EMPTY.has(m[1]!)) out.push({ tab, label: m[1]! });
  }
  return out;
}

describe("the settings a search can find", () => {
  it("include every row the tabs write out", () => {
    const known = new Set(SETTINGS.map((e) => `${e.tab}|${e.label}`));
    const rows = labelsInTabs();
    expect(rows.length).toBeGreaterThan(40);
    expect(rows.filter((l) => !known.has(`${l.tab}|${l.label}`))).toEqual([]);
  });

  it("name only tabs, and inner tabs, there are", () => {
    const ids = new Set<string>(TABS.map((t) => t.id));
    expect(SETTINGS.filter((e) => !ids.has(e.tab))).toEqual([]);
    for (const e of SETTINGS.filter((x) => x.sub)) expect((INNER as Record<string, readonly { id: string }[]>)[e.tab]?.some((s) => s.id === e.sub)).toBe(true);
  });

  it("are nine tabs, one flat list", () => {
    expect(TABS.map((t) => t.label)).toEqual(["General", "Models", "Connections", "Devices", "Behaviour", "Memory & context", "Security", "Extensions", "System"]);
  });
});

describe("an old address", () => {
  /** The seventeen tabs there were, and where each now opens. */
  const OLD: Record<string, string> = {
    you: "#/settings/general",
    providers: "#/settings/models",
    models: "#/settings/models",
    conversation: "#/settings/memory",
    behaviour: "#/settings/behaviour",
    appearance: "#/settings/general",
    skills: "#/settings/extensions/skills",
    modules: "#/settings/extensions/modules",
    connections: "#/settings/connections/accounts",
    calendar: "#/settings/connections/calendars",
    mcp: "#/settings/extensions/mcp",
    browser: "#/settings/devices",
    permissions: "#/settings/security",
    devices: "#/settings/devices",
    network: "#/settings/security",
    spend: "#/usage",
    workspace: "#/settings/system",
  };

  it("lands every one of the seventeen on its new home", () => {
    expect(Object.keys(REDIRECTS).sort()).toEqual(Object.keys(OLD).sort());
    for (const [id, home] of Object.entries(OLD)) expect([id, hrefFor(parseRoute(`#/settings/${id}`))]).toEqual([id, home]);
  });

  it("keeps a new address as it is, opens a tab's first inner tab, and says a name no tab had is not there", () => {
    expect(settingsPlace("connections", "channels")).toEqual({ tab: "connections", sub: "channels" });
    expect(settingsPlace("extensions")).toEqual({ tab: "extensions", sub: "skills" });
    expect(settingsPlace("security")).toEqual({ tab: "security" });
    // A card with an address of its own keeps it; a name no card has opens the tab.
    expect(hrefFor(parseRoute("#/settings/system/updates"))).toBe("#/settings/system/updates");
    expect(settingsPlace("system", "nope")).toEqual({ tab: "system" });
    expect(settingsPlace("system", "constructor")).toEqual({ tab: "system" });
    expect(settingsPlace("nope")).toBeUndefined();
    expect(parseRoute("#/settings/nope")).toEqual({ name: "settings", section: "nope" });
    expect(parseRoute("#/settings")).toEqual({ name: "settings" });
  });
});

describe("a fuzzy match", () => {
  it("finds the letters in order, best where they run together and start words", () => {
    expect(fuzzy("chrom", "Chrome to run")?.score).toBeGreaterThan(fuzzy("chrom", "The Chrome KOS drives")?.score ?? 0);
    expect(fuzzy("ctr", "Chrome to run")).toMatchObject({ marks: [0, 7, 10] });
    expect(fuzzy("xyz", "Chrome to run")).toBeUndefined();
    expect(fuzzy("", "anything")).toEqual({ score: 0, marks: [] });
  });

  it("puts the setting named first, then the tab, and reads words in any order", () => {
    expect(searchSettings("theme")[0]).toMatchObject({ tab: "general", label: "Theme" });
    expect(searchSettings("devices")[0]).toMatchObject({ tab: "devices" });
    expect(searchSettings("headless")[0]).toMatchObject({ tab: "devices", label: "Show the window on this machine" });
    expect(searchSettings("approval wait")[0]).toMatchObject({ label: "Wait for your approval" });
    expect(searchSettings("tmzn")[0]).toMatchObject({ label: "Time zone" });
    expect(searchSettings("bot token")[0]).toMatchObject({ tab: "connections", sub: "channels", label: "Bot token" });
    expect(searchSettings("   ")).toEqual([]);
  });

  it("leaves out what this host hides", () => {
    expect(searchSettings("finder", undefined, 12, (e) => e.label === "Show in Finder").some((h) => h.label === "Show in Finder")).toBe(false);
    expect(searchSettings("finder").some((h) => h.label === "Show in Finder")).toBe(true);
  });
});
