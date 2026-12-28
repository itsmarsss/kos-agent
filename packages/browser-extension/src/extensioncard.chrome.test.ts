import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, devtools, lines, popup, startExtension, stopExtension, unpaired, until } from "../test/extensionrig.js";
import { fresh, press, says, sees } from "../test/workrig.js";

/**
 * The popup's card for each KOS, in a real Chrome against a KOS played here:
 * the menu, what each choice asks first, and why a line is down. Run on the
 * built extension, as extension.chrome.test.ts is. With KOS_SNAPSHOT_DIR,
 * pictures of each state in both themes.
 */
const SHOTS = process.env["KOS_SNAPSHOT_DIR"];
const words = (selector: string): Promise<unknown> => devtools.evaluate(popup, `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.innerText)`);
/** What the popup's own tab would hide: the page beside it, as Chrome's popup sits over one. */
const over = (title: string, url: string): Promise<unknown> => devtools.evaluate(popup, `void (chrome.tabs.query = async () => [{ id: 1, title: ${JSON.stringify(title)}, url: ${JSON.stringify(url)} }])`);
/** The popup's own size, twice as sharp, or as tall as its page. Set before a menu is opened: a resize shuts one. */
const sized = async (height = 580): Promise<void> => {
  await devtools.evaluate(popup, `void (document.body.style.height = "${height}px")`);
  await devtools.send("Emulation.setDeviceMetricsOverride", { width: 392, height, deviceScaleFactor: 2, mobile: false }, popup);
};
const shoot = async (name: string, height = 580): Promise<void> => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await devtools.send("Page.bringToFront", {}, popup);
  if (height !== 580) await sized(height);
  for (const theme of ["dark", "light"]) {
    await devtools.evaluate(popup, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
    await until(() => false, 700);
    const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, popup)) as { data: string };
    writeFileSync(join(SHOTS, `${name}-${theme}.png`), Buffer.from(data, "base64"));
  }
};

describe.skipIf(!READY)("a KOS's card in the popup", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("keeps what may be done with it in one menu, and asks before it stops asking or unpairs", async () => {
    await fresh();
    await sees("document.querySelector('.kos-card .pill')?.textContent === 'Connected'");
    expect(await words(".kos-card strong, .kos-card .line-text span, .kos-card .pill")).toEqual([new URL(base).host, "Asks first", "Connected"]);
    // The pill alone with one KOS: nothing beside it.
    await sees("document.querySelector('.head-status').innerText === 'Connected'");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await sees("document.querySelectorAll('.kos-menu-row').length === 5");
    expect(await words(".kos-menu-row")).toEqual(["Ask before each session", "Dashboard", "Change address", "Disconnect", "Unpair"]);
    expect(await devtools.evaluate(popup, "document.querySelector('.kos-menu').innerText.includes('As Test Chrome')")).toBe(true);
    expect(await devtools.evaluate(popup, "document.querySelector('[role=menuitemcheckbox]').getAttribute('aria-checked')")).toBe("true");
    await press(".kos-menu-row", "Ask before each session");
    await sees("document.querySelector('.confirm')");
    expect((await says({ type: "state" })).value.kos[0]).toMatchObject({ askFirst: true });
    await press(".confirm .btn", "Keep asking");
    await sees("!document.querySelector('.confirm')");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Ask before each session");
    await press(".confirm .btn", "Stop asking");
    await sees("document.querySelector('.kos-card .line-text span').textContent === 'Its approvals decide' && !document.querySelector('.confirm')");

    // Held: one reason, one button, and the same in the menu.
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Disconnect");
    await sees("document.querySelector('.kos-reason p')?.textContent === \"KOS can't reach this Chrome.\"");
    await until(() => false, 500);
    expect(await words(".kos-reason .btn")).toEqual(["Connect"]);
    await press(".kos-reason .btn", "Connect");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Connected' && !document.querySelector('.kos-reason')");

    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Unpair");
    await sees("document.querySelector('.confirm')");
    expect(unpaired.size).toBe(0);
    await press(".confirm .btn", "Unpair");
    await sees("document.querySelector('.pair-form') && !document.querySelector('.kos-card')");
    await until(() => unpaired.has("dev_test"));
    expect([...unpaired]).toEqual(["dev_test"]);
  }, 60_000);

  it("says why its line is down with the one thing that puts it right, for every reason KOS gives", async () => {
    await fresh();
    lines.get("dev_test")!.close(4009, "replaced");
    await sees("document.querySelector('.kos-reason') && document.querySelectorAll('.kos-card .pill').length === 1");
    expect(await words(".kos-card .pill, .kos-reason p, .kos-reason .btn")).toEqual(["Elsewhere", "Another copy of KOS for Chrome took the line.", "Try now"]);
    // Nobody to give a tab to.
    await over("Trail map and conditions", "https://trails.example.com/map");
    await sees("[...document.querySelectorAll('.btn--wide')].some((b) => b.textContent === 'Give this tab to KOS' && b.disabled)");
    await press(".kos-reason .btn", "Try now");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Connected'");
    await sees("[...document.querySelectorAll('.btn--wide')].some((b) => b.textContent === 'Give this tab to KOS' && !b.disabled)");
    lines.get("dev_test")!.close(4010, "protocol version: KOS speaks protocol 2; update this app");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Update'");
    await until(() => false, 500);
    expect(await words(".kos-reason p, .kos-reason .btn")).toEqual(["KOS speaks a newer protocol. Update KOS for Chrome."]);
  }, 60_000);

  it.runIf(SHOTS)("is drawn as approved", async () => {
    await fresh();
    await over("Trail map and conditions", "https://trails.example.com/map");
    // KOS's name in the pictures, not the test's port.
    const named = (): Promise<unknown> => devtools.evaluate(popup, `void (() => { const swap = (n) => { if (n.nodeType === 3 && n.data.includes("127.0.0.1")) n.data = n.data.replace(/127\\.0\\.0\\.1:\\d+/g, "kos.example.ts.net"); n.childNodes.forEach(swap); }; new MutationObserver(() => swap(document.body)).observe(document.body, { childList: true, subtree: true, characterData: true }); swap(document.body); })()`);
    await named();
    await sized();
    await until(() => false, 2_300);
    await shoot("home");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await shoot("menu");
    await press(".kos-menu-row", "Ask before each session");
    await shoot("stop-asking");
    await press(".confirm .btn", "Keep asking");
    await until(() => false, 500);
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Unpair");
    await shoot("unpair");
    await press(".confirm .btn", "Cancel");
    await until(() => false, 500);
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Change address");
    await sees("document.querySelector('.kos-card input')");
    await devtools.evaluate(popup, "(() => { const i = document.querySelector('.kos-card input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'https://kos.example.ts.net'); i.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await shoot("address");
    await press(".kos-card .btn", "Cancel");
    // Every reason, on the one card.
    for (const [name, word, code, reason] of [["elsewhere", "Elsewhere", 4009, "replaced"], ["update", "Update", 4010, "protocol 2"], ["not-paired", "Not paired", 4003, "unknown device: KOS has no device by this id; pair again"]] as const) {
      await says({ type: "connect", id: "dev_test" });
      await until(() => false, 2_500);
      await sees("document.querySelector('.kos-card .pill').textContent === 'Connected'");
      lines.get("dev_test")!.close(code, reason);
      await sees(`document.querySelector('.kos-card .state-pill:last-of-type').textContent === ${JSON.stringify(word)}`);
      await until(() => false, 600);
      await shoot(name);
    }
    await says({ type: "disconnect", id: "dev_test" });
    await sees("document.querySelector('.kos-reason p')?.textContent.startsWith(\"KOS can't\")");
    await shoot("disconnected");
    await says({ type: "connect", id: "dev_test" });
    // Two of them.
    await says({ type: "pair", link: `kos-device://pair?url=${encodeURIComponent(base.replace("127.0.0.1", "localhost"))}&code=test-two`, name: "Test Chrome" });
    await sees("document.querySelectorAll('.kos-card').length === 2");
    await until(() => false, 1_500);
    await shoot("two");
    // Two sites the owner always allows, as the worker would say them.
    await devtools.evaluate(popup, "void (() => { const send = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = async (m) => { const r = await send(m); if (r?.value?.settings) { r.value.settings.grantedSites = { dev_test: ['https://trails.example.com', 'https://shop.example.com'] }; r.value.kos.length = 1; } return r; }; })()");
    await devtools.evaluate(popup, `document.querySelector("[aria-label=Settings]").click()`);
    await sees("document.querySelector('.page-head')");
    await until(() => false, 1_000);
    await sees("document.querySelector('.page .tags')");
    const height = Number(await devtools.evaluate(popup, "document.querySelector('.popup-page').scrollHeight"));
    await shoot("settings", height);
  }, 120_000);

  /** An address that takes the line and says nothing, typed on the card's form and tried: a trial there lasts until it is let go of. */
  const tryingSilent = async (): Promise<{ trying: Set<Socket>; shut: () => void }> => {
    const trying = new Set<Socket>();
    const silent = createServer((s) => void trying.add(s.on("error", () => undefined).on("close", () => trying.delete(s)).resume()));
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", "Change address");
    await sees("document.querySelector('.kos-card input')");
    await typed(".kos-card input", at);
    await sees("!document.querySelector('.kos-card .btn--primary').disabled");
    await devtools.evaluate(popup, "document.querySelector('.kos-card .btn--primary').click()");
    await until(() => trying.size > 0);
    expect(trying.size).toBeGreaterThan(0);
    return { trying, shut: () => (silent.close(), trying.forEach((s) => s.destroy())) };
  };
  const typed = (selector: string, text: string): Promise<unknown> =>
    devtools.evaluate(popup, `(() => { const i = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const asks = async (row: string): Promise<void> => {
    await sees("!document.querySelector('.kos-menu-row')");
    await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
    await press(".kos-menu-row", row);
    await sees("document.querySelector('.confirm')");
  };

  it("tries an address through a question asked meanwhile, and no longer than its form is there", async () => {
    await fresh();
    const { trying, shut } = await tryingSilent();
    try {
      for (const [row, keep] of [["Unpair", "Cancel"], ["Ask before each session", "Keep asking"]] as const) {
        await asks(row);
        await press(".confirm .btn", keep);
        await sees("!document.querySelector('.confirm')");
      }
      expect(trying.size).toBeGreaterThan(0);
      expect(await words(".kos-card .btn")).toEqual(["Cancel", "Change"]);
      await press(".kos-card .btn", "Cancel");
      await sees("!document.querySelector('.kos-card input')");
      // Well before a trial gives up by itself.
      await until(() => trying.size === 0, 2_000);
      expect(trying.size).toBe(0);
      expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ url: base, link: "online" })]);
    } finally {
      shut();
    }
  }, 60_000);

  it("unpairs a KOS whose address is being tried, the trial left to tell it, and says no more of it", async () => {
    await fresh();
    const { trying, shut } = await tryingSilent();
    try {
      await asks("Unpair");
      await press(".confirm .btn", "Unpair");
      await sees("!document.querySelector('.kos-card')");
      expect(unpaired.has("dev_test")).toBe(true);
      await until(() => false, 500);
      expect(trying.size).toBeGreaterThan(0);
      expect(await devtools.evaluate(popup, "/meanwhile|Cancelled/.test(document.body.innerText)")).toBe(false);
    } finally {
      shut();
    }
  }, 60_000);

  it("pairs again at its own address alone, asking first where another KOS answers there", async () => {
    await says({ type: "askFirst", id: "dev_test", on: false });
    await fresh();
    lines.get("dev_test")!.close(4003, "unknown device: KOS has no device by this id; pair again");
    await press(".kos-reason .btn", "Pair again");
    await sees("document.querySelector('.pair-form input')");
    expect(await devtools.evaluate(popup, "[...document.querySelectorAll('.pair-form input')].map((i) => [i.value, i.disabled])")).toEqual([[base, true], ["", false], ["Test Chrome", false]]);
    // That KOS's link goes in with the code; another's does not.
    const code = ".pair-form .pair-fields input";
    await typed(code, "kos-device://pair?url=https%3A%2F%2Fwork.example.ts.net&code=AAAA-BBBB");
    await sees("document.querySelector('.pair-note.error')?.textContent === 'That link is for work.example.ts.net.'");
    expect(await devtools.evaluate(popup, `[document.querySelector('.pair-form input').value, document.querySelector(${JSON.stringify(code)}).value]`)).toEqual([base, ""]);
    await typed(code, `kos-device://pair?url=${encodeURIComponent(base)}&code=TEST-AGAIN`);
    await sees(`document.querySelector(${JSON.stringify(code)}).value === 'TEST-AGAIN'`);
    await shoot("card-pair-again");
    await press(".pair-form .btn", "Pair");
    await sees("!document.querySelector('.pair-form')");
    expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ id: "dev_again", askFirst: false })]);
    await says({ type: "pair", url: base, code: "TEST-OTHER", name: "Test Chrome" });
    expect((await says({ type: "state" })).value.kos).toEqual([expect.objectContaining({ id: "dev_other", askFirst: true })]);
  }, 60_000);
});
