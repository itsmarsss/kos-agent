import { expect } from "vitest";

import type { PopupState } from "../src/worker.js";
import { boxOf, call, devtools, events, openPage, popup, site, until } from "./extensionrig.js";

/**
 * KOS at work in the extension's Chrome, as its suites start it and look at
 * it: a session on a tab the owner handed, what the popup is told, and
 * whether the owner's hand paused it.
 */

export const says = async (message: Record<string, unknown>, page = popup): Promise<{ ok: boolean; error?: string; value: PopupState }> =>
  (await devtools.evaluate(page, `chrome.runtime.sendMessage(${JSON.stringify(message)})`)) as { ok: boolean; error?: string; value: PopupState };
export const sees = async (js: string, page = popup): Promise<unknown> => {
  let seen: unknown;
  for (let i = 0; i < 100 && !seen; i++) {
    seen = await devtools.evaluate(page, `!!(${js})`).catch(() => undefined);
    if (!seen) await until(() => false, 50);
  }
  expect(seen, js).toBeTruthy();
  return seen;
};
export const press = (selector: string, words: string): Promise<unknown> => sees(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return !!b; })()`);
/** The popup in front, opened afresh, over a page of the owner's as it would be. */
export const fresh = async (): Promise<void> => {
  await devtools.send("Page.bringToFront", {}, popup);
  await devtools.send("Page.reload", {}, popup);
  await devtools.loaded(popup);
  await sees("document.querySelector('.kos-more, .pair-form')");
};
/** A session of KOS's on a page the owner handed it, begun without an ask and at work there. */
export const begin = async (session: string): Promise<string> => {
  const page = await openPage(`${site}/shop`);
  await says({ type: "hand", tab: Number(await devtools.evaluate(popup, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.endsWith("/shop")).id)`)), give: true });
  await says({ type: "askFirst", id: "dev_test", on: false });
  expect(await call("session.begin", { session, conversation: "trips", task: "Compare the three quotes", requester: "Trip plans", minutes: 5 })).toMatchObject({ result: { granted: true } });
  await atWork(session, page);
  return page;
};
/** KOS's first act on the page, which puts its bar there and hears the owner's hand from then on. */
export const atWork = async (session: string, page: string, extension = popup): Promise<void> => {
  const tab = String((await says({ type: "state" }, extension)).value.handed[0]);
  expect(await call("cdp.send", { session, tab, method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 20, y: 20 } })).toMatchObject({ ok: true });
  for (let i = 0; i < 100 && !(await boxOf(page, "data-act", "stop")); i++) await until(() => false, 50);
  expect(await boxOf(page, "data-act", "stop")).toBeDefined();
};
/** Whether the page kept for the chimes is there, its sound running: a page Chrome shows nowhere, so not one `attach` finds. */
export const sounding = async (): Promise<unknown> => {
  let page: { targetId: string } | undefined;
  for (let i = 0; i < 100 && !page; i++) {
    page = ((await devtools.send("Target.getTargets", { filter: [{}] })) as { targetInfos: { targetId: string; url: string }[] }).targetInfos.find((t) => t.url.includes("/sound.html"));
    if (!page) await until(() => false, 50);
  }
  expect(page).toBeDefined();
  return devtools.evaluate(String((await devtools.send("Target.attachToTarget", { targetId: page!.targetId, flatten: true }))["sessionId"]), "new Promise((r) => { const c = new AudioContext(); setTimeout(() => r(c.state), 300); })");
};
export const pauses = (): number => events.filter((e) => e.name === "session.paused").length;
