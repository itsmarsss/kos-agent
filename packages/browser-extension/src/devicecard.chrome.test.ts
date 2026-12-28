import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, devtools, lines, popup, startExtension, stopExtension, until } from "../test/extensionrig.js";

/**
 * What the popup says of a KOS and in its settings is the table KOS for Mac
 * says too (packages/shared/fixtures/devicecard.json; CardWordsTests holds
 * the Mac to it), read off the built extension in a real Chrome.
 */
interface Row { name: string; detail?: string; choices?: string[]; only?: string }
interface Asked { words: string; keep: string; go: string }
interface Form { title: string; hint: string }
const table = JSON.parse(readFileSync(new URL("../../shared/fixtures/devicecard.json", import.meta.url), "utf8")) as {
  here: { chrome: Record<string, string> };
  menu: { head: string; up: string[]; held: string[]; ruled: string[] };
  confirm: { stopAsking: Asked; unpair: Asked };
  pair: { first: Form; another: Form; again: Form };
  settings: { section: string; rows: Row[] }[];
};
const here = (words: string): string => Object.entries({ ...table.here.chrome, host: new URL(base).host, name: "Test Chrome" }).reduce((said, [name, is]) => said.replaceAll(`{${name}}`, is), words);

const words = (selector: string): Promise<unknown> => devtools.evaluate(popup, `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const sees = async (js: string): Promise<void> => {
  let seen: unknown;
  for (let i = 0; i < 100 && !seen; i++) {
    seen = await devtools.evaluate(popup, `!!(${js})`).catch(() => undefined);
    if (!seen) await until(() => false, 50);
  }
  expect(seen, js).toBeTruthy();
};
const press = (selector: string, text: string): Promise<void> => sees(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)}); b?.click(); return !!b; })()`);
const more = async (): Promise<void> => {
  await sees("!document.querySelector('.kos-menu-row')");
  await devtools.evaluate(popup, "document.querySelector('.kos-more').click()");
  await sees("document.querySelectorAll('.kos-menu-row').length === 5");
};
const form = async (is: Form): Promise<void> => {
  await sees("document.querySelector('.pair-form')");
  expect(await words(".pair-form > strong, .pair-form .hint")).toEqual([here(is.title), here(is.hint)]);
};

describe.skipIf(!READY)("the shared table of the card and the settings, in the popup", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("is the menu, what it asks, and each pairing form", async () => {
    await devtools.send("Page.bringToFront", {}, popup);
    await sees("document.querySelector('.kos-card .pill')?.textContent === 'Connected'");
    await more();
    expect(await words(".kos-menu-head")).toEqual([here(table.menu.head)]);
    expect(await words(".kos-menu-row")).toEqual(table.menu.up);
    expect(await words(".kos-menu-row.is-divided")).toEqual(table.menu.ruled);
    expect(await words(".kos-menu-row.is-danger")).toEqual([table.menu.up.at(-1)]);
    for (const [row, asked] of [[table.menu.up[0]!, table.confirm.stopAsking], [table.menu.up.at(-1)!, table.confirm.unpair]] as const) {
      if (row !== table.menu.up[0]) await more();
      await press(".kos-menu-row", row);
      await sees("document.querySelector('.confirm')");
      expect(await words(".confirm p, .confirm .btn")).toEqual([here(asked.words), asked.keep, asked.go]);
      await press(".confirm .btn", asked.keep);
      await sees("!document.querySelector('.confirm')");
    }
    await more();
    await press(".kos-menu-row", "Disconnect");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Disconnected'");
    await more();
    expect(await words(".kos-menu-row")).toEqual(table.menu.held);
    await press(".kos-menu-row", "Connect");
    await sees("document.querySelector('.kos-card .pill').textContent === 'Connected'");
    await press(".btn", "Add a KOS");
    await form(table.pair.another);
    await press(".pair-form .btn", "Cancel");
    await sees("!document.querySelector('.pair-form')");
    lines.get("dev_test")!.close(4003, "unknown device: KOS has no device by this id; pair again");
    await press(".kos-reason .btn", "Pair again");
    await form(table.pair.again);
    await press(".pair-form .btn", "Cancel");
    await sees("!document.querySelector('.pair-form')");
    await more();
    await press(".kos-menu-row", "Unpair");
    await press(".confirm .btn", "Unpair");
    await sees("!document.querySelector('.kos-card')");
    await form(table.pair.first);
  }, 60_000);

  it("is the settings, every section and row in its order", async () => {
    // A site the owner always allows, as the worker would say it: without one, that section is not there.
    await devtools.evaluate(popup, "void (() => { const send = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = async (m) => { const r = await send(m); if (r?.value?.settings) r.value.settings.grantedSites = { dev_test: ['https://trails.example.com'] }; return r; }; })()");
    await sees("(() => { document.querySelector('[aria-label=Settings]')?.click(); return document.querySelector('.page-head') && document.querySelector('.page .tags'); })()");
    // A section's label, then what its rows hold: the name, the line under it and its choices; Always allowed has its button alone.
    const said = await devtools.evaluate(popup, "[...document.querySelectorAll('.stack:has(> .page-head) :is(.label, .setting-name, .setting-desc, .setting-ctl .chips button, .tags + .row .btn)')].map((e) => e.textContent.trim())");
    const meant = table.settings.flatMap(({ section, rows }) => [here(section), ...rows.filter((row) => row.only !== "mac").flatMap((row) => [row.name, ...(row.detail ? [here(row.detail)] : []), ...(row.choices ?? [])])]);
    expect(said).toEqual(meant);
  }, 60_000);
});
