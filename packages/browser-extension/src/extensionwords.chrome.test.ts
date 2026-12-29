import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, call, clockIn, devtools, events, lines, openWithClock, popup, startExtension, stopExtension, until, welcoming } from "../test/extensionrig.js";
import { MIC, chatting, extensionPage, restartWorker, shooting, slowed, toFront } from "../test/panelrig.js";
import { TAKE_MS } from "./went.js";

/**
 * What was said in the side panel, in a real Chrome against a KOS played
 * here: always with the chat it was said in, however KOS answers it, or does
 * not.
 */
describe.skipIf(!READY)("where the owner's words are", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("sends each message to the chat it was said in, whichever is shown by the time KOS has it", async () => {
    const panel = await chatting(true);
    // Said before any chat was shown: for the one KOS has open.
    expect(events.find((e) => e.name === "chat.send")?.data).not.toHaveProperty("chat");
    const { say } = await slowed(panel);
    const BOX = "document.querySelector('textarea').value";
    const reads = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(panel, expression)) !== wanted; i++) await until(() => false, 50);
      expect(await devtools.evaluate(panel, expression), expression).toBe(wanted);
    };
    const show = async (conversation: string, takesChat = true): Promise<void> => {
      expect(await call("chat.show", { conversation, title: conversation, messages: [], ...(takesChat ? { takesChat } : {}) })).toMatchObject({ ok: true });
      await reads("document.querySelector('.chat-head').innerText.includes(" + JSON.stringify(conversation) + ")", true);
    };
    const enter = "document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))";
    const type = async (text: string, then = ""): Promise<void> => {
      await devtools.evaluate(panel, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, panel);
      await reads(BOX, text);
      await devtools.evaluate(panel, `void (${enter}${then})`);
    };
    /** What reached KOS since, once this many have: the words, and the chat they name. */
    const went = async (from: number, n: number): Promise<unknown[]> => {
      const since = (): typeof events => events.filter((e) => e.name === "chat.send").slice(from);
      await until(() => since().length >= n);
      return since().map((e) => [e.data["text"], e.data["chat"]]);
    };
    const count = (): number => events.filter((e) => e.name === "chat.send").length;
    await toFront(panel);
    await show("chrome:owner");

    // Send, then New chat in the same breath: each names the chat shown when it was pressed, and what follows /new is the new one's, which has no name yet.
    let from = count();
    await type("water the plants", ", document.querySelector('.chat-head button[aria-label=\"New chat\"]').click()");
    await type("and the lawn");
    expect(await went(from, 3)).toEqual([["water the plants", "chrome:owner"], ["/new", "chrome:owner"], ["and the lawn", null]]);
    await show("c2");
    from = count();
    await type("feed the cat");
    expect(await went(from, 1)).toEqual([["feed the cat", "c2"]]);

    // The chat they were for is gone: back in the box in sight, with why. Nothing else is waited on less for it.
    const clear = async (): Promise<void> => {
      await devtools.evaluate(panel, "document.querySelector('textarea').select()");
      await devtools.evaluate(panel, "document.execCommand('delete')");
      await reads(BOX, "");
    };
    expect(await call("chat.status", { chat: null, conversation: null, said: "and the lawn", error: "Not sent: that chat is gone.", gone: true })).toMatchObject({ ok: true });
    await reads("document.body.innerText.includes('Not sent: that chat is gone.')", true);
    await reads(BOX, "and the lawn");
    await clear();
    // Given back by a chat that is there still, while another is shown: back in its own box, not in this one's.
    expect(await call("chat.status", { chat: "chrome:owner", conversation: "chrome:owner", said: "water the plants", error: "Not sent: Stop was pressed before KOS read this.", unread: "water the plants" })).toMatchObject({ ok: true });
    await reads("document.body.innerText.includes('Not sent: Stop was pressed before KOS read this. Kept in chrome:owner.')", true);
    await reads(BOX, "");
    await show("chrome:owner");
    await reads(BOX, "water the plants");
    await clear();

    // KOS itself moves the chat with Send pressed and the last words late: they go to the chat they were said in.
    const late = async (words: string, to: string, takesChat: boolean): Promise<void> => {
      await devtools.evaluate(panel, `${MIC}.click()`);
      await reads("!!document.querySelector('.composer-heard')", true);
      await say(words);
      await reads("document.querySelector('.composer-heard')?.innerText", words);
      await devtools.evaluate(panel, "void (window.__speech.at(-1).stop = () => undefined)");
      await devtools.evaluate(panel, `${MIC}.click()`);
      await show(to, takesChat);
    };
    from = count();
    await late("prune the roses", "c2", true);
    expect(await went(from, 1)).toEqual([["prune the roses", "chrome:owner"]]);
    await reads(BOX, "");

    // A KOS that reads no name would run them in the chat it has open: they wait in the box of theirs.
    await show("c2", false);
    from = count();
    await late("mow the lawn", "chrome:owner", false);
    await until(() => false, 300);
    expect(count()).toBe(from);
    await reads(BOX, "");
    await show("c2", false);
    await reads(BOX, "mow the lawn");
  }, 60_000);

  it("keeps the owner's words in one place, whichever way they go", async () => {
    const panel = await chatting();
    const { say } = await slowed(panel);
    const forward = await clockIn(panel);
    await toFront(panel);
    const read = (expression: string): Promise<unknown> => devtools.evaluate(panel, expression);
    const settles = async (expression: string, wanted: unknown, what: string): Promise<void> => {
      for (let i = 0; i < 300 && (await read(expression)) !== wanted; i++) await until(() => false, 50);
      expect(await read(expression), `${what}: ${expression}`).toEqual(wanted);
    };
    const BOX = "document.querySelector('textarea').value";
    const TITLE = "document.querySelector('.chat-head').innerText";
    const show = async (conversation: string | null, title = conversation ?? "none", more: Record<string, unknown> = {}): Promise<void> => {
      expect(await call("chat.show", { conversation, title, messages: [], takesChat: true, ...more })).toMatchObject({ ok: true });
      await settles(`${TITLE}.includes(${JSON.stringify(title)})`, true, title);
    };
    const status = (data: Record<string, unknown>): Promise<Record<string, unknown>> => call("chat.status", { conversation: data["chat"] ?? null, ...data });
    const typed = async (text: string): Promise<void> => {
      await read("document.querySelector('textarea').focus()");
      const was = String(await read(BOX));
      await devtools.send("Input.insertText", { text }, panel);
      await settles(BOX, was + text, text);
    };
    const count = (): number => events.filter((e) => e.name === "chat.send").length;
    const enter = async (): Promise<void> => {
      const from = count();
      await read("void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => count() > from);
    };
    /** What a chat's box holds once shown, then left empty for the next way. */
    const inBox = async (chat: string): Promise<unknown> => {
      await show(chat);
      await until(() => false, 100);
      const held = await read(BOX);
      await read("document.querySelector('textarea').select()");
      await read("document.execCommand('delete')");
      await settles(BOX, "", chat);
      return held;
    };
    const unread = { error: "Not sent: Stop was pressed before KOS read this." };
    const gone = { error: "Not sent: that chat is gone.", gone: true };
    /** As KOS says it: one thing, the panel's answer to it, then the next; the chat shown long enough to be slow to draw. */
    const LONG = Array.from({ length: 300 }, (_, i) => [{ role: "you", text: `question ${i}` }, { role: "kos", text: `**Answer** ${i}:\n\n- one\n- two\n\n\`\`\`js\nlet x = ${i};\n\`\`\`` }]).flat();
    const moved = async (...then: Record<string, unknown>[]): Promise<void> => {
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 6 }, panel);
      expect(await call("chat.show", { conversation: "kitchen", title: "kitchen", messages: LONG, takesChat: true, gone: "garden" })).toMatchObject({ ok: true });
      for (const data of then) await status(data);
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 1 }, panel);
      await settles(`${TITLE}.includes("kitchen")`, true, "moved to kitchen");
    };
    const pause = (ms = 60): Promise<void> => until(() => false, ms);
    const LINE = "document.querySelector('.panel-line')?.innerText ?? ''";
    /** KOS has had its time to say it took them, and has not. */
    const untaken = async (says: string): Promise<void> => {
      await forward(TAKE_MS);
      await settles(LINE, says, "given back unanswered");
    };
    // Each way out: what KOS does once the words went from Garden, what is said of it, and where they are then.
    const ways: { name: string; walk: (words: string) => Promise<unknown>; says?: string; garden?: string; kitchen?: string }[] = [
      { name: "sent, the chat left", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen")) },
      { name: "refused in sight", walk: async (said) => status({ chat: "garden", said, unread: said, ...unread }), says: unread.error, garden: "all" },
      { name: "refused, the chat left", walk: async (said) => (await show("kitchen"), await status({ chat: "garden", said, unread: said, ...unread })), says: `${unread.error} Kept in garden.`, garden: "all" },
      { name: "failed, the chat left", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen"), await status({ chat: "garden", said, error: "The model failed" })), says: "The model failed. Kept in garden.", garden: "all" },
      { name: "failed, the chat left and come back to", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await show("kitchen"), await show("garden"), await status({ chat: "garden", said, error: "The model failed." })), says: "The model failed.", garden: "all" },
      { name: "the chat gone", walk: async (said) => moved({ chat: "garden", said, ...gone }), says: gone.error, kitchen: "all" },
      { name: "the chat gone after KOS took them", walk: async (said) => (await status({ chat: "garden", said, taken: true }), await moved({ chat: "garden", said, ...gone })), says: gone.error, kitchen: "all" },
      { name: "never taken, the chat left", walk: async () => (await show("kitchen"), await forward(TAKE_MS)), says: "Not sent: kept in garden.", garden: "all" },
      { name: "never taken, though KOS says something else meanwhile", walk: async () => (await status({ chat: "garden", story: "› Looking", said: "Summarize this page" }), await forward(TAKE_MS)), says: "Not sent", garden: "all" },
      // Back in the box as KOS never answered, and then KOS gives them back as well: once, with why.
      { name: "never taken, then refused in sight", walk: async (said) => (await untaken("Not sent"), await status({ chat: "garden", said, unread: said, ...unread, back: "l1" })), says: unread.error, garden: "all" },
      { name: "never taken, then refused, the chat left", walk: async (said) => (await show("kitchen"), await untaken("Not sent: kept in garden."), await status({ chat: "garden", said, unread: said, ...unread, back: "l2" })), says: `${unread.error} Kept in garden.`, garden: "all" },
      { name: "never taken, then the chat gone", walk: async (said) => (await show("kitchen"), await untaken("Not sent: kept in garden."), await status({ chat: "garden", said, ...gone, back: "l3" })), says: gone.error, kitchen: "all" },
    ];
    const found: unknown[] = [];
    const wanted: unknown[] = [];
    for (const [i, { name, walk, says, garden, kitchen }] of ways.entries()) {
      const words = `water plant ${i}`;
      await show("garden");
      await typed(words);
      await enter();
      await walk(words);
      const said = says === undefined ? "true" : `(${LINE}) === ${JSON.stringify(says)}`;
      for (let j = 0; j < 300 && !(await read(said)); j++) await until(() => false, 50);
      const told = await read(said);
      found.push({ name, told, garden: await inBox("garden"), kitchen: await inBox("kitchen") });
      wanted.push({ name, told: true, garden: garden ? words : "", kitchen: kitchen ? words : "" });
    }
    expect(found).toEqual(wanted);

    // Why, then where, whole at the narrowest the panel goes, however long the chat's name.
    await show("garden", "The garden's watering and planting plan for spring");
    await typed("water the plants");
    await enter();
    await status({ chat: "garden", said: "water the plants", taken: true });
    await show("kitchen");
    await status({ chat: "garden", said: "water the plants", error: "The model failed." });
    const NOTE = "document.querySelector('.panel-line')";
    await settles(`${NOTE}?.innerText`, "The model failed. Kept in The garden's watering and planting plan for spring.", "why and where");
    await shooting(panel)("kept-in-320", 320);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 520, deviceScaleFactor: 1, mobile: false }, panel);
    await pause(300);
    expect(await read(`(() => { const n = ${NOTE}, r = n.getBoundingClientRect(), box = document.querySelector('.composer').getBoundingClientRect(); return [n.scrollWidth <= n.clientWidth, n.scrollHeight <= n.clientHeight, r.left >= 0 && r.right <= innerWidth, r.bottom <= box.top || r.top >= box.bottom, document.documentElement.scrollWidth <= innerWidth]; })()`)).toEqual([true, true, true, true, true]);
    await devtools.send("Emulation.clearDeviceMetricsOverride", {}, panel);
    expect(await inBox("garden")).toBe("water the plants");

    // Changed on the dashboard as they waited, their chat gone: they come back as changed.
    await show("garden");
    await typed("water the mint");
    await enter();
    await status({ chat: "garden", said: "water the mint", taken: true });
    await moved({ chat: "garden", said: "water the mint", unread: "water the mint, twice", ...gone });
    await settles(BOX, "water the mint, twice", "changed, and the chat gone");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["water the mint, twice", ""]);

    // Another KOS talked to meanwhile: back at theirs, words it never took come back to their chat.
    await show("garden");
    await typed("water the fern");
    await enter();
    const second = `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=TEST-TWO`;
    await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(second)}, name: "Test Chrome" })`);
    await until(() => lines.has("dev_two"));
    const PICKER = "document.querySelector('.kos-picker select')";
    const talkTo = async (id: string): Promise<void> => {
      await settles(`!!${PICKER}?.querySelector('option[value="${id}"]')`, true, `${id} to pick`);
      const opened = events.filter((e) => e.name === "chat.open").length;
      await read(`(() => { const s = ${PICKER}; s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      await until(() => events.filter((e) => e.name === "chat.open").length > opened);
    };
    await talkTo("dev_two");
    expect(await call("chat.show", { conversation: "elsewhere", title: "elsewhere", messages: [], takesChat: true }, lines.get("dev_two")!)).toMatchObject({ ok: true });
    await settles(`${TITLE}.includes("elsewhere")`, true, "another KOS's chat");
    expect(await read(BOX)).toBe("");
    await talkTo("dev_test");
    await show("kitchen");
    await forward(TAKE_MS);
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", true, "never taken, another KOS between");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["", "water the fern"]);

    // Sent right behind the picker, words are for the KOS they were typed to; what the other KOS heard is told apart by its line.
    await show("garden");
    await typed("prune the fig");
    const other: string[] = [];
    lines.get("dev_two")!.on("message", (data) => other.push(String(data)));
    const from = count();
    await read(`(() => { const s = ${PICKER}; s.value = "dev_two"; s.dispatchEvent(new Event("change", { bubbles: true })); document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); })()`);
    await until(() => count() > from && other.some((m) => m.includes("chat.open")));
    expect([events.filter((e) => e.name === "chat.send").at(-1)?.data, other.filter((m) => m.includes("chat.send"))]).toMatchObject([{ chat: "garden", text: "prune the fig" }, []]);
    expect(await call("chat.show", { conversation: "elsewhere", title: "elsewhere", messages: [], takesChat: true }, lines.get("dev_two")!)).toMatchObject({ ok: true });
    await settles(`${TITLE}.includes("elsewhere")`, true, "the KOS picked");
    // Given back while no panel shows their KOS, they are not had: KOS keeps them. Said again they are, once, though said twice,
    // and whether this panel knows them or they are from before it opened.
    const figs = { chat: "garden", said: "prune the fig", unread: "prune the fig", ...unread, back: "b1" };
    const pears = { chat: "orchard", said: "pick the pears", ...gone, back: "b2" };
    for (const words of [figs, pears]) expect(await status(words)).toMatchObject({ ok: false, error: { code: "no_panel" } });
    await talkTo("dev_test");
    await show("kitchen");
    for (const words of [figs, pears, figs, pears]) expect(await status(words)).toMatchObject({ ok: true });
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["pick the pears", "prune the fig"]);

    // Typed on in the chat that is gone: that draft comes along with the words that went.
    await show("garden");
    await typed("water the plants");
    await enter();
    await typed("and the lawn");
    await moved({ chat: "garden", said: "water the plants", ...gone });
    await settles(BOX, "water the plants\nand the lawn", "the draft of a chat that is gone");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["water the plants\nand the lawn", ""]);

    // The chat gone with nothing on its way: what was typed there comes along all the same; from a chat only left, it stays.
    await show("garden");
    await typed("mow the lawn");
    await show("kitchen");
    await settles(BOX, "", "a chat only left");
    await show("garden");
    await settles(BOX, "mow the lawn", "come back to");
    await show("kitchen", "kitchen", { gone: "garden" });
    await settles(BOX, "mow the lawn", "a chat deleted in sight");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["mow the lawn", ""]);

    // Several given back stand in the order they were said, ahead of what was typed since: refused one by one, at once
    // or a moment apart; never taken, each in its own time; and the chat gone under them.
    const three = async (between = (): Promise<void> => pause(0)): Promise<void> => {
      await show("garden");
      for (const words of ["one", "two", "three"]) {
        await typed(words);
        await enter();
        await between();
      }
      await typed("since");
    };
    const inOrder = "one\ntwo\nthree\nsince";
    for (const apart of [0, 60, 400]) {
      await three();
      for (const said of ["one", "two", "three"]) {
        await status({ chat: "garden", said, unread: said, ...unread });
        await pause(apart);
      }
      await settles(BOX, inOrder, `refused ${apart} ms apart`);
      expect(await inBox("garden")).toBe(inOrder);
    }
    // And in a box out of sight, with what draws the panel held up as a busy queue does.
    await read(`void ((post) => { window.__free = () => void (MessagePort.prototype.postMessage = post); MessagePort.prototype.postMessage = function (...a) { setTimeout(() => post.apply(this, a), 40); }; })(MessagePort.prototype.postMessage)`);
    for (const apart of [0, 16, 60]) {
      await three();
      await show("kitchen");
      for (const said of ["one", "two", "three"]) {
        await status({ chat: "garden", said, unread: said, ...unread });
        await pause(apart);
      }
      expect(await inBox("garden"), `refused ${apart} ms apart, out of sight`).toBe(inOrder);
    }
    await read("window.__free()");
    await three();
    for (const said of ["three", "one", "two"]) {
      await status({ chat: "garden", said, unread: said, ...unread });
      await pause();
    }
    await settles(BOX, inOrder, "refused in another order");
    expect(await inBox("garden")).toBe(inOrder);
    await three();
    await moved(...["one", "two", "three"].map((said) => ({ chat: "garden", said, ...gone })));
    await settles(BOX, inOrder, "the chat gone under three");
    expect([await inBox("kitchen"), await inBox("garden")]).toEqual([inOrder, ""]);
    await three(() => forward(700));
    await forward(TAKE_MS);
    await settles(BOX, inOrder, "never taken, each late in its own time");

    // KOS had them after all: out of a box nobody touched since, whatever else it holds; a touched one keeps them.
    await status({ chat: "garden", said: "two", taken: true });
    await settles(BOX, "one\nthree\nsince", "two was taken, late");
    await status({ chat: "garden", said: "three", taken: true });
    await settles(BOX, "one\nsince", "three was taken, late");
    await typed(" and more");
    await settles(BOX, "one\nsince and more", "typed on");
    await status({ chat: "garden", said: "one", taken: true });
    await settles("document.body.innerText.includes('KOS took that after all.')", true, "a touched box");
    expect(await inBox("garden")).toBe("one\nsince and more");
    // Taken late and then failed, it comes back, once.
    await status({ chat: "garden", said: "two", error: "The model failed." });
    await settles(BOX, "two", "failed after a late taken");
    expect(await inBox("garden")).toBe("two");

    // Refused between the press on New chat and the chat it makes: in the box of the chat it was said in, not the new one's.
    await show("garden");
    await typed("rake the leaves");
    await enter();
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await pause();
    await typed("for the new one");
    await status({ chat: "garden", said: "rake the leaves", unread: "rake the leaves", ...unread });
    await pause();
    await settles(BOX, "for the new one", "a refusal while a new chat is made");
    await show("c4");
    expect([await inBox("c4"), await inBox("garden")]).toEqual(["for the new one", "rake the leaves"]);

    // Said as its chat was left, which had the same words from before: that older line is not these, which come back.
    const before = { messages: [{ role: "you", text: "yes", at: 5 }, { role: "kos", text: "Noted.", at: 6 }] };
    await show("garden", "garden", before);
    const sentBy = count();
    await read(`${MIC}.click()`);
    await settles("!!document.querySelector('.composer-heard')", true, "listening");
    await say("yes");
    await settles("document.querySelector('.composer-heard')?.innerText", "yes", "heard");
    await read("void (window.__speech.at(-1).stop = () => undefined)");
    await read(`${MIC}.click()`);
    await show("kitchen");
    await until(() => count() > sentBy);
    expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ text: "yes", chat: "garden" });
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", false, "the note before, gone");
    await forward(TAKE_MS);
    await settles("document.body.innerText.includes('Not sent: kept in garden.')", true, "never taken, though the chat has an older one");
    await show("garden", "garden", before);
    await pause(200);
    await settles(BOX, "yes", "the same words as an older line");
    // The turn on that older line, told again as the line is back, is not on these.
    await status({ chat: "garden", said: "yes", taken: true, command: false, since: 4 });
    // Nor is the end of that turn, which names its words too.
    await status({ chat: "garden", said: "yes", story: null });
    await pause(200);
    expect(await read(BOX)).toBe("yes");
    // There after all, the older one trimmed as it landed.
    await show("garden", "garden", { messages: [{ role: "you", text: "yes", at: 9 }, { role: "kos", text: "Noted.", at: 10 }] });
    await settles(BOX, "", "known by its time");

    // A New chat KOS never made: what is said next is for the chat in sight, once that is known.
    const last = (): unknown[] => [events.filter((e) => e.name === "chat.send").at(-1)?.data["text"], events.filter((e) => e.name === "chat.send").at(-1)?.data["chat"]];
    await show("garden");
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await forward(TAKE_MS);
    await settles(LINE, "Not sent", "/new lost");
    expect(await inBox("garden")).toBe("");
    await typed("feed the cat");
    await enter();
    expect(last()).toEqual(["feed the cat", "garden"]);
    await status({ chat: "garden", said: "feed the cat", taken: true });

    // Typed while a New chat is on its way: it is the new one's, and what the old one's box held stays there.
    await show("garden");
    await typed("water the plants");
    await read(`document.querySelector('.chat-head button[aria-label="New chat"]').click()`);
    await settles(BOX, "", "the new chat's own box");
    await typed("and the lawn");
    await show("c3");
    await settles(BOX, "and the lawn", "typed for the new chat");
    expect([await inBox("c3"), await inBox("garden")]).toEqual(["and the lawn", "water the plants"]);

    // Send pressed on a recording, and the chat left while KOS turns it to words: to the chat they were said in.
    await read(
      `(() => {
        navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
        window.MediaRecorder = class extends EventTarget { state = "recording"; mimeType = "audio/webm"; start() {} stop() { this.state = "inactive"; const e = new Event("dataavailable"); e.data = new Blob(["words ".repeat(4000)]); this.dispatchEvent(e); this.ondataavailable?.(e); const end = new Event("stop"); this.dispatchEvent(end); this.onstop?.(end); } };
      })()`,
    );
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: false } })`)).toMatchObject({ ok: true });
    expect(await call("chat.voice", { transcribe: true })).toMatchObject({ ok: true });
    await settles(`!!${MIC}`, true, "the microphone");
    const turned = (): typeof events => events.filter((e) => e.name === "voice.transcribe");
    for (const answer of [{ text: "prune the roses" }, { error: "The model is busy." }]) {
      await show("garden");
      const from = count();
      const asked = turned().length;
      await read(`${MIC}.click()`);
      await settles("!!document.querySelector('.composer-heard')", true, "recording");
      await read(`${MIC}.click()`);
      await until(() => turned().length > asked);
      await show("kitchen");
      expect(await call("chat.heard", { call: turned().at(-1)!.data["call"], ...answer })).toMatchObject({ ok: true });
      if (answer.text !== undefined) {
        await until(() => count() > from);
        expect(last()).toEqual([answer.text, "garden"]);
        expect(events.filter((e) => e.name === "chat.send").at(-1)?.data).toMatchObject({ voice: true });
      } else {
        await settles("document.querySelector('.voice-note')?.innerText.includes('The model is busy.') ?? false", true, "a recording that came to nothing");
        expect(count()).toBe(from);
      }
      expect([await inBox("kitchen"), await inBox("garden")]).toEqual(["", ""]);
    }
  }, 90_000);

  it("never waits forever: words KOS does not take come back, and a KOS that never shows the chat is said to", async () => {
    const first = await chatting();
    const forward = await clockIn(first);
    await devtools.evaluate(
      first,
      `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'are you there'); ta.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => document.querySelector('.send').click(), 50); })()`,
    );
    await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === "are you there"));
    const reads = async (page: string, expression: string, wanted: string, looks = 100): Promise<void> => {
      for (let i = 0; i < looks && !String(await devtools.evaluate(page, expression)).includes(wanted); i++) await until(() => false, 50);
      expect(await devtools.evaluate(page, expression)).toContain(wanted);
    };
    const error = "document.querySelector('.panel-line')?.innerText ?? ''";
    // KOS has twelve seconds, written out here, so that a limit changed by mistake is seen: not at nine, and by thirteen.
    await forward(9_000);
    await until(() => false, 100);
    expect(await devtools.evaluate(first, error)).toBe("");
    await forward(4_000);
    await reads(first, error, "Not sent");
    expect(await devtools.evaluate(first, "document.querySelector('textarea').value")).toBe("are you there");
    // A second panel, on a KOS that will never show it the chat: connected, so waited on for it.
    const second = await openWithClock(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html?again')")));
    await until(() => events.filter((e) => e.name === "chat.open").length > 1);
    await until(() => false, 300);
    // It has six seconds to show it.
    await second.forward(3_500);
    await until(() => false, 100);
    expect(await devtools.evaluate(second.page, "document.body.innerText")).not.toContain("This KOS cannot talk here yet");
    await second.forward(4_000);
    // Looked for a moment only: the look itself goes by the same clock.
    await reads(second.page, "document.body.innerText", "This KOS cannot talk here yet", 30);
  }, 40_000);

  it("is Connecting, not a KOS that cannot talk, while one that says it shows its chats has not shown this one", async () => {
    welcoming.chat = true;
    const old = lines.get("dev_test");
    old?.close();
    await until(() => lines.get("dev_test") !== old);
    const { page, forward } = await openWithClock(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html')")));
    await until(() => events.some((e) => e.name === "chat.open"));
    await until(() => false, 300);
    const head = "document.querySelector('.chat-head').innerText";
    const reads = async (wanted: boolean): Promise<void> => {
      for (let i = 0; i < 30 && String(await devtools.evaluate(page, head)).includes("Connecting") !== wanted; i++) await until(() => false, 50);
      expect(String(await devtools.evaluate(page, head)).includes("Connecting")).toBe(wanted);
    };
    await reads(false);
    await forward(7_500);
    await reads(true);
    await shooting(page)("starting");
    expect(await devtools.evaluate(page, "document.body.innerText")).not.toContain("cannot talk here yet");
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [] })).toMatchObject({ ok: true });
    await reads(false);
  }, 40_000);

  it("asks a KOS that never shows the chat what became of words sent to it, and gives back in their time those it says nothing of", async () => {
    welcoming.chat = true;
    const old = lines.get("dev_test");
    old?.close();
    await until(() => lines.get("dev_test") !== old);
    const { page, forward } = await openWithClock(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html')")));
    await until(() => events.some((e) => e.name === "chat.open"));
    const ids: string[] = [];
    for (const text of ["it has these", "it says nothing of these"]) {
      await devtools.evaluate(page, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, page);
      await devtools.evaluate(page, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === text));
      ids.push(String(events.find((e) => e.name === "chat.send" && e.data["text"] === text)!.data["mid"]));
    }
    const box = (): Promise<unknown> => devtools.evaluate(page, "document.querySelector('textarea').value");
    await forward(6_500);
    await until(() => events.some((e) => e.name === "chat.standing"));
    expect(events.find((e) => e.name === "chat.standing")!.data["mids"]).toEqual(ids);
    expect(await call("chat.standing", { asked: [ids[0]], standings: { [ids[0]!]: { standing: "waiting" } } })).toMatchObject({ ok: true });
    await until(() => false, 200);
    expect(await box()).toBe("");
    await forward(7_000);
    for (let i = 0; i < 60 && (await box()) === ""; i++) await until(() => false, 50);
    expect(await box()).toBe("it says nothing of these");
    await forward(20_000);
    await until(() => false, 200);
    expect(await box()).toBe("it says nothing of these");
  }, 40_000);

  it("asks about words sent once the chat was late too before it gives them back, gives them up when KOS had them, and sends them again under the id they had", async () => {
    welcoming.chat = true;
    const old = lines.get("dev_test");
    old?.close();
    await until(() => lines.get("dev_test") !== old);
    const { page, forward } = await openWithClock(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html')")));
    await until(() => events.some((e) => e.name === "chat.open"));
    const box = (): Promise<unknown> => devtools.evaluate(page, "document.querySelector('textarea').value");
    const reads = async (wanted: string): Promise<void> => {
      for (let i = 0; i < 100 && (await box()) !== wanted; i++) await until(() => false, 50);
      expect(await box()).toBe(wanted);
    };
    const enter = (): Promise<unknown> => devtools.evaluate(page, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
    const type = async (text: string): Promise<void> => {
      await devtools.evaluate(page, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, page);
    };
    const sends = (text: string): Record<string, unknown>[] => events.filter((e) => e.name === "chat.send" && e.data["text"] === text).map((e) => e.data);
    const asks = (): unknown[] => events.filter((e) => e.name === "chat.standing").map((e) => e.data["mids"]);
    const had = (id: string, standing: string): Promise<unknown> => call("chat.standing", { asked: [id], standings: { [id]: { standing } } });

    // The chat is late once those said before are asked about, which KOS has.
    await type("said before");
    await enter();
    await until(() => sends("said before").length === 1);
    await forward(6_500);
    await until(() => asks().length === 1);
    expect(await had(String(sends("said before")[0]!["mid"]), "waiting")).toMatchObject({ ok: true });
    await type("said late");
    await enter();
    await until(() => sends("said late").length === 1);
    const id = String(sends("said late")[0]!["mid"]);
    await forward(12_500);
    await until(() => asks().length === 2);
    expect(asks()[1]).toEqual([id]);
    await until(() => false, 200);
    expect(await box()).toBe("");
    await forward(12_500);
    await reads("said late");

    // Sent again as it is, before KOS says a thing: the same message, which it runs once.
    await enter();
    await until(() => sends("said late").length === 2);
    expect(sends("said late")[1]).toMatchObject({ mid: id, again: true });
    await reads("");
    await forward(12_500);
    await until(() => asks().length === 3);
    await forward(12_500);
    await reads("said late");

    // The panel closed and opened again: the box has it still, and it is the same message yet.
    await devtools.send("Page.reload", {}, page);
    await until(() => false, 300);
    await reads("said late");
    await enter();
    await until(() => sends("said late").length === 3);
    expect(sends("said late")[2]).toMatchObject({ mid: id, again: true });
    await reads("");
    await forward(6_500);
    await until(() => asks().length === 4);
    await forward(12_500);
    await reads("said late");

    // KOS had it after all: out of a box nobody touched.
    expect(await had(id, "waiting")).toMatchObject({ ok: true });
    await reads("");

    // Touched, the box is the owner's, and what they send from it is a message of its own.
    await type("said later");
    await enter();
    await until(() => sends("said later").length === 1);
    const other = String(sends("said later")[0]!["mid"]);
    await forward(12_500);
    await until(() => asks().length === 5);
    await forward(12_500);
    await reads("said later");
    await type(" still");
    await reads("said later still");
    expect(await had(other, "waiting")).toMatchObject({ ok: true });
    await until(() => false, 200);
    expect(await box()).toBe("said later still");
    await enter();
    await until(() => sends("said later still").length === 1);
    expect(sends("said later still")[0]!["mid"]).not.toBe(other);
    expect(sends("said later still")[0]).not.toHaveProperty("again");

    // It ran and failed: why is said, the words stay, and sent again they are a new message.
    const failed = String(sends("said later still")[0]!["mid"]);
    await forward(12_500);
    await until(() => asks().length === 6);
    await forward(12_500);
    await reads("said later still");
    expect(await call("chat.standing", { asked: [failed], standings: { [failed]: { standing: "failed", why: "The model failed." } } })).toMatchObject({ ok: true });
    for (let i = 0; i < 100 && !(await devtools.evaluate(page, "document.body.innerText.includes('The model failed.')")); i++) await until(() => false, 50);
    expect(await devtools.evaluate(page, "document.body.innerText.includes('The model failed.')")).toBe(true);
    expect(await box()).toBe("said later still");
    await enter();
    await until(() => sends("said later still").length === 2);
    expect(sends("said later still")[1]!["mid"]).not.toBe(failed);
  }, 60_000);

  it("gives words back to the panel that sent them after the worker was started anew, whichever panel it finds first", async () => {
    const first = await chatting();
    const second = await extensionPage("/panel.html#second");
    await until(() => events.filter((e) => e.name === "chat.open").length > 1);
    expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }] })).toMatchObject({ ok: true });
    const BOX = "document.querySelector('textarea').value";
    const reads = async (page: string, what: string, is: unknown): Promise<void> => {
      for (let i = 0; i < 100 && (await devtools.evaluate(page, what)) !== is; i++) await until(() => false, 50);
      expect(await devtools.evaluate(page, what), what).toBe(is);
    };
    for (const page of [first, second]) {
      await reads(page, "document.body.innerText.includes('It is a shop.')", true);
      // What the panel tells a worker that finds it again.
      await devtools.evaluate(page, "void ((real) => (chrome.runtime.connect = (...a) => { const p = real(...a); const post = p.postMessage.bind(p); p.postMessage = (m) => { if (m.type === 'hello') window.__hello = m; post(m); }; return p; }))(chrome.runtime.connect.bind(chrome.runtime))");
    }
    // Whichever comes back first, one of the two is not the sender.
    for (const [from, other, words] of [[second, first, "use the Visa"], [first, second, "and gift wrap it"]] as const) {
      const about = { chat: "chrome:owner", conversation: "chrome:owner", said: words };
      await toFront(from);
      await devtools.evaluate(from, "document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text: words }, from);
      await devtools.evaluate(from, "void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => events.some((e) => e.name === "chat.send" && e.data["text"] === words));
      expect(await call("chat.status", { ...about, taken: true, command: false })).toMatchObject({ ok: true });
      await reads(other, `document.body.innerText.includes(${JSON.stringify(words)})`, true);
      const line = lines.get("dev_test");
      for (const page of [first, second]) await devtools.evaluate(page, "void (window.__hello = undefined)");
      await restartWorker();
      for (const page of [first, second]) await reads(page, "window.__hello?.type", "hello");
      expect(await devtools.evaluate(from, "window.__hello.sent")).toEqual([words]);
      expect(await devtools.evaluate(other, "window.__hello.sent")).toEqual([]);
      await until(() => lines.get("dev_test") !== line);
      await until(() => false, 300);
      expect(await call("chat.status", { ...about, error: "Not sent: Stop was pressed before KOS read this.", unread: words }, lines.get("dev_test"))).toMatchObject({ ok: true });
      await reads(from, BOX, words);
      // As typed, and on their way nowhere: neither panel waits on them. In front, since a line leaves a hidden page only once it is seen.
      for (const page of [other, from]) {
        await toFront(page);
        await reads(page, `!!document.querySelector('.composer-mark') || [...document.querySelectorAll('.msg--you')].some((m) => m.innerText.includes(${JSON.stringify(words)}))`, false);
      }
      expect(await devtools.evaluate(other, BOX)).toBe("");
      await devtools.evaluate(from, `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    }
  }, 60_000);

  it("runs a message once, whenever the line is cut: KOS is asked by its id, and only its word brings the words back", async () => {
    const panel = await chatting();
    await slowed(panel);
    const forward = await clockIn(panel);
    await toFront(panel);
    const read = (expression: string): Promise<unknown> => devtools.evaluate(panel, expression);
    const settles = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 200 && (await read(expression)) !== wanted; i++) await until(() => false, 50);
      expect(await read(expression), expression).toEqual(wanted);
    };
    const BOX = "document.querySelector('textarea').value";
    const DRAWN = "document.querySelectorAll('.thread .msg--you').length";
    const all = (name: string): Record<string, unknown>[] => events.filter((e) => e.name === name).map((e) => e.data);
    const show = (messages: unknown[] = []): Promise<unknown> => call("chat.show", { conversation: "c1", title: "Garden", messages, takesChat: true, ids: true });
    const say = async (text: string): Promise<string> => {
      const n = all("chat.send").length;
      await read("document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, panel);
      await read("void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => all("chat.send").length > n);
      return String(all("chat.send").at(-1)!["mid"]);
    };
    /** KOS hears no more of it until it is asked, and answers as it stands. */
    const asked = async (id: string, standing?: Record<string, unknown>): Promise<void> => {
      const n = all("chat.standing").length;
      await forward(TAKE_MS + 100);
      await until(() => all("chat.standing").length > n);
      expect(all("chat.standing").at(-1)).toEqual({ mids: [id] });
      expect(await read("document.body.innerText.includes('Not sent')")).toBe(false);
      await call("chat.standing", { asked: [id], standings: standing ? { [id]: standing } : {} });
    };
    await show();
    await settles("document.querySelector('.chat-head').innerText.includes('Garden')", true);

    // Had, however far it got: it stands where it was, and nothing comes back.
    for (const standing of ["waiting", "running", "heard", "answered"]) {
      const id = await say(`water ${standing}`);
      await asked(id, { standing, chat: "c1" });
      await settles(BOX, "");
      await show([{ role: "you", text: `water ${standing}`, mid: id }, { role: "kos", text: "Done." }]);
      await settles("document.querySelectorAll('.thread').length && document.body.innerText.split('water " + standing + "').length - 1", 1);
    }
    // KOS was restarted as it ran: it says so, and the words are its own still.
    const cut = await say("prune the roses");
    await asked(cut, { standing: "failed", chat: "c1", why: "KOS was restarted." });
    await settles("document.body.innerText.includes('KOS was restarted.')", true);
    await settles(BOX, "");
    // Never had, or not run: the owner's again, and sent again it is another message.
    for (const standing of [undefined, { standing: "notrun", chat: "c1" }]) {
      const lost = await say("mow the lawn");
      await asked(lost, standing);
      await settles(BOX, "mow the lawn");
      await settles("document.body.innerText.includes('Not sent')", true);
      await read("document.querySelector('textarea').select()");
      await read("document.execCommand('delete')");
      expect(await say("mow the lawn")).not.toBe(lost);
      const again = String(all("chat.send").at(-1)!["mid"]);
      await call("chat.status", { chat: "c1", conversation: "c1", held: false, said: "mow the lawn", mid: again, taken: true, command: false });
      await show([{ role: "you", text: "mow the lawn", mid: again }, { role: "kos", text: "Done." }]);
      await settles(DRAWN, 1);
    }

    // The panel closed with one unanswered: the next asks KOS of it, and has the words where it never had them, once however often it opens.
    const open = await say("feed the cat");
    for (const n of [1, 2]) {
      const before = all("chat.standing").length;
      await devtools.send("Page.reload", {}, panel);
      await until(() => false, 300);
      await settles("document.readyState", "complete");
      await show();
      if (n === 1) {
        await until(() => all("chat.standing").length > before);
        expect(all("chat.standing").at(-1)).toEqual({ mids: [open] });
        await call("chat.standing", { asked: [open], standings: {} });
      }
      await settles(BOX, "feed the cat");
    }
  }, 90_000);

  it("says what became of a turn it did not see end, in the chat's name where that is not in sight, and keeps nothing for a KOS unpaired", async () => {
    const panel = await chatting();
    await slowed(panel);
    const forward = await clockIn(panel);
    await toFront(panel);
    const read = (expression: string): Promise<unknown> => devtools.evaluate(panel, expression);
    const settles = async (expression: string, wanted: unknown): Promise<void> => {
      for (let i = 0; i < 200 && (await read(expression)) !== wanted; i++) await until(() => false, 50);
      expect(await read(expression), expression).toEqual(wanted);
    };
    const tell = (message: Record<string, unknown>): Promise<unknown> => read(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
    const has = (words: string): string => `document.body.innerText.includes(${JSON.stringify(words)})`;
    const all = (name: string): Record<string, unknown>[] => events.filter((e) => e.name === name).map((e) => e.data);
    const show = (conversation: string, messages: unknown[] = []): Promise<unknown> => call("chat.show", { conversation, title: conversation === "c1" ? "Garden" : "Kitchen", messages, takesChat: true, ids: true });
    const say = async (text: string): Promise<string> => {
      const n = all("chat.send").length;
      await read("document.querySelector('textarea').focus()");
      await devtools.send("Input.insertText", { text }, panel);
      await read("void document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
      await until(() => all("chat.send").length > n);
      return String(all("chat.send").at(-1)!["mid"]);
    };
    const STOP = "document.querySelector('.send--stop')?.getAttribute('aria-disabled')";
    await show("c1");
    await settles(has("Garden"), true);

    // The line goes with its turn running, which fails meanwhile: a press of Stop would wait for it, and nothing is Thinking once KOS is back, which says why.
    const cut = await say("water the beds");
    await call("chat.status", { chat: "c1", conversation: "c1", held: false, said: "water the beds", mid: cut, taken: true, command: false });
    await settles(STOP, "false");
    await tell({ type: "disconnect", id: "dev_test" });
    await settles(STOP, "false");
    const before = lines.get("dev_test");
    await tell({ type: "connect", id: "dev_test" });
    await until(() => lines.get("dev_test") !== undefined && lines.get("dev_test") !== before);
    await show("c1", [{ role: "you", text: "water the beds", mid: cut }]);
    await settles("document.querySelector('.send--stop') === null", true);
    await settles("document.querySelector('.chat-head').innerText.includes('Garden')", true);
    const n = all("chat.standing").length;
    for (let i = 0; i < 100 && all("chat.standing").length === n; i++) {
      await forward(500);
      await until(() => false, 50);
    }
    expect(all("chat.standing").at(-1)).toEqual({ mids: [cut] });
    await call("chat.standing", { asked: [cut], standings: { [cut]: { standing: "failed", chat: "c1", why: "The model is down." } } });
    await settles(has("The model is down."), true);

    // One in a chat since left, by its chat's name.
    const left = await say("mow the lawn");
    await show("c2");
    await settles("document.querySelector('.chat-head').innerText.includes('Kitchen')", true);
    await call("chat.status", { chat: "c1", conversation: "c1", held: false, said: "mow the lawn", mid: left, story: null, error: "The model is down." });
    await until(() => all("chat.standing").at(-1)?.["mids"]?.toString() === left);
    await call("chat.standing", { asked: [left], standings: { [left]: { standing: "failed", chat: "c1", why: "The model is down." } } });
    await settles(has("Garden: The model is down."), true);

    // Drawn once as its turn ran, it is held no more: why is said all the same.
    const first = await say("feed the cat");
    await show("c2", [{ role: "you", text: "feed the cat", mid: first }]);
    await show("c1");
    await settles("document.querySelector('.chat-head').innerText.includes('Garden')", true);
    await call("chat.status", { chat: "c2", conversation: "c2", held: false, said: "feed the cat", mid: first, story: null, error: "It ran out." });
    await settles(has("Kitchen: It ran out."), true);
    await show("c2");
    await settles("document.querySelector('.chat-head').innerText.includes('Kitchen')", true);

    // Given back into the box, the words are kept; their KOS unpaired, they are not.
    const lost = await say("feed the cat");
    await call("chat.standing", { asked: [lost], standings: { [lost]: { standing: "notrun", chat: "c2", why: "KOS is halted." } } });
    await settles("document.querySelector('textarea').value", "feed the cat");
    await settles(has("KOS is halted."), true);
    await settles("(localStorage.getItem('kos.unsent') ?? '').includes('feed the cat')", true);
    await tell({ type: "unpair", id: "dev_test" });
    await forward(2_100);
    await settles("localStorage.getItem('kos.unsent')", null);
  }, 90_000);
});
