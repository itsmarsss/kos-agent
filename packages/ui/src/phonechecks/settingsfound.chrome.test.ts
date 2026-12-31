import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { INNER, SETTINGS, TABS } from "../settingsindex.js";
import { CHROME, chromeDriver, needsChrome, startHost, type Driver, type Host } from "./harness.js";
import { DESKTOP } from "./pages.js";

/**
 * The settings search on a phone: whatever it finds that a desk shows, a
 * phone shows too, or opens where it lives. Every entry is searched for and
 * pressed at 375 px; what this made-up host draws at no width (a setting of
 * another engine, a vault that is locked) is not asked for.
 */

const NARROW = { ...DESKTOP, name: "phone" as const, width: 375, height: 812 };

/** Runs in the page: waits for `read` to give something. */
const until = (read: string, ms = 4000): string => `(async () => { for (const end = Date.now() + ${ms}; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) { const v = (() => { ${read} })(); if (v) return v; } return null; })()`;

needsChrome();
describe.skipIf(!CHROME)("the settings search on a phone", () => {
  let host: Host;
  let driver: Driver;
  beforeAll(async () => {
    host = await startHost();
    driver = await chromeDriver();
  }, 60_000);
  afterAll(async () => {
    host?.close();
    await driver?.close();
  });

  it("lands every setting a desk shows on something seen", async () => {
    await driver.viewport(DESKTOP);
    const atDesk = new Set<string>();
    for (const tab of TABS) {
      for (const sub of (INNER as Record<string, ReadonlyArray<{ id: string }>>)[tab.id] ?? [undefined]) {
        await driver.open(`${host.base}/?n=${Math.random()}#/settings/${tab.id}${sub ? `/${sub.id}` : ""}`);
        await driver.evaluate(until(`return !!window.phoneProbe && !!document.querySelector(".set-pane [data-field]")`));
        await driver.evaluate(`new Promise((r) => setTimeout(r, 400))`);
        const labels = await driver.evaluate<string[]>(`(() => { for (const d of document.querySelectorAll(".set-pane details")) d.open = true; return [...document.querySelectorAll(".set-pane [data-field]")].filter((e) => e.checkVisibility()).map((e) => e.dataset.field); })()`);
        for (const label of labels) atDesk.add(`${tab.id}/${sub?.id ?? ""}/${label}`);
      }
    }
    const asked = SETTINGS.filter((e) => atDesk.has(`${e.tab}/${e.sub ?? ""}/${e.label}`));
    expect(asked.length).toBeGreaterThan(SETTINGS.length / 2);

    await driver.viewport(NARROW);
    await driver.open(`${host.base}/?n=${Math.random()}#/settings`);
    const lost: string[] = [];
    for (const e of asked) {
      await driver.evaluate(`void (location.hash = "#/settings")`);
      const landed = await driver.evaluate<string | null>(`(async () => {
        const field = await ${until(`document.querySelector('.set-bar button[aria-label="Search settings"]')?.click(); return [...document.querySelectorAll(".set-bar .page-bar-search input, .set-bar input.page-bar-search")].find((i) => i.checkVisibility())`)};
        if (!field) return "no search field";
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(e.label)});
        field.dispatchEvent(new Event("input", { bubbles: true }));
        const hit = await ${until(`return [...document.querySelectorAll(".set-result")].find((r) => r.checkVisibility() && r.querySelector(".set-rail-label")?.textContent === ${JSON.stringify(e.label)})`)};
        if (!hit) return "not offered";
        hit.click();
        return ${until(`if (location.hash && !location.hash.startsWith("#/settings")) return "seen";
          const e = document.querySelector(".set-pane .is-found");
          if (!e) return null;
          const r = e.getBoundingClientRect();
          return e.checkVisibility() && r.height > 0 && r.top < innerHeight && r.bottom > 0 ? "seen" : null;`)};
      })()`);
      if (landed !== "seen") lost.push(`${e.tab} / ${e.label}: ${landed ?? "scrolls to nothing"}`);
    }
    expect(lost.join("\n")).toBe("");
  }, 240_000);
});
