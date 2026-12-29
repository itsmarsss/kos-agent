import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/**
 * Back on a phone goes to the page that sent you, by the bar's button and by
 * a pull from the left edge alike, in a real Chrome (pagepull.ts,
 * navhistory.ts's `sender`): from every kind of page, with a still copy of
 * the page before under the finger; and where nothing sent you, the edge is
 * the menu's. Skipped without Chrome.
 */

const { raw, value, until } = page;
const finger = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y = 500): Promise<unknown> => raw("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y }] });
/** From the left edge to `to`, still down. */
const pull = async (to = 260): Promise<void> => {
  await finger("touchStart", 6);
  for (let x = 20; x <= to; x += 40) {
    await finger("touchMove", x);
    await pause(16);
  }
};
const hash = (): Promise<string> => value("location.hash");
/** At this page, whatever it adds to its address of its own (a calendar's view). */
const at = (to: string): Promise<void> => until(`location.hash.split("?")[0] === ${JSON.stringify(to)}`);
/** To a page by a link on this one. */
const link = async (to: string): Promise<void> => {
  await value(`(() => { const a = document.createElement("a"); a.href = ${JSON.stringify(to)}; document.body.append(a); a.click(); a.remove(); return true; })()`);
  await at(to);
  await drawn();
};
/** The page is drawn and nothing moves over it. */
const drawn = async (): Promise<void> => {
  await until(`!!document.querySelector(".ops-page :is(.page-bar, .chat-head)") && !document.querySelector(".page-under, .is-pulled, .is-leaving")`);
  await pause(60);
};
const open = async (to: string): Promise<void> => {
  await go(to);
  await until(`location.hash === "#${to}"`);
  await drawn();
};
const backWords = (): Promise<string | null> => value(`document.querySelector(".ops-page .page-bar-back")?.getAttribute("aria-label") ?? null`);
const menuOut = (): Promise<boolean> => value(`document.querySelector(".side").classList.contains("is-open")`);

const HOME = "#/home";
const BAKERY = "#/project/bakery";
const MENU = "#/project/bakery/bakery%3Aweekend-menu";

describe.skipIf(!CHROME)("Back to the page that sent you, at 390 px in a real Chrome", () => {
  beforeAll(startPhone, 90_000);
  afterEach(async () => {
    // No finger left down for the next.
    await raw("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] }).catch(() => undefined);
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
  });
  afterAll(() => page.stop());

  it.each([
    ["the Inbox to a chat", "/inbox", "#/chats/agent%3Aprice-watch", "Back to Inbox"],
    ["Home to a project", "/home", BAKERY, "Back to Overview"],
    ["a project to its chat", "/project/bakery", MENU, "Back to Bakery"],
    ["a project's chat to a file", MENU.slice(1), "#/files/projects/bakery", "Back to Weekend menu"],
    ["a chat's mention to a project", "/chats/primary%3Aowner", BAKERY, "Back to Main"],
    ["Runs to the Calendar", "/history", "#/calendar", "Back to Runs"],
    ["a chat to another", "/chats/primary%3Aowner", "#/chats/agent%3Aprice-watch", "Back to Main"],
    ["a chat to an artifact", MENU.slice(1), "#/artifacts/costs", "Back to Weekend menu"],
    ["a folder to one in it", "/files/projects", "#/files/projects/bakery", "Back to projects"],
    ["a card to a tab of Settings", "/home", "#/settings/security", "Back to Overview"],
  ])("goes back from %s by the pull and by the button", async (_what, from, to, words) => {
    await open(from);
    for (const by of ["pull", "button"]) {
      await link(to);
      expect(await backWords()).toBe(words);
      if (by === "pull") {
        await pull();
        await finger("touchEnd");
      } else await value(`(document.querySelector(".ops-page .page-bar-back").click(), true)`);
      await at(`#${from}`);
      await drawn();
      expect(await menuOut()).toBe(false);
    }
  }, 60_000);

  it("has Back alone where a page sent you, and the menu, by its button and at the edge, where none did", async () => {
    await open("/home");
    await link(BAKERY);
    expect(await value(`!!document.querySelector(".ops-page .page-bar-back") && !document.querySelector(".ops-page .page-bar-menu")`)).toBe(true);
    // Chosen from the menu: the edge is the menu's again.
    await value(`(document.querySelector('.side a[href="#/projects"]').click(), true)`);
    await at("#/projects");
    await drawn();
    expect(await backWords()).toBeNull();
    expect(await value(`document.querySelector(".ops-page .page-bar-menu").getClientRects().length > 0`)).toBe(true);
    await pull();
    await finger("touchEnd");
    await until(`document.querySelector(".side").classList.contains("is-open")`);
    expect(await hash()).toBe("#/projects");
    // And after a reload.
    await raw("Page.reload");
    await until(`!!document.querySelector(".ops-page .page-bar")`);
    await drawn();
    expect(await backWords()).toBeNull();
  }, 60_000);

  it("goes to the parent from a page opened by its address, and the two do not send you to each other", async () => {
    await open("/project/bakery");
    await value(`(document.querySelector(".ops-page .page-bar-back").click(), true)`);
    await at("#/projects");
    await drawn();
    expect(await backWords()).toBeNull();
    await pull();
    await finger("touchEnd");
    await until(`document.querySelector(".side").classList.contains("is-open")`);
  }, 60_000);

  it("walks back through two pages that link to each other, to where it began", async () => {
    await open("/inbox");
    for (const to of [BAKERY, "#/chats/agent%3Aprice-watch", BAKERY, "#/chats/agent%3Aprice-watch"]) await link(to);
    for (const to of [BAKERY, "#/chats/agent%3Aprice-watch", BAKERY, "#/inbox"]) {
      await pull();
      await finger("touchEnd");
      await at(to);
      await drawn();
    }
    expect(await backWords()).toBeNull();
  }, 60_000);

  it("draws the page before under the finger, inert and found by nothing, and leaves nothing of it", async () => {
    await open("/home");
    const words = await value<string>(`document.querySelector(".ops-page").innerText.slice(0, 60)`);
    await link(BAKERY);
    await pull(200);
    const mid = await value<{ x: number; under: string; inert: boolean; ids: number; hash: string }>(`(() => {
      const u = document.querySelector(".page-under"), p = document.querySelector(".is-pulled");
      return { x: Math.round(p.getBoundingClientRect().left), under: u.innerText.slice(0, 60), inert: u.inert && u.getAttribute("aria-hidden") === "true", ids: [...u.querySelectorAll("[id]")].filter((e) => document.getElementById(e.id) !== e || !e.closest("svg")).length, hash: location.hash };
    })()`);
    expect(mid).toEqual({ x: 164, under: words, inert: true, ids: 0, hash: BAKERY });
    // Not far enough, and slowly: it goes back, and is the page still.
    for (const x of [120, 80, 60]) {
      await finger("touchMove", x);
      await pause(120);
    }
    await finger("touchEnd");
    await drawn();
    expect(await hash()).toBe(BAKERY);
  }, 60_000);

  it("comes back to the page where it was scrolled to, with no frame of the page left behind it", async () => {
    await open("/settings/general");
    await link(BAKERY);
    await until(`document.documentElement.scrollHeight > innerHeight + 120`);
    await value(`(window.scrollTo(0, 120), true)`);
    await pause(200);
    await link("#/inbox");
    await value(`(window.seen = [], (function look() { const u = document.querySelector(".page-under"); window.seen.push([location.hash, !!u, scrollY]); requestAnimationFrame(look); })(), true)`);
    await pull();
    await finger("touchEnd");
    await at(BAKERY);
    await drawn();
    expect(await value("scrollY")).toBe(120);
    // Every frame after the step has the copy over it until the page is where it was.
    const bare = await value<number[]>(`window.seen.filter(([h, u]) => h === "#/project/bakery" && !u).map((s) => s[2])`);
    expect(new Set(bare)).toEqual(new Set([120]));
  }, 60_000);

  it("shuts a row's page first, then goes to the sender", async () => {
    await open("/home");
    await link("#/history");
    await until(`!!document.querySelector(".ops-page .list-row-main")`);
    await value(`(document.querySelector(".ops-page .list-row-main").click(), true)`);
    await until(`!!document.querySelector(".list-pane--page") && !document.querySelector(".is-pushing")`);
    await pause(400);
    await pull();
    await finger("touchEnd");
    await until(`!document.querySelector(".list-pane--page")`);
    expect(await hash()).toMatch(/^#\/history/);
    await pause(500);
    await pull();
    await finger("touchEnd");
    await at(HOME);
  }, 60_000);

  it("with a menu up, has the head it had and nothing for the edge: Back shuts the menu, then goes to the sender", async () => {
    await open("/home");
    await link(BAKERY);
    await value(`(document.querySelector(".ops-page .page-bar-more").click(), true)`);
    await until(`!!document.querySelector(".kos-menu--sheet")`);
    await pause(700);
    expect(await backWords()).toBe("Back to Overview");
    // Over the page above it, and over the menu itself.
    for (const y of [90, 800]) {
      await finger("touchStart", 6, y);
      for (let x = 20; x <= 260; x += 40) await finger("touchMove", x, y);
      expect(await value(`!!document.querySelector(".page-under, .is-pulled")`)).toBe(false);
      await finger("touchEnd");
      await pause(500);
      expect(await menuOut()).toBe(false);
      expect(await hash()).toBe(BAKERY);
      if (y === 90) await until(`!!document.querySelector(".kos-menu--sheet")`);
    }
    await value(`(history.back(), true)`);
    await until(`!document.querySelector(".kos-menu")`);
    await pause(500);
    expect([await hash(), await backWords()]).toEqual([BAKERY, "Back to Overview"]);
    await pull();
    await finger("touchEnd");
    await at(HOME);
  }, 60_000);

  it.each(["pull", "button"])("goes from a menu's verb to its page, and by the %s to the page the menu was over, with no menu in the copy", async (by) => {
    await open("/home");
    await link("#/projects");
    const row = `[...document.querySelectorAll(".ops-page [data-row-id]")].find((r) => r.textContent.includes("Bakery"))`;
    await until(`!!${row}`);
    const y = await value<number>(`(() => { const r = ${row}.getBoundingClientRect(); return r.top + r.height / 2; })()`);
    await finger("touchStart", 120, y);
    await until(`!!document.querySelector(".kos-menu--sheet")`);
    await finger("touchEnd");
    await pause(700);
    await value(`([...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent.startsWith("Open in Files")).click(), true)`);
    await at("#/files/projects%2Fbakery");
    await until(`!document.querySelector(".kos-menu")`);
    await drawn();
    expect(await backWords()).toBe("Back to Projects");
    if (by === "pull") {
      await pull(200);
      expect(await value(`[document.querySelector(".page-under").textContent.includes("Bakery"), document.querySelector(".page-under").querySelectorAll(".kos-menu, .kos-sheet, .is-held").length]`)).toEqual([true, 0]);
      await finger("touchEnd");
    } else await value(`(document.querySelector(".ops-page .page-bar-back").click(), true)`);
    await at("#/projects");
    await drawn();
    await pause(500);
    expect([await hash(), await backWords(), await value(`document.querySelectorAll(".kos-menu").length`)]).toEqual(["#/projects", "Back to Overview", 0]);
    await pull();
    await finger("touchEnd");
    await at(HOME);
  }, 60_000);

  describe.each(["a link", "Back"])("a page come to by %s, a menu over it", (by) => {
    it.each(["Back", "a tap outside", "a verb that stays", "a verb that goes, and Back"].flatMap((shut) => [0, 120].map((top) => [shut, top] as const)))("is where it was once the menu is shut by %s, from %i down", async (shut, top) => {
      await open("/home");
      // Every page taller than the window, so each can be left further down than the one before it.
      await value(`(document.body.style.minHeight = "3000px", true)`);
      await link(BAKERY);
      if (by === "Back") {
        await value(`(scrollTo(0, 300), true)`);
        await pause(100);
        await link("#/inbox");
        await value(`(history.back(), true)`);
        await at(BAKERY);
        await drawn();
        await until(`scrollY === 300`);
        await pause(300);
      }
      await value(`(scrollTo(0, ${top}), true)`);
      await pause(200);
      await value(`(document.querySelector(".ops-page .page-bar-more").click(), true)`);
      await until(`!!document.querySelector(".kos-menu--sheet")`);
      await pause(500);
      const verb = (words: string): Promise<unknown> => value(`([...document.querySelectorAll(".kos-menu-row")].find((r) => r.textContent.startsWith(${JSON.stringify(words)})).click(), true)`);
      if (shut === "Back") await value(`(history.back(), true)`);
      else if (shut === "a tap outside") await value(`(document.querySelector(".kos-menu-dim").click(), true)`);
      else if (shut === "a verb that stays") await verb("Rename");
      else {
        await verb("Open in Files");
        await at("#/files/projects%2Fbakery");
        await drawn();
        await value(`(scrollTo(0, 600), true)`);
        await pause(200);
        await value(`(history.back(), true)`);
        await at(BAKERY);
      }
      await until(`!document.querySelector(".kos-menu")`);
      await drawn();
      await pause(400);
      expect([await hash(), await value("scrollY")]).toEqual([BAKERY, top]);
      expect(await backWords()).toBe("Back to Overview");
      if (shut === "a verb that stays") expect(await value(`document.activeElement.classList.contains("page-bar-rename")`)).toBe(true);
      // One Back more is the page's own.
      await value(`(document.activeElement.blur(), history.back(), true)`);
      await at(HOME);
    }, 60_000);
  });

  it("goes back to the chat left by the sheet of chats", async () => {
    await open("/chats/primary%3Aowner");
    await value(`(document.querySelector(".chat-head-open").click(), true)`);
    await until(`!!document.querySelector(".chats-sheet .list-row-main")`);
    await pause(400);
    await value(`([...document.querySelectorAll(".chats-sheet .list-row-main")].find((e) => !e.closest("[data-row-id='primary:owner']")).click(), true)`);
    await until(`location.hash !== "#/chats/primary%3Aowner" && !document.querySelector(".chats-sheet")`);
    await drawn();
    expect(await backWords()).toBe("Back to Main");
    await pull();
    await finger("touchEnd");
    await at("#/chats/primary%3Aowner");
  }, 60_000);

  it("keeps the edge from the menu while a pull is on its way", async () => {
    await open("/inbox");
    await link(BAKERY);
    await link("#/history");
    for (let n = 0; n < 2; n += 1) {
      await pull();
      await finger("touchEnd");
    }
    await pause(1200);
    expect(await menuOut()).toBe(false);
  }, 60_000);

  it("goes past a chat that was deleted, to the page before it", async () => {
    await open("/inbox");
    await link("#/chats/agent%3Aprice-watch");
    await link(BAKERY);
    expect(await backWords()).not.toBe("Back to Inbox");
    await value(`(window.ANSWERS["/api/conversations"] = window.ANSWERS["/api/conversations"].filter((c) => c.id !== "agent:price-watch"), document.dispatchEvent(new Event("visibilitychange")), true)`);
    await until(`document.querySelector(".ops-page .page-bar-back").getAttribute("aria-label") === "Back to Inbox"`);
    await pull();
    await finger("touchEnd");
    await at("#/inbox");
  }, 60_000);

  it("names where it goes between a phone's width and a desk's too", async () => {
    await raw("Emulation.setDeviceMetricsOverride", { width: 800, height: 844, deviceScaleFactor: 1, mobile: true });
    try {
      await open("/inbox");
      for (const to of [MENU, BAKERY, "#/settings/security"]) {
        await link(to);
        expect(await backWords(), to).toBe("Back to Inbox");
        await value(`(document.querySelector(".ops-page .page-bar-back").click(), true)`);
        await at("#/inbox");
        await drawn();
      }
    } finally {
      await raw("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    }
  }, 60_000);

  it("puts the page back when its Back is refused", async () => {
    await open("/home");
    await link(BAKERY);
    await value(`(history.go = () => undefined, true)`);
    await pull();
    await finger("touchEnd");
    await pause(500);
    await drawn();
    expect(await hash()).toBe(BAKERY);
    expect(await value(`Math.round(document.querySelector(".ops-page").getBoundingClientRect().left)`)).toBe(0);
  }, 60_000);

  it("leaves the focus where the button leaves it, never in the copy", async () => {
    const focus: string[] = [];
    for (const by of ["button", "pull"]) {
      await open("/home");
      await link(BAKERY);
      if (by === "pull") {
        await pull();
        await finger("touchEnd");
      } else await value(`(document.querySelector(".ops-page .page-bar-back").click(), true)`);
      await at(HOME);
      await drawn();
      focus.push(await value(`(() => { const e = document.activeElement; return e.tagName + "." + e.className + (e.closest("[inert]") ? " inert" : ""); })()`));
    }
    expect(focus[1]).toBe(focus[0]);
    expect(focus[1]).not.toContain("inert");
  }, 60_000);

  it("keeps no copy of the Secrets page, nor of one with a field for a secret", async () => {
    await open("/secrets");
    await link(BAKERY);
    await pull(200);
    expect(await value(`document.querySelector(".page-under").innerText.trim()`)).toBe("Secrets");
    await finger("touchEnd");
    await at("#/secrets");
  }, 60_000);

  it("cuts, asked to move less", async () => {
    await raw("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await open("/home");
    await link(BAKERY);
    await pull(200);
    expect(await value(`!!document.querySelector(".page-under, .is-pulled")`)).toBe(false);
    await finger("touchEnd");
    await at(HOME);
  }, 60_000);
});
