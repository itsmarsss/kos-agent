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
const press = async (button: string): Promise<void> => {
  await until(`!!${button}`);
  await value(`(${button}.click(), true)`);
  await pass(700);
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
  await pass(900);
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
    await pass(700);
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
      await pass(700);
      expect(await asked(), name).toBe("Name");
      expect(await value(`location.hash`), name).toBe("#/blobs/new");
      expect(Math.round((await box(".drawer")).bottom), `${name}: the sheet back in its place`).toBe(844);
      await press(word("Keep editing"));
      expect(await value(`document.querySelector(".draft-new input").value`), name).toBe("price-check");
    }
    await value(`(history.back(), true)`);
    await pass(700);
    await press(word("Discard changes"));
    await until(`location.hash === "#/blobs" && !document.querySelector(".drawer")`, "gone, back at the list");
    await pass(600);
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
    await pass(700);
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
    await pass(700);
    expect(await value(`document.querySelectorAll(".drawer .value-rows :is(input, textarea)").length`)).toBe(0);
    const foot = await box(".drawer .foot-swap");
    expect(await value(`document.querySelector(".drawer .foot-swap").textContent`)).toMatch(/^(Pause|Resume)Run now$/);
    await press(ROW("What to do"));
    await type(`document.querySelector('.drawer textarea')`, "Mine.");
    await pass(700);
    expect(await value(`document.querySelector(".drawer .foot-swap").textContent`)).toBe("CancelSave");
    expect((await box(".drawer .foot-swap")).height).toBe(foot.height);
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 480, deviceScaleFactor: 1, mobile: true });
    await pass(700);
    expect((await box(".drawer .foot-swap")).bottom).toBeLessThanOrEqual(480);
    expect((await box(".drawer textarea")).top).toBeLessThan((await box(".drawer .foot-swap")).top);
    await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    // Its address opened it, so Back asks, and a yes leaves the address.
    await value(`(history.back(), true)`);
    await pass(700);
    expect(await asked()).toBe("What to do");
    await press(word("Discard changes"));
    await until(`!document.querySelector(".drawer") && !location.hash.includes("/schedule/")`, "gone");
  }, 90_000);
});
