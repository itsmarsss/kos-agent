import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { connect, createServer as createRelay, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { removeTree } from "@kos/browser/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, base, copyOfBuild, devtools, hellos, keys, openPage, popup, startFrom, stopExtension, unpaired, until } from "../test/extensionrig.js";
import type { PopupState } from "./worker.js";

/**
 * A KOS that moved to another address, and an extension that was reloaded,
 * updated or moved, in a real Chrome: what the pairing keeps. With
 * KOS_SNAPSHOT_DIR, pictures of the popup.
 */
describe.skipIf(!READY)("the extension's pairing", () => {
  let folder = "";
  const folders: string[] = [];
  const servers: Server[] = [];
  beforeEach(async () => {
    folder = copyOfBuild();
    folders.push(folder);
    await startFrom(folder);
  }, 60_000);
  afterEach(async () => {
    await stopExtension();
    for (const s of servers.splice(0)) s.close();
    for (const f of folders.splice(0)) await removeTree(f);
  });

  const tell = async (message: Record<string, unknown>, page = popup): Promise<{ ok: boolean; error?: string; value: PopupState }> =>
    (await devtools.evaluate(page, `chrome.runtime.sendMessage(${JSON.stringify(message)})`)) as { ok: boolean; error?: string; value: PopupState };
  const kos = async (page = popup): Promise<PopupState["kos"]> => (await tell({ type: "state" }, page)).value.kos;
  const listening = async (server: Server, port = 0): Promise<string> => {
    servers.push(server);
    await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const page: RequestListener = (_, res) => void res.writeHead(404, { "content-type": "text/html" }).end("<h1>Hello");
  const picture = async (name: string): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 392, height: 560, deviceScaleFactor: 2, mobile: false }, popup);
    for (const scheme of ["dark", "light"]) {
      await tell({ type: "settings", patch: { theme: scheme } });
      await until(() => false, 2_600);
      const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, popup)) as { data: string };
      writeFileSync(join(shots, `popup-${name}-${scheme}.png`), Buffer.from(shot.data, "base64"));
    }
  };

  it("goes to another address with its id and key, once the KOS there has proved itself, and names one where KOS is no more", async () => {
    const key = keys.get("dev_test");
    const elsewhere = await listening(createServer(page));
    const refused = await tell({ type: "address", id: "dev_test", address: elsewhere });
    expect(refused).toMatchObject({ ok: false, error: `${new URL(elsewhere).host} answers, but KOS is not there.` });
    expect(await tell({ type: "address", id: "dev_test", address: `kos-device://pair?url=${encodeURIComponent(base)}&code=TEST-TWO` })).toMatchObject({ ok: false });
    expect(await kos()).toEqual([expect.objectContaining({ id: "dev_test", url: base, link: "online" })]);

    // The same KOS by another door, which is shut later and has a page put in its place.
    const through = new Set<Socket>();
    const door = createRelay((from) => {
      const to = connect(Number(new URL(base).port), "127.0.0.1");
      for (const s of [from, to]) through.add(s.on("error", () => s.destroy()));
      from.pipe(to).pipe(from);
    });
    const moved = await listening(door);
    const before = hellos.length;
    expect(await tell({ type: "address", id: "dev_test", address: moved })).toMatchObject({ ok: true, value: { kos: [{ id: "dev_test", url: moved, link: "online" }] } });
    expect(hellos.slice(before).map((h) => h["device"])).toEqual(["dev_test"]);
    expect(keys.get("dev_test")).toBe(key);
    expect(unpaired.size).toBe(0);
    await until(() => false, 2_200);
    await devtools.evaluate(popup, "document.querySelector('.drawer-row, [aria-expanded]')?.click()");
    await picture("address");

    await new Promise<void>((r) => (door.close(() => r()), through.forEach((s) => s.destroy())));
    await listening(createServer(page), Number(new URL(moved).port));
    for (let i = 0; i < 100 && (await kos())[0]?.link !== "not-there"; i++) await until(() => false, 200);
    expect(await kos()).toEqual([expect.objectContaining({ id: "dev_test", url: moved, link: "not-there" })]);
    await devtools.evaluate(popup, "location.reload()");
    await until(() => false, 1_000);
    await devtools.loaded(popup);
    await until(() => false, 500);
    expect(await devtools.evaluate(popup, "[...document.querySelectorAll('.kos-reason p, .kos-reason button')].map((e) => e.innerText)")).toEqual([`${new URL(moved).host} answers, but KOS is not there.`, "Change address"]);
    await picture("not-there");
    await devtools.evaluate(popup, "document.querySelector('.kos-reason button').click()");
    await until(() => false, 600);
    await picture("not-there-moving");

    // The side panel's header says the same, with the way to the popup.
    const panel = await openPage(String(await devtools.evaluate(popup, "chrome.runtime.getURL('panel.html')")));
    const said = `[document.querySelector(".chat-head-line")?.innerText.trim(), ...[...document.querySelectorAll(".panel-trouble p, .panel-trouble button")].map((e) => e.innerText)]`;
    const wanted = ["Wrong address", `${new URL(moved).host} answers, but KOS is not there.`, "Change address"];
    for (let i = 0; i < 50 && String(await devtools.evaluate(panel, said)) !== String(wanted); i++) await until(() => false, 100);
    expect(await devtools.evaluate(panel, said)).toEqual(wanted);
  }, 90_000);

  it("holds over a reload and an update of the same folder, and not over a folder moved", async () => {
    const id = String(await devtools.evaluate(popup, "chrome.runtime.id"));
    const again = async (path: string): Promise<string> => ((await devtools.send("Extensions.loadUnpacked", { path })) as { id: string }).id;
    const opened = async (ext: string): Promise<string> => {
      const at = `chrome-extension://${ext}/popup.html?again=${Math.random()}`;
      const shown = await openPage(at);
      for (let i = 0; i < 50 && !(await devtools.evaluate(shown, "!!globalThis.chrome?.runtime?.id")); i++) {
        await devtools.send("Page.reload", {}, shown).catch(() => undefined);
        await until(() => false, 200);
        await devtools.loaded(shown);
      }
      return shown;
    };
    const online = async (shown: string, before: number): Promise<void> => {
      await until(() => hellos.length > before);
      for (let i = 0; i < 50 && (await kos(shown))[0]?.link !== "online"; i++) await until(() => false, 100);
      expect(await kos(shown)).toEqual([expect.objectContaining({ id: "dev_test", url: base, link: "online" })]);
    };

    // Another build put in the folder, as an update is, and loaded again: the line comes back proved by the same key.
    writeFileSync(join(folder, "updated.txt"), "a newer build");
    let before = hellos.length;
    expect(await again(folder)).toBe(id);
    await online(await opened(id), before);

    // Reloaded by itself, as it does for a build KOS names.
    before = hellos.length;
    await devtools.evaluate(await opened(id), "setTimeout(() => chrome.runtime.reload(), 100), true");
    await until(() => false, 1_500);
    await online(await opened(id), before);

    // Chrome names an unpacked extension by its folder's path: from another folder it is another one, paired with nothing.
    const other = join(mkdtempSync(join(tmpdir(), "kos-extension-moved-")), "dist");
    folders.push(other);
    cpSync(folder, other, { recursive: true });
    const moved = await again(other);
    expect(moved).not.toBe(id);
    expect(await kos(await opened(moved))).toEqual([]);
  }, 90_000);
});
