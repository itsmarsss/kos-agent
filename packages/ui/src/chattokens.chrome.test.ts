import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, pause } from "./chromepage.js";
import { go, page, startPhone } from "./phone.fixture.js";

/** What a chat has used, in its head and on its working line, on a phone and at a desk, in a real Chrome (the kit's ChatTokens). */

const { raw, value, until } = page;
const size = (width: number, height: number, mobile = true): Promise<unknown> => raw("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
const CHAT = "/project/bakery/bakery%3Aweekend-menu";
const LONG = "The weekend menu for the whole bakery and its two market stalls";

const open = async (route = CHAT): Promise<void> => {
  await go(route);
  await until(`!!document.querySelector(".chat-tokens") && document.querySelectorAll(".chats-thread .bubble").length > 0`);
};
const tell = (event: object): Promise<unknown> => value(`(window.SOCKET.tell(${JSON.stringify({ channel: "events", event })}), true)`);
interface Box { left: number; right: number; width: number; height: number }
const box = (selector: string): Promise<Box> => value(`(({ left, right, width, height }) => ({ left, right, width, height }))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);

describe.skipIf(!CHROME)("what a chat has used, in a real Chrome", () => {
  beforeAll(startPhone, 90_000);
  afterAll(() => page.stop());

  it("costs the head no height, keeps a finger's 44 px, and leaves a long name its place at 375 px, with large text and on its side", async () => {
    for (const [width, height, text] of [[375, 667, 100], [390, 844, 100], [390, 844, 200], [844, 390, 100]] as const) {
      await size(width, height);
      await open();
      await value(`(document.documentElement.style.fontSize = "${text}%", document.querySelector(".chat-head-name > span").textContent = ${JSON.stringify(LONG)}, true)`);
      await pause(50);
      const at = `${width}x${height} ${text}%`;
      const [head, figure, words] = [await box(".chat-head"), await box(".chat-tokens"), await box(".chat-head-who")];
      expect(head.height, at).toBeLessThanOrEqual(57);
      expect(figure.height, at).toBeGreaterThanOrEqual(44);
      expect(figure.width, at).toBeGreaterThanOrEqual(44);
      expect(words.right, at).toBeLessThanOrEqual(figure.left);
      expect(words.width, at).toBeGreaterThan(90);
      // The name's press is its own up to the figure.
      expect(await value(`[${words.left + 60}, ${figure.left + 4}].map((x) => document.elementFromPoint(x, 28)?.closest(".chat-head-who, button")?.className)`), at).toEqual(["chat-head-who", "chat-tokens"]);
      expect(await value(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".chat-tokens-words > *")].every((e) => e.scrollWidth <= e.clientWidth + 1)`), at).toBe(true);
    }
  }, 90_000);

  it("says what the turn has used as it goes, on the working line, which says new alone where there is no room", async () => {
    await size(390, 844);
    await open();
    await tell({ kind: "turn-start", conversationId: "bakery:weekend-menu", said: "go" });
    await until(`!!document.querySelector(".live-head")`);
    expect(await value(`!!document.querySelector(".live-end > b")`)).toBe(false);
    const line = await box(".live-head");
    const use = (input: number, cached: number) => ({ input, cached, output: 100, agents: 0 });
    await tell({ kind: "tokens", conversationId: "bakery:weekend-menu", tokens: { chat: use(41_200, 700_000), turn: use(3_000, 88_000) } });
    await until(`!!document.querySelector(".live-end > b")`);
    expect(await value(`[[...document.querySelectorAll(".live-end > :not(.live-elapsed)")].map((e) => e.textContent).join(""), document.querySelector(".chat-tokens").textContent]`)).toEqual(["3.1k new · 88.0k cached", "41.3k new700k cached"]);
    expect((await box(".live-head")).height).toBe(line.height);
    /** Whether a part of the figure is within the line. */
    const seen = (part: string): Promise<boolean> => value(`(() => { const l = document.querySelector(".live-end").getBoundingClientRect(), p = document.querySelector(".live-end > ${part}").getBoundingClientRect(); return p.top >= l.top - 2 && p.bottom <= l.bottom + 2 && p.left >= l.left - 1 && p.right <= Math.min(l.right + 1, innerWidth); })()`);
    expect([await seen("b"), await seen("i")]).toEqual([true, true]);
    await value(`(document.documentElement.style.fontSize = "200%", true)`);
    await pause(50);
    expect([await seen(".live-elapsed"), await seen("b"), await seen("i")]).toEqual([true, true, false]);
    // The longest it gets, on the narrowest phone.
    await size(320, 640);
    await value(`(document.documentElement.style.fontSize = "", true)`);
    await tell({ kind: "tokens", conversationId: "bakery:weekend-menu", tokens: { chat: use(41_200, 700_000), turn: use(888_000, 88_800_000) } });
    await pause(100);
    expect([await seen(".live-elapsed"), await seen("b")]).toEqual([true, true]);
    expect((await box(".live-head")).height).toBe(line.height);
  }, 60_000);

  it("opens as a sheet on a phone and a card at a desk, whole in the window", async () => {
    for (const [width, height, mobile, sheet] of [[390, 844, true, true], [1240, 720, false, false]] as const) {
      await size(width, height, mobile);
      await open("/project/bakery/project%3Abakery");
      await value(`(document.querySelector(".chat-tokens").click(), true)`);
      await until(`!!document.querySelector(".token-table")`);
      await pause(500);
      expect(await value(`!!document.querySelector(".kos-menu--sheet .token-table")`)).toBe(sheet);
      const card = await value<{ top: number; bottom: number; left: number; right: number }>(`document.querySelector(".kos-menu:has(.token-table)").getBoundingClientRect().toJSON()`);
      expect([card.top >= 0, card.left >= 0, card.right <= width, card.bottom <= height + 1], `${width}`).toEqual([true, true, true, true]);
      expect(await value(`document.querySelector(".token-window").textContent`)).toContain("183k of 200k · 92%");
    }
  }, 60_000);
});
