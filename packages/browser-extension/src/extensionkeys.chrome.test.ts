import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, devtools, forgotten, hostRaw, keys, lines, popup, rawKey, startExtension, stopExtension, unpaired, until } from "../test/extensionrig.js";
import { restartWorker } from "../test/panelrig.js";

/**
 * Unpairing, pairing again and the keys kept, in a real Chrome against a KOS
 * played here.
 */
describe.skipIf(!READY)("the pairing's key", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  const pairBy = (code: string): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "pair", link: ${JSON.stringify(`kos-device://pair?url=${encodeURIComponent(base)}&code=${code}`)}, name: "Test Chrome" })`);
  const unpairFirst = (): Promise<unknown> => devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unpair", id: "dev_test" })`);
  type Shown = { id: string; link: string; detail?: string };
  const shownKos = async (): Promise<Shown[]> => ((await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`)) as { value: { kos: Shown[] } }).value.kos;
  const settled = async (want: (k: Shown[]) => boolean): Promise<Shown[]> => {
    for (let i = 0; i < 100 && !want(await shownKos().catch(() => [])); i++) await until(() => false, 100);
    return shownKos();
  };
  const storedKeys = (): Promise<unknown> =>
    devtools.evaluate(popup, `new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const q = r.result.transaction("keys").objectStore("keys").getAllKeys(); q.onsuccess = () => res(q.result); }; })`);

  it("tells KOS when the owner unpairs it here, so KOS forgets it too", async () => {
    expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "unpair", id: "dev_test" })`)).toMatchObject({ ok: true, value: { kos: [] } });
    await until(() => unpaired.has("dev_test"));
    expect(unpaired.has("dev_test")).toBe(true);
  });

  it("says why KOS turned it away, in KOS's words, and pairs again from the card with a key of its own", async () => {
    type Line = { id: string; url: string; link: string; detail?: string };
    const kos = async (): Promise<Line[]> => ((await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "state" })`)) as { value: { kos: Line[] } }).value.kos;
    expect(await unpairFirst()).toMatchObject({ ok: true });
    await pairBy("test-three");
    await until(() => lines.has("dev_three"));
    // KOS forgets it while it is away; at its next hello it is told why.
    forgotten.add("dev_three");
    lines.get("dev_three")!.close(1001, "KOS is stopping");
    const reason = "Unknown device: KOS has no device by this id; pair again.";
    for (let i = 0; i < 100 && (await kos())[0]?.link !== "unpaired"; i++) await until(() => false, 100);
    expect((await kos())[0]).toMatchObject({ id: "dev_three", link: "unpaired", detail: reason });

    await devtools.send("Page.reload", {}, popup);
    await devtools.loaded(popup);
    const shown = async (js: string): Promise<unknown> => {
      for (let i = 0; i < 50 && !(await devtools.evaluate(popup, `!!(${js})`)); i++) await until(() => false, 100);
      return devtools.evaluate(popup, js);
    };
    expect(await shown("document.querySelector('.kos-reason p')?.textContent")).toBe("KOS removed this Chrome.");
    expect(await devtools.evaluate(popup, "document.querySelector('.head .pill').textContent")).toBe("Not paired");
    await devtools.evaluate(popup, "[...document.querySelectorAll('.kos-reason button')].find((b) => b.textContent === 'Pair again').click()");
    expect(await shown("document.querySelector('.pair-form--again input.mono')?.value")).toBe(base);
    await devtools.evaluate(
      popup,
      `(() => { const code = document.querySelectorAll('.pair-form--again input.mono')[1]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(code, 'test-again'); code.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => document.querySelector('.pair-form--again button[type=submit]').click(), 50); })()`,
    );
    await until(() => lines.has("dev_again"));
    expect(lines.has("dev_again")).toBe(true);
    // A new key, not the one the forgotten pairing had: a KOS that still held the old one would refuse it as already paired.
    const raw = (id: string): string => keys.get(id)!.export({ format: "der", type: "spki" }).toString("base64");
    expect(raw("dev_again")).not.toBe(raw("dev_three"));
    for (let i = 0; i < 50 && (await kos())[0]?.link !== "online"; i++) await until(() => false, 100);
    expect((await kos()).map((k) => [k.id, k.link])).toEqual([["dev_again", "online"]]);
  }, 40_000);

  it("keeps the key for an id a KOS gives again, and says a KOS that refuses the pairing in its words", async () => {
    expect(await unpairFirst()).toMatchObject({ ok: true });
    expect(await pairBy("test-again")).toMatchObject({ ok: true });
    await until(() => lines.has("dev_again"));
    // The same id a second time.
    expect(await pairBy("test-again")).toMatchObject({ ok: true });
    expect(await storedKeys()).toContain("device:dev_again");
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "online")).toMatchObject([{ id: "dev_again", link: "online" }]);
    expect(await pairBy("test-taken")).toEqual({ ok: false, error: "this device is already paired" });
    expect((await shownKos()).map((k) => k.id)).toEqual(["dev_again"]);
  }, 30_000);

  it("moves an older version's one pairing and the key it shared, and says when that key is gone rather than making another", async () => {
    // As an older version left it: one pairing under "paired", and one key under "device" for every KOS.
    const raw = (await devtools.evaluate(
      popup,
      `crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]).then(async (pair) => {
        await new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const t = r.result.transaction("keys", "readwrite"); t.objectStore("keys").clear(); t.objectStore("keys").put(pair, "device"); t.oncomplete = res; }; });
        return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))));
      })`,
    )) as string;
    keys.set("dev_legacy", rawKey(Buffer.from(raw, "base64")));
    const paired = { url: base, device: "dev_legacy", hostKey: hostRaw.toString("base64"), name: "Test Chrome" };
    await devtools.evaluate(popup, `chrome.storage.local.remove("pairings").then(() => chrome.storage.local.set({ paired: ${JSON.stringify(paired)} }))`);
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "online")).toMatchObject([{ id: "dev_legacy", link: "online" }]);
    expect(await devtools.evaluate(popup, `chrome.storage.local.get(["pairings", "paired"]).then((r) => [r.pairings.map((p) => p.device), r.paired ?? null])`)).toEqual([["dev_legacy"], null]);
    expect(lines.has("dev_legacy")).toBe(true);

    // The key gone, as when the extension's storage is cleared under it: no new key in its place, which KOS would refuse as a bad signature.
    await devtools.evaluate(popup, `new Promise((res) => { const r = indexedDB.open("kos", 1); r.onsuccess = () => { const t = r.result.transaction("keys", "readwrite"); t.objectStore("keys").clear(); t.oncomplete = res; }; })`);
    await restartWorker();
    expect(await settled((k) => k[0]?.link === "unpaired")).toEqual([expect.objectContaining({ id: "dev_legacy", link: "unpaired", detail: "This Chrome no longer has the key it paired with. Pair again." })]);
    expect(await storedKeys()).toEqual([]);
  }, 30_000);
});
