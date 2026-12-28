import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CHAT_ASKS, CHAT_EMPTY_LOOK, CHAT_ROW_LOOK } from "@kos/shared";

import { READY, base, call, devtools, events, forgotten, lines, openPage, outOfReach, popup, site, startExtension, stopExtension, until } from "../test/extensionrig.js";

/**
 * The side panel's header (kit ChatHead) in a real Chrome, against a KOS
 * played here: each state it is told, out of reach, its chats and which KOS
 * it is. KOS_SNAPSHOT_DIR keeps a picture of each, dark and light, at a side
 * panel's width. Skipped without a Chrome or a build.
 */

const NAME = "Friday launch checklist";

describe.skipIf(!READY)("the side panel's header", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("says who is there, what waits and what was read, keeps the chat's name out of reach, and opens the chats", async () => {
    const at = `chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}/panel.html`;
    const panel = await openPage(at);
    const read = <T>(expression: string): Promise<T> => devtools.evaluate(panel, expression) as Promise<T>;
    const settles = async (expression: string, wanted: unknown, what: string): Promise<void> => {
      let got: unknown;
      for (let i = 0; i < 150; i++) {
        got = await read(expression);
        if (JSON.stringify(got) === JSON.stringify(wanted)) return;
        await until(() => false, 100);
      }
      expect(got, what).toEqual(wanted);
    };
    const HEAD = `(() => { const h = document.querySelector(".chat-head"); return [h.querySelector(".chat-head-line").innerText.replace(/\\s+/g, " ").trim(), h.querySelector(".chat-head-name").innerText.trim(), h.querySelector(".chat-head-marks")?.getAttribute("aria-label") ?? ""]; })()`;
    const shoot = async (name: string): Promise<void> => {
      // In front: a page behind another draws no frames, and what leaves would never have left.
      const { targetInfo } = (await devtools.send("Target.getTargetInfo", {}, panel)) as { targetInfo: { targetId: string } };
      await devtools.send("Target.activateTarget", { targetId: targetInfo.targetId });
      const shots = process.env["KOS_SNAPSHOT_DIR"];
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 680, deviceScaleFactor: 2, mobile: false }, panel);
      const was = await read<string>("document.documentElement.dataset.theme");
      for (const theme of ["dark", "light"]) {
        await read(`void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
        await until(() => false, 700);
        const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
        writeFileSync(join(shots, `chrome-380-${name}-${theme}.png`), Buffer.from(shot.data, "base64"));
      }
      await read(`void (document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
    };
    const pressMarks = async (): Promise<void> => {
      const marks = await read<{ x: number; y: number }>(`(() => { const r = document.querySelector(".chat-head-marks").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await devtools.send("Input.dispatchMouseEvent", { type, ...marks, button: "left", clickCount: 1 }, panel);
    };
    const messages = [
      { role: "you", text: "What is still open for Friday?" },
      { role: "kos", text: "Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`\n\nWant me to run the rollback test?" },
      { role: "you", text: "Yes, run it" },
      { role: "kos", text: "I left the rollback test alone." },
    ];
    const show = (more: Record<string, unknown> = {}): Promise<unknown> => call("chat.show", { conversation: "c1", chat: "c1", title: NAME, messages, takesChat: true, ...more });
    const status = (more: Record<string, unknown>): Promise<unknown> => call("chat.status", { chat: "c1", conversation: "c1", held: false, ...more });
    const ask = (id: string): Promise<unknown> => call("chat.ask", { chat: "c1", approval: { id, tool: "exec", title: "Run ./rollback.sh --box spare --release v2.3", notice: "A command that may write", warns: true, expiresAt: Date.now() + 30 * 60_000 } });

    await until(() => events.some((e) => e.name === "chat.open"));
    await call("chat.show", { conversation: null, title: "Chrome", messages: [], takesChat: true });
    await settles(HEAD, ["KOS", "New chat", ""], "a new chat");
    // Nothing in it: the face and the things to ask, no sentence. Out of reach, asleep and nothing to press: why is in the header, and nowhere else.
    const EMPTY_CHAT = `[[...document.querySelectorAll(".thread p, .chat-empty-ask")].map((e) => e.textContent).join("|"), [...document.querySelectorAll(".chat-empty-ask")].map((b) => b.getBoundingClientRect().height), document.querySelectorAll(".chat-empty .blob").length]`;
    const offered = [CHAT_ASKS.chrome.join("|"), CHAT_ASKS.chrome.map(() => CHAT_EMPTY_LOOK.ask.height), 1];
    await settles(EMPTY_CHAT, offered, "the things to ask");
    await shoot("new");
    outOfReach(true);
    await settles(EMPTY_CHAT, ["", [], 1], "empty and out of reach");
    await settles(HEAD, ["Can't reach KOS", "New chat", ""], "why, in the header");
    // Heard in the box too, which says nothing of it itself.
    expect(await read(`[document.querySelector("textarea").placeholder, document.getElementById(document.querySelector("textarea").getAttribute("aria-describedby")).textContent]`)).toEqual(["Message KOS", "Can't reach KOS"]);
    expect(await read(`document.querySelectorAll(".chat-empty .blob--asleep").length`)).toBe(1);
    await shoot("new-away");
    outOfReach(false);
    await settles(EMPTY_CHAT, offered, "back, and empty");
    // Before the page beside covers the panel: a tab out of sight draws no more frames of a line on its way out.
    await settles(HEAD, ["KOS", "New chat", ""], "back, in the header");

    await openPage(`${site}/beside`);
    await show();
    await settles(HEAD, ["KOS", NAME, ""], "at rest");
    await shoot("rest");
    // What a finger or a pointer lands on: the name opens the chats, the buttons are 44 px.
    expect(await read(`(() => { const r = document.querySelector(".chat-head-name > span").getBoundingClientRect(); return document.elementFromPoint(r.left + 10, r.top + r.height / 2).className; })()`)).toBe("chat-head-open");
    expect(await read(`[...document.querySelectorAll(".chat-head .chat-head-btn")].map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height])`)).toEqual([[44, 44], [44, 44]]);

    await show({ messages: [...messages, { role: "you", text: "And the notes?" }] });
    await status({ taken: true, said: "And the notes?", story: "› Read notes/release.md" });
    await settles(HEAD, ["KOS", NAME, ""], "working");
    await shoot("working");
    await status({ said: "And the notes?", story: null });
    await show();

    await ask("a1");
    await settles(HEAD, ["KOS 1", NAME, "1 waiting on you"], "an ask");
    await shoot("needs");
    await ask("a2");
    await status({ outside: true, waiting: "approval" });
    await settles(HEAD, ["KOS 2", NAME, "2 waiting on you, Read outside text"], "two asks and outside text");
    await shoot("both");
    await pressMarks();
    await settles(`[...document.querySelectorAll(".kos-menu-head, .kos-menu-row")].map((e) => e.textContent)`, ["Read outside text", "Trust this chat again", "2 waiting on you"], "the marks' menu");
    await shoot("card");
    // The thread moving under the header (KOS's words as they come) leaves the menu as it is.
    expect(await read(`(() => { const t = document.querySelector(".thread"); const was = t.scrollTop; t.scrollTop = 0; return was > t.scrollTop; })()`)).toBe(true);
    await until(() => false, 500);
    expect(await read(`document.querySelectorAll(".kos-menu-row").length`)).toBe(2);
    await read(`document.querySelectorAll(".kos-menu-row")[1].click()`);
    await settles(`document.activeElement.className.includes("kos-ask")`, true, "at the first ask");
    await call("chat.settled", { approval: "a1" });
    await call("chat.settled", { approval: "a2" });
    await status({ outside: true });
    await settles(HEAD, ["KOS", NAME, "Read outside text"], "outside text");
    await shoot("outside");

    // The globe's menu: the chat trusted again, by a call of its own.
    await pressMarks();
    await settles(`document.querySelector(".kos-menu")?.innerText.replace(/\\s+/g, " ").trim() ?? ""`, "Read outside text Trust this chat again", "the menu");
    await read(`document.querySelector(".kos-menu-row").click()`);
    await until(() => events.some((e) => e.name === "chat.trust" && e.data["chat"] === "c1"));
    // No Stop is lifted by it: only the owner's own words to KOS are kept as said.
    expect(await read(`chrome.storage.session.get("stops").then((kept) => kept.stops?.saidAt ?? {})`)).toEqual({});
    expect(events.some((e) => e.name === "chat.send")).toBe(false);
    await show({ notice: { text: "Trusted again." } });
    await settles(HEAD, ["KOS", NAME, ""], "trusted again");
    await show();

    // The chats: what they are is not said until KOS has, and none is none, not on its way for good.
    const LIST = `document.querySelector(".switcher-list")?.innerText.replace(/\\s+/g, " ").trim() ?? ""`;
    await read(`document.querySelector(".chat-head-open").click()`);
    await settles(LIST, "Loading your chats", "not answered yet");
    await call("chat.chats", { chats: [] });
    await settles(LIST, "None yet", "none");
    await shoot("chats-none");
    const now = Date.now();
    await call("chat.chats", { chats: [["c1", NAME, 6], ["c2", "Watering schedule", 60], ["c3", "Reading list", 200], ["c4", "Groceries", 2900]].map(([id, title, ago]) => ({ id, title, updatedAt: now - Number(ago) * 60_000 })) });
    await settles(`document.querySelectorAll(".switcher-list .switcher-row").length`, 4, "the chats");
    await settles(`[...document.querySelectorAll(".switcher-list .switcher-row")].map((r) => [r.querySelector(".switcher-when").textContent, r.getBoundingClientRect().height, parseFloat(getComputedStyle(r.querySelector(".switcher-title")).fontSize), parseFloat(getComputedStyle(r.querySelector(".switcher-when")).fontSize)])`, ["6m", "1h", "3h", "2d"].map((age) => [age, CHAT_ROW_LOOK.drop.height, CHAT_ROW_LOOK.drop.name, CHAT_ROW_LOOK.age.size]), "their rows, once open");
    await shoot("chats");
    // Heard as every chat's row is, in words.
    expect(await read(`document.querySelectorAll(".switcher-list .switcher-row")[1].getAttribute("aria-label")`)).toBe("Watering schedule, 1h ago");
    await read(`document.querySelector(".chat-head-open").click()`);

    // New chat answers with the empty chat, not with words of KOS's about it.
    await read(`document.querySelector('.chat-head-btn[aria-label="New chat"]').click()`);
    await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === "/new"));
    await call("chat.show", { conversation: "c9", chat: "c9", title: "New chat", messages: [], takesChat: true, notice: { text: "Started “New chat”. This surface is now on it; `/chats` lists the rest.", said: "/new" } });
    await settles(HEAD, ["KOS", "New chat", ""], "the chat New chat made");
    await settles(EMPTY_CHAT, offered, "empty, after New chat");
    // Shown with a turn running in it, told only after: nothing to ask, until that turn is over.
    const c9 = { conversation: "c9", chat: "c9", title: "New chat", messages: [], takesChat: true };
    await call("chat.show", { ...c9, running: true });
    await settles(EMPTY_CHAT, ["", [], 1], "a turn runs");
    await call("chat.show", c9);
    await settles(EMPTY_CHAT, offered, "the turn over");
    await shoot("after-new-chat");

    const LONG = "Friday launch checklist for the Northwind release";
    await show({ title: LONG, outside: true });
    await settles(HEAD, ["KOS", LONG, "Read outside text"], "a long name");
    await shoot("long");
    await show();

    // Out of reach: said in KOS's place, the name kept, nothing it cannot do offered.
    outOfReach(true);
    await settles(HEAD, ["Can't reach KOS", NAME, ""], "out of reach");
    expect(await read(`[!!document.querySelector(".chat-head-open"), document.querySelector(".chat-head-btn").disabled]`)).toEqual([false, true]);
    await shoot("away");
    outOfReach(false);
    await settles(`document.querySelector(".chat-head-line").innerText.trim()`, "KOS", "back");

    // Paired with two: which one is on the line, over the browser's own list.
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(`kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=TEST-TWO`)}, name: "Test Chrome" })`);
    await until(() => lines.has("dev_two"));
    await settles(`document.querySelectorAll(".kos-picker option").length`, 2, "two to pick from");
    expect(await read(`document.querySelector(".kos-picker > span").textContent`)).toMatch(/^KOS · /);
    await shoot("several");

    // KOS lets the pairing go: why is under the header, with what mends it.
    for (const [id, line] of lines) {
      forgotten.add(id);
      line.close(1001, "KOS is stopping");
    }
    await settles(`document.querySelector(".kos-picker > span").textContent`, "Not connected", "its pairing gone");
    await settles(`document.querySelector(".panel-trouble")?.innerText.replace(/\\s+/g, " ").trim() ?? ""`, "KOS removed this Chrome. Pair again", "why");
    await shoot("refused");
    // Chrome may refuse to open it: then where to press is said in its place.
    await read(`void (chrome.action.openPopup = () => Promise.reject(new Error("no")), document.querySelector(".panel-trouble button").click())`);
    await settles(`document.querySelector(".panel-trouble p").innerText`, "Press KOS in Chrome's toolbar to pair again.", "where to press");
    await read(`void (chrome.action.openPopup = () => ((window.OPENED = true), Promise.resolve()), document.querySelector(".panel-trouble button").click())`);
    expect(await read("window.OPENED")).toBe(true);
  }, 90_000);
});
