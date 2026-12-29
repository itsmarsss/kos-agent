import { userInfo } from "node:os";
import { join } from "node:path";

import type { Driver } from "./harness.js";
import type { Viewport } from "./pages.js";

/**
 * Playwright's WebKit as the scan's browser: Safari's engine with an
 * iPhone's user agent, touch and pixel ratio, in a window the size the
 * Chrome scan uses. It is not Safari on an iPhone and not a Home Screen
 * app: no home bar, no safe areas, no edge swipe (docs/phone-checks.md).
 * `playwright` and its WebKit are a developer's install
 * (`pnpm exec playwright install webkit`), not part of CI.
 */
export async function webkitDriver(): Promise<Driver> {
  // Playwright looks for its browsers under HOME, and a test run's HOME is a stand-in (vitest.home-setup.ts): the developer's own download is named outright.
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(userInfo().homedir, ...(process.platform === "darwin" ? ["Library", "Caches"] : [".cache"]), "ms-playwright");
  const { webkit, devices } = await import("playwright");
  const browser = await webkit.launch();
  let view: Viewport = { name: "phone", width: 390, height: 844 };
  let reduced = false;
  let page: import("playwright").Page | undefined;
  const fresh = async (): Promise<void> => {
    await page?.context().close();
    const phone = view.name === "phone";
    const context = await browser.newContext({ ...(phone ? devices["iPhone 14"] : {}), viewport: { width: view.width, height: view.height }, colorScheme: "dark", timezoneId: "UTC", reducedMotion: reduced ? "reduce" : "no-preference" });
    page = await context.newPage();
  };
  return {
    engine: "webkit",
    version: browser.version(),
    async viewport(next) {
      view = next;
      await fresh();
    },
    async reducedMotion(on) {
      reduced = on;
      await fresh();
    },
    async open(url) {
      if (!page) await fresh();
      await page!.goto(url);
    },
    evaluate: <T>(expression: string): Promise<T> => page!.evaluate(expression) as Promise<T>,
    close: () => browser.close(),
  };
}
