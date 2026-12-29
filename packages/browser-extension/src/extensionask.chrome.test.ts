import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, events, hellos, openPage, popup, startExtension, stopExtension, until } from "../test/extensionrig.js";

/**
 * An ask in the side panel, in a real Chrome at a panel's width: every line
 * the host sends with it can be reached above its Approve. Skipped without a
 * Chrome or a build.
 */

const ASK = {
  id: "a1",
  tool: "browser.act",
  title: "Click the button “Place order”",
  place: "In your Chrome on portal.example.com",
  said: "Placing the flour order you asked for on Monday, 20 kg at the usual price.",
  notice: "KOS read portal.example.com, so it asks before acting on a page, even in Auto.",
  warns: true,
  after: "After reading: portal.example.com",
  detached: "The chat that asked has stopped; approving runs it now and the result goes to its chat.",
  detail: "acts on a checkout or payment page",
  post: `Open 8 to 2 this weekend. ${"Rye, brioche and rolls. ".repeat(20)}Last line of the post.`,
  args: JSON.stringify({ actions: [{ click: "@e12" }] }),
};

describe.skipIf(!READY)("an ask in the side panel", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("has every line it came with reachable above Approve, inside a panel's width", async () => {
    const panel = await openPage(`chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}/panel.html`);
    const read = <T>(expression: string): Promise<T> => devtools.evaluate(panel, expression) as Promise<T>;
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 680, deviceScaleFactor: 1, mobile: false }, panel);
    await until(() => events.some((e) => e.name === "chat.open"));
    await call("chat.show", { conversation: "c1", chat: "c1", title: "Weekend post", messages: [{ role: "you", text: "Order the flour" }], takesChat: true });
    const expiresAt = Date.now() + 600_000;
    const ask = async (approval: Record<string, unknown>): Promise<void> => {
      expect(await call("chat.ask", { approval: { ...approval, expiresAt } })).toMatchObject({ ok: true });
      for (let i = 0; i < 100 && !(await read("!!document.querySelector('.kos-ask-yes')")); i++) await until(() => false, 100);
      await until(() => false, 600);
    };
    /** Scrolled to, the element holding these words is what is seen there; and how far down the card it stands. */
    const reached = (words: string): Promise<{ seen: boolean; fits: boolean; above: boolean }> =>
      read(`(async () => {
        const card = document.querySelector(".kos-ask"), words = ${JSON.stringify(words)};
        const el = [...card.querySelectorAll("p, pre")].find((e) => e.textContent.includes(words) && !e.closest(".collapse"));
        if (!el) return { seen: false, fits: false, above: false };
        el.scrollIntoView({ block: "end", behavior: "instant" });
        await new Promise((r) => setTimeout(r, 120));
        const box = el.getBoundingClientRect(), at = document.elementFromPoint(box.left + 12, box.bottom - 8);
        return { seen: !!at && el.contains(at), fits: box.left >= 0 && box.right <= innerWidth && el.scrollHeight <= el.clientHeight + 1, above: box.bottom <= card.querySelector(".kos-ask-yes").getBoundingClientRect().top };
      })()`);
    const whole = { seen: true, fits: true, above: true };

    // A fixed post is drawn in the title's place, so it is asked with and without one.
    await ask({ ...ASK, post: undefined });
    for (const line of [ASK.title, ASK.place, ASK.said, ASK.notice, ASK.after, ASK.detached]) expect(await reached(line), line).toEqual(whole);
    expect(await read("document.querySelector('.kos-ask-notice').classList.contains('kos-ask-detached')")).toBe(true);
    await call("chat.settled", { approval: "a1" });
    for (let i = 0; i < 100 && (await read("!!document.querySelector('.kos-ask')")); i++) await until(() => false, 100);
    await ask({ ...ASK, id: "a2" });
    for (const line of ["Last line of the post.", ASK.notice, ASK.after, ASK.detached]) expect(await reached(line), line).toEqual(whole);

    // Blocks take the post's place: the long one opens in place, to its last line.
    await call("chat.settled", { approval: "a2" });
    for (let i = 0; i < 100 && (await read("!!document.querySelector('.kos-ask')")); i++) await until(() => false, 100);
    const size = `${ASK.post.length} characters`;
    await ask({ ...ASK, id: "a3", blocks: [{ label: "Post", text: ASK.post, size }, { label: "With", text: "to: shop", hidden: "1 value hidden", code: true }] });
    expect(await read("document.querySelectorAll('.kos-ask-post').length")).toBe(0);
    expect(await read("document.querySelector('.kos-ask-block-more').textContent")).toBe(`Show all, ${size}`);
    expect(await read("document.querySelector('.kos-ask-block-hidden').textContent")).toBe("1 value hidden");
    await read("void document.querySelector('.kos-ask-block-more').click()");
    for (const line of ["Last line of the post.", "to: shop", ASK.said, ASK.notice]) expect(await reached(line), line).toEqual(whole);

    // Its own words for why are a press away, and Approve is reached under it all.
    await read("void document.querySelector('.ask-details-toggle').click()");
    await until(() => false, 600);
    expect(await read<string>("document.querySelector('.ask-details-why').innerText")).toContain(ASK.detail);
    const yes = await read<boolean>(`(async () => {
      const yes = document.querySelector(".kos-ask-yes");
      yes.scrollIntoView({ block: "end", behavior: "instant" });
      await new Promise((r) => setTimeout(r, 120));
      const box = yes.getBoundingClientRect();
      return yes.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) && box.right <= innerWidth;
    })()`);
    expect(yes).toBe(true);
  }, 60_000);

  it("gives a key's yes marked, takes back a card whose yes KOS did not take, and lets no second Enter press its Approve", async () => {
    const panel = await openPage(`chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}/panel.html`);
    const read = <T>(expression: string): Promise<T> => devtools.evaluate(panel, expression) as Promise<T>;
    const drawn = async (there: boolean): Promise<void> => {
      for (let i = 0; i < 100 && (await read<boolean>("!!document.querySelector('.kos-ask-yes:not(:disabled)')")) !== there; i++) await until(() => false, 50);
      expect(await read("!!document.querySelector('.kos-ask-yes:not(:disabled)')")).toBe(there);
    };
    const enter = async (): Promise<void> => {
      for (const type of ["rawKeyDown", "char", "keyUp"]) await devtools.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "char" ? { text: "\r" } : {}) }, panel);
    };
    const toCard = (): Promise<unknown> => read("void document.querySelector('.kos-ask').focus()");
    const decided = (): unknown[] => events.filter((e) => e.name === "chat.decide").map((e) => e.data);
    await until(() => events.some((e) => e.name === "chat.open"));
    expect(hellos.at(-1)).toMatchObject({ keyed: 1 });
    await call("chat.show", { conversation: "c1", chat: "c1", title: "Weekend post", messages: [{ role: "you", text: "Write the menu" }], takesChat: true });
    const plain = { id: "a1", tool: "files.write", title: "Write menus/weekend.md", args: JSON.stringify({ path: "menus/weekend.md" }), expiresAt: Date.now() + 600_000, barred: null };
    await call("chat.ask", { approval: plain });
    await drawn(true);
    await until(() => false, 700);
    await toCard();
    await enter();
    await until(() => decided().length > 0);
    expect(decided()).toEqual([{ approval: "a1", approved: true, keyed: true }]);
    await drawn(false);

    // KOS found something there since and did not take it: the card is back, says what it is, and can be decided again.
    const bar = { reason: "replaces a file that is there", category: "deletes" };
    await call("chat.ask", { approval: { ...plain, barred: bar, refused: "Not approved yet: replaces a file that is there.", buttonNote: "Press Approve to approve.", must: [{ id: "bar", role: "weigh", tone: "warn", text: "It deletes or cancels something: replaces a file that is there." }] } });
    await drawn(true);
    expect(await read("document.querySelector('.kos-ask-bar').innerText")).toContain("replaces a file that is there");
    expect(await read("document.querySelector('.kos-ask-state').innerText")).toBe("Not approved yet.");
    await until(() => false, 700);
    // The focus was handed to it: a key says so and decides nothing, until the owner has gone to it.
    await enter();
    expect(await read("document.querySelector('.kos-ask').innerText")).toContain("Read it, then Tab to decide.");
    await read("void document.activeElement.blur()");
    await toCard();
    await enter();
    await enter();
    expect(await read("document.activeElement.className")).toContain("kos-ask-yes");
    await until(() => false, 300);
    expect(decided()).toHaveLength(1);
    await until(() => false, 700);
    // Read, and pressed with the keyboard: the button's own press.
    await enter();
    await until(() => decided().length > 1);
    expect(decided()[1]).toEqual({ approval: "a1", approved: true });
  }, 40_000);
});
