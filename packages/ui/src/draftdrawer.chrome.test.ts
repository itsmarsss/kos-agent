import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/**
 * A sheet that opens as rows and holds a draft (docs/design.md, Rows
 * first), on a phone in a real Chrome: a blob's, and a new one's, which its
 * address opens. A row opens in place with the foot still under it, and no
 * way out (Back, a pull, the ×) takes a change with it unasked. Skipped
 * without Chrome.
 */

const { raw, value, until, pass } = page;
const ROW = (label: string): string => `document.querySelector('.drawer [data-field="${label}"] > .value-row-head')`;
const box = (selector: string): Promise<{ top: number; bottom: number; height: number }> => value(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
const type = (field: string, words: string): Promise<unknown> =>
  value(`(() => { const e = ${field}; e.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, ${JSON.stringify(words)}); e.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
/** The page's clock on by `ms`, a little at a time: a step through the history lands by the browser's own, and what waits for it must not run out first. */
const settle = async (ms = 700): Promise<void> => {
  for (let gone = 0; gone < ms; gone += 35) {
    await pass(35);
    await pause(8);
  }
};
const press = async (button: string): Promise<void> => {
  await until(`!!${button}`);
  await value(`(${button}.click(), true)`);
  await settle();
};
const word = (words: string, within = ".modal"): string => `[...document.querySelectorAll("${within} button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
const asked = (): Promise<string | null> => value(`document.querySelector('.modal[aria-label="Discard changes?"] .modal-body')?.textContent ?? null`);
const pull = async (): Promise<void> => {
  const at = await value<{ x: number; y: number }>(`(() => { const r = document.querySelector(".drawer .sheet-head").getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
  await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  for (let by = 30; by <= 360; by += 30) {
    await raw("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y + by }] });
    await pause(16);
  }
  await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await settle(900);
};
const newBlob = async (): Promise<void> => {
  await go("/blobs");
  await until(`!!document.querySelector(".list-row")`, "the list");
  await value(`(() => { const a = document.createElement("a"); a.href = "#/blobs/new"; document.body.append(a); a.click(); a.remove(); return true; })()`);
  await until(`!!document.querySelector(".draft-new input")`, "the new blob");
  await pass(700);
};
const editBlob = async (): Promise<void> => {
  await go("/blobs");
  await press(`document.querySelector('[data-row-id="price-watch"] .list-row-main')`);
  // On a phone the pane is a page, its Edit in the ⋯ over it.
  await press(`document.querySelector('.page-push [aria-haspopup="menu"], .list-pane [aria-haspopup="menu"], .page-bar [aria-haspopup="menu"]')`);
  await press(`[...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent.trim() === "Edit")`);
  await until(`!!${ROW("Brief")}`, "its rows");
};

describe.skipIf(!CHROME)("a sheet of rows, at 390 px in a real Chrome", () => {
  beforeAll(startPhone, 90_000);
  afterAll(() => page.stop());

  it("opens a row in place, one at a time, and swaps its foot in only once something differs", async () => {
    await editBlob();
    expect(await value(`document.querySelectorAll(".drawer :is(input, textarea)").length`)).toBe(0);
    expect(await value(`document.querySelector(".drawer .sheet-foot")`)).toBe(null);
    const at = await box(".drawer");
    expect(Math.round(at.bottom), "from the window's foot").toBe(844);
    // It grows upward, a little at a time, its end still at the window's.
    const way = await page.during<[number, number]>(`${ROW("Brief")}.click()`, `(() => { const r = document.querySelector(".drawer").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; })()`);
    expect(new Set(way.map(([, bottom]) => bottom))).toEqual(new Set([844]));
    expect(way.at(-1)![0]).toBeLessThan(at.top - 100);
    expect(new Set(way.map(([top]) => top)).size, "not at once").toBeGreaterThan(5);
    // No keyboard is raised unasked.
    expect(await value(`document.activeElement.tagName`)).not.toBe("TEXTAREA");
    await press(ROW("What it is for"));
    expect(await value(`[...document.querySelectorAll(".drawer .value-row-head[aria-expanded=true] .value-row-name")].map((e) => e.textContent)`)).toEqual(["What it is for"]);
    await press(ROW("Brief"));
    await type(`document.querySelector(".drawer textarea[aria-label=Brief]")`, "Mine.");
    await settle();
    expect(await value(`document.querySelector(".drawer .sheet-foot").textContent`)).toBe("CancelSave");
    // Shut again, its row says what was typed, and nothing is lost.
    await press(ROW("Brief"));
    expect(await value(`${ROW("Brief")}.textContent`)).toContain("Mine.");
  }, 60_000);

  it("opens a row at once where motion is reduced", async () => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await editBlob();
    const way = await page.during<number>(`${ROW("Brief")}.click()`, `Math.round(document.querySelector(".drawer").getBoundingClientRect().top)`);
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
    expect(new Set(way.slice(-20)).size, "at rest").toBe(1);
    expect(new Set(way).size).toBeLessThanOrEqual(3);
  }, 60_000);

  it("asks before Back, a pull or its × takes a change, and leaves once told to", async () => {
    await newBlob();
    // Nothing typed: Back leaves by the address alone.
    await value(`(history.back(), true)`);
    await until(`location.hash === "#/blobs" && !document.querySelector(".drawer")`, "shut by Back");
    await newBlob();
    await type(`document.querySelector(".draft-new input")`, "price-check");
    await pass(300);
    for (const [name, out] of [["Back", () => value(`(history.back(), true)`)], ["a pull", pull], ["the ×", () => value(`(document.querySelector('.drawer [aria-label="Close"]').click(), true)`)]] as const) {
      await out();
      await settle();
      expect(await asked(), name).toBe("Name");
      expect(await value(`location.hash`), name).toBe("#/blobs/new");
      expect(Math.round((await box(".drawer")).bottom), `${name}: the sheet back in its place`).toBe(844);
      await press(word("Keep editing"));
      expect(await value(`document.querySelector(".draft-new input").value`), name).toBe("price-check");
    }
    await value(`(history.back(), true)`);
    await settle();
    await press(word("Discard changes"));
    await until(`location.hash === "#/blobs" && !document.querySelector(".drawer")`, "gone, back at the list");
    await settle();
    // None of the sheet's entries is left behind it.
    expect(await value(`location.hash`)).toBe("#/blobs");
    expect(await value(`history.state?.kosLayer ?? null`)).toBe(null);
  }, 90_000);

  it("shuts by one Back where nothing differs, the page under it as it was", async () => {
    await editBlob();
    const at = await value(`location.hash`);
    await value(`(history.back(), true)`);
    await until(`!document.querySelector(".drawer.draft-drawer")`, "shut");
    expect(await value(`location.hash`)).toBe(at);
  }, 60_000);

  it("asks before Delete, by its ⋯", async () => {
    await editBlob();
    await press(`document.querySelector('.drawer [aria-haspopup="menu"]')`);
    await press(`[...document.querySelectorAll("[role=menuitem]")].find((e) => e.textContent.startsWith("Delete"))`);
    expect(await value(`document.querySelector(".modal .modal-body").textContent`)).toBe("Delete Price watch? Its thread stays as a chat.");
    await value(`(history.back(), true)`);
    await settle();
    expect(await value(`[!!document.querySelector(".modal"), !!document.querySelector(".draft-drawer")]`), "Back takes the question alone").toEqual([false, true]);
  }, 60_000);

  it("keeps its ⋯ and its head as it goes", async () => {
    await editBlob();
    const way = await page.during<[boolean, boolean]>(`document.querySelector('.drawer [aria-label="Close"]').click()`, `(() => { const d = document.querySelector(".draft-drawer"); return [!!d, !!d?.querySelector('[aria-haspopup="menu"]')]; })()`);
    const there = way.filter(([drawn]) => drawn);
    expect(there.length, "it goes by a move").toBeGreaterThan(5);
    expect(there.every(([, menu]) => menu)).toBe(true);
  }, 60_000);

  it("brings a refused name back into view from the foot of the form", async () => {
    await newBlob();
    await value(`(() => { const was = window.fetch; window.fetch = async (at, init) => String(at).endsWith("/api/agents/save") ? new Response(JSON.stringify({ error: "There is already a blob called “ghost”. Pick another name.", field: "name", problem: "taken" }), { status: 409, headers: { "content-type": "application/json" } }) : was(at, init); return true; })()`);
    await type(`document.querySelectorAll(".draft-new input")[0]`, "ghost");
    await type(`document.querySelectorAll(".draft-new input")[1]`, "Haunts");
    await type(`document.querySelector(".draft-new textarea")`, "You haunt.");
    // The keyboard is up, and the form longer than what is left.
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 480, deviceScaleFactor: 1, mobile: true });
    await press(ROW("When"));
    await value(`(document.querySelector(".drawer-body").scrollTop = 9999, true)`);
    await pass(200);
    expect((await box(".draft-new input")).bottom, "scrolled out of sight first").toBeLessThan((await box(".drawer-body")).top);
    await press(word("Create", ".drawer"));
    // It is scrolled to, not jumped to.
    await until(`document.querySelector(".draft-new [data-fault]")?.getBoundingClientRect().top >= document.querySelector(".drawer-body").getBoundingClientRect().top - 1`, "the refused name in view");
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  }, 60_000);

  it("holds a schedule: its verbs and Cancel and Save on one foot of one height, in reach over the keyboard", async () => {
    await go("/schedule");
    await until(`!!document.querySelector(".list-row")`, "the list");
    await value(`(() => { const j = window.ANSWERS["/api/crons"].find((c) => !c.name.startsWith("kos.")); location.hash = "#/schedule/" + j.id; return true; })()`);
    await until(`!!${ROW("What to do")}`, "its rows");
    await settle();
    expect(await value(`document.querySelectorAll(".drawer .value-rows :is(input, textarea)").length`)).toBe(0);
    const foot = await box(".drawer .foot-swap");
    expect(await value(`document.querySelector(".drawer .foot-swap").textContent`)).toMatch(/^(Pause|Resume)Run now$/);
    await press(ROW("What to do"));
    await type(`document.querySelector('.drawer textarea')`, "Mine.");
    await settle();
    expect(await value(`document.querySelector(".drawer .foot-swap").textContent`)).toBe("CancelSave");
    expect((await box(".drawer .foot-swap")).height).toBe(foot.height);
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 480, deviceScaleFactor: 1, mobile: true });
    await settle();
    expect((await box(".drawer .foot-swap")).bottom).toBeLessThanOrEqual(480);
    expect((await box(".drawer textarea")).top).toBeLessThan((await box(".drawer .foot-swap")).top);
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    // Its address opened it, so Back asks, and a yes leaves the address.
    await value(`(history.back(), true)`);
    await settle();
    expect(await asked()).toBe("What to do");
    await press(word("Discard changes"));
    await until(`!document.querySelector(".drawer") && !location.hash.includes("/schedule/")`, "gone");
  }, 90_000);

  it("puts no ring on what the focus moves to after a tap, and one after a key", async () => {
    await go("/schedule/Weekend%20menu%20post");
    await until(`!!${ROW("What to do")}`, "its rows");
    await settle();
    const tap = async (at: string): Promise<void> => {
      const p = await value<{ x: number; y: number }>(`(() => { const r = ${at}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await raw("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      await raw("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await settle();
    };
    const ring = (): Promise<[string, boolean]> => value(`(() => { const e = document.activeElement, h = e.closest(".value-row-head"); return [h?.querySelector(".value-row-name").textContent ?? e.tagName, !!h && getComputedStyle(h, "::after").borderTopWidth !== "0px"]; })()`);
    // From a field, which is where Chrome would go on showing it.
    await tap(ROW("What to do"));
    await tap(`document.querySelector(".drawer textarea")`);
    await tap(`[...document.querySelectorAll(".drawer .value-row-head")].at(-1)`);
    expect(await ring()).toEqual(["Fixed post", false]);
    await tap(`document.querySelector('.drawer [data-field="Model"] button')`);
    await tap(`document.querySelectorAll("[role=option]")[1]`);
    expect((await ring())[1], "a choice made by a tap").toBe(false);
    for (const type of ["keyDown", "keyUp"]) await raw("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await pass(200);
    expect((await ring())[1], "by the keys").toBe(true);
  }, 60_000);

  it("keeps a time and its words on one line where a schedule's words run over", async () => {
    await go("/schedule/Weekend%20menu%20post");
    await until(`!!${ROW("When")}`, "its rows");
    await press(ROW("When"));
    await press(`[...document.querySelectorAll(".drawer .sched button")].find((b) => b.textContent === "Every few hours")`);
    const tops = await value<number[]>(`[...document.querySelector(".drawer .sched-part").children].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })`);
    expect(tops).toHaveLength(3);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
  }, 60_000);

  it("asks first whatever the way off the page, stays where told to, and goes there once it is let go", async () => {
    const ways = [
      ["⌘K", async () => {
        await value(`(window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })), true)`);
        await until(`!!document.querySelector(".pal-input")`, "the palette");
        await type(`document.querySelector(".pal-input")`, "Go to Blobs");
        await pass(500);
        await value(`([...document.querySelectorAll("[role=option]")].find((o) => /Blobs/.test(o.textContent)).click(), true)`);
      }],
      ["a link", () => value(`(() => { const a = document.createElement("a"); a.href = "#/blobs"; document.querySelector(".drawer-body").append(a); a.click(); return true; })()`)],
      ["an address typed", () => value(`(location.hash = "#/blobs", true)`)],
    ] as const;
    for (const [opened, open] of [["by its address", () => go("/schedule/Weekend%20menu%20post")], ["from a project", async () => {
      await go("/schedule");
      await press(`[...document.querySelectorAll("button")].find((b) => /New schedule/.test(b.getAttribute("aria-label") ?? b.textContent))`);
    }]] as const) {
      for (const [way, out] of ways) {
        const name = `${way}, opened ${opened}`;
        await open();
        const words = opened === "by its address" ? ".drawer textarea" : ".draft-new textarea";
        if (opened === "by its address") await press(ROW("What to do"));
        await until(`!!document.querySelector("${words}")`, name);
        await pass(500);
        const from = await value<string>(`location.hash`);
        await type(`document.querySelector("${words}")`, "Mine.");
        await pass(300);
        await out();
        await until(`!!document.querySelector('.modal[aria-label="Discard changes?"]')`, `${name}: asked`);
        await settle();
        expect(await value(`location.hash`), name).toBe(from);
        await press(word("Keep editing"));
        expect(await value(`document.querySelector("${words}").value`), name).toBe("Mine.");
        await out();
        await until(`!!document.querySelector('.modal[aria-label="Discard changes?"]')`, `${name}: asked again`);
        await settle();
        await press(word("Discard changes"));
        await until(`location.hash === "#/blobs" && !document.querySelector(".drawer")`, `${name}: gone there, the sheet with it`);
      }
    }
  }, 180_000);

  it("keeps a schedule opened by its name open once it is renamed, with what is typed", async () => {
    await go("/schedule/Weekend%20menu%20post");
    await press(ROW("What to do"));
    await type(`document.querySelector(".drawer textarea")`, "Mine.");
    await value(`(() => { const all = window.ANSWERS["/api/crons"]; window.ANSWERS["/api/crons"] = all.map((c) => c.name === "Weekend menu post" ? { ...c, name: "Menu" } : c); document.dispatchEvent(new Event("visibilitychange")); return true; })()`);
    await until(`document.querySelector(".drawer .sheet-head")?.textContent.includes("Menu")`, "read again");
    expect(await value(`document.querySelector(".drawer textarea").value`)).toBe("Mine.");
    expect(await value(`document.body.textContent.includes("No schedule called")`)).toBe(false);
  }, 60_000);

  it("says a refusal over the buttons once the row it was about has gone", async () => {
    await go("/schedule");
    await until(`!!document.querySelector(".list-row")`, "the list");
    await value(`(() => { const was = window.fetch; const say = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } }); window.fetch = async (at, init) => String(at) === "/api/skills" ? say({ skills: [{ name: "shelf", description: "Reads the shelf", kind: "script", promoted: true, enabled: true }] }) : String(at) === "/api/crons/check" ? say({ error: "Not promoted." }, 400) : was(at, init); location.hash = "#/schedule/Weekend%20menu%20post"; return true; })()`);
    await press(`[...document.querySelectorAll(".drawer .value-row-head")].find((e) => e.textContent.startsWith("More") && e.textContent.includes("Check first"))`);
    await press(`document.querySelector('.drawer [data-field="Check first"] button')`);
    await press(`[...document.querySelectorAll("[role=option]")].find((e) => e.textContent.startsWith("shelf"))`);
    await press(word("Save", ".drawer"));
    await until(`document.querySelector('.drawer [data-field="Check first"]')?.textContent.includes("Not promoted.")`, "on its row");
    expect(await value(`document.querySelector(".drawer .chatcfg-error")`)).toBe(null);
    await press(ROW("What to do"));
    await press(word("Fixed steps", ".drawer"));
    await until(`document.querySelector(".drawer .chatcfg-error")?.textContent === "Not promoted."`, "over the buttons");
  }, 60_000);
});
