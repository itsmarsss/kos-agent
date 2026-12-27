import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { removeTree } from "@kos/browser/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, copyOfBuild, devtools, openPage, popup, startFrom, stopExtension, until } from "../test/extensionrig.js";

/**
 * The extension's folder rebuilt under the Chrome that loaded it: the worker
 * is the old one until a reload, and every page opened is a new one.
 */
describe.skipIf(!READY)("the extension after a rebuild", () => {
  let folder = "";
  beforeEach(async () => {
    folder = copyOfBuild();
    await startFrom(folder);
  }, 60_000);
  afterEach(async () => {
    await stopExtension();
    await removeTree(folder);
  });

  const shows = async (page: string, js: string): Promise<boolean> => {
    for (let i = 0; i < 50; i++) {
      if (await devtools.evaluate(page, js).catch(() => false)) return true;
      await until(() => false, 100);
    }
    return false;
  };
  const RELOAD = "document.querySelector('.reload button')?.textContent === 'Reload KOS'";
  /** The page in both themes, at a size it is seen at, kept when asked for (KOS_SNAPSHOT_DIR). */
  const shoot = async (page: string, name: string, width: number, height: number): Promise<void> => {
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await devtools.send("Page.bringToFront", {}, page);
    await devtools.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false }, page);
    for (const theme of ["dark", "light"]) {
      await devtools.evaluate(page, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
      await until(() => false, 250);
      const { data } = (await devtools.send("Page.captureScreenshot", { format: "png" }, page)) as { data: string };
      writeFileSync(join(shots, `chrome-reload-${name}-${theme}.png`), Buffer.from(data, "base64"));
    }
  };

  it("says Reload KOS, but not over an ask, and the button puts it right", async () => {
    const { value: old } = (await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "code" })`)) as { value: string };
    expect(old).toMatch(/^[0-9a-f]{12}$/);
    expect(await shows(popup, "!!document.querySelector('.popup-frame')")).toBe(true);
    for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".js"))) {
      const at = join(folder, file);
      writeFileSync(at, readFileSync(at, "utf8").replaceAll(old, "0123456789ab"));
    }

    const url = String(await devtools.evaluate(popup, "location.href"));
    const side = await openPage(url.replace("popup.html", "panel.html"));
    expect(await shows(side, RELOAD)).toBe(true);
    await shoot(side, "panel", 320, 520);
    // An ask's own page keeps its answer at hand.
    const consent = await openPage(url.replace("popup.html", "consent.html?id=none"));
    expect(await shows(consent, "!!document.querySelector('#deny')")).toBe(true);
    await devtools.send("Page.reload", {}, popup);
    expect(await shows(popup, RELOAD)).toBe(true);
    await shoot(popup, "popup", 392, 580);

    // Its pages go with the old extension, the one pressed before it can answer.
    void devtools.evaluate(popup, "document.querySelector('.reload button').click()").catch(() => undefined);
    /** What a popup opened now says; nothing from one Chrome would not open, or took away. */
    const opened = async (): Promise<string> => {
      const { targetId } = (await devtools.send("Target.createTarget", { url })) as { targetId: string };
      const { sessionId } = (await devtools.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
      await until(() => false, 1_500);
      return String(await devtools.evaluate(sessionId, "document.body.innerText"));
    };
    let says = "";
    for (let i = 0; i < 12 && !says.includes("KOS for Chrome"); i++) {
      says = (await Promise.race([opened().catch(String), until(() => false, 4_000)])) ?? says;
    }
    expect(says).toContain("KOS for Chrome");
    expect(says).not.toContain("Reload KOS");
  }, 90_000);
});
