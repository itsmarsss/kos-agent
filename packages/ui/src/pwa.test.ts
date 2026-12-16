import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLOURS } from "@kos/shared";
import { describe, expect, it } from "vitest";

import { platformOf, pushSupport } from "./pwa.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

function win(ua: string, standalone: boolean, secure = true): Window {
  return {
    navigator: { userAgent: ua, maxTouchPoints: 5, serviceWorker: {}, standalone } as unknown as Navigator,
    matchMedia: () => ({ matches: standalone }),
    isSecureContext: secure,
    PushManager: class {},
    Notification: class {},
  } as unknown as Window;
}

describe("the phone app", () => {
  it("tells an iPhone, an iPad and an Android phone apart", () => {
    expect(platformOf(IPHONE)).toBe("ios");
    expect(platformOf(IPAD, 5)).toBe("ios");
    expect(platformOf(IPAD, 0)).toBe("other");
    expect(platformOf("Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile")).toBe("android");
  });

  it("offers notifications on an iPhone only from the Home Screen, and only over https", () => {
    expect(pushSupport(win(IPHONE, false))).toBe("install-first");
    expect(pushSupport(win(IPHONE, true))).toBe("ok");
    expect(pushSupport(win("Mozilla/5.0 (Linux; Android 14) Chrome/131.0", false, false))).toBe("insecure");
  });

  it("asks for the Home Screen in the page's head, in KOS's background", () => {
    const html = readFileSync(join(__dirname, "..", "index.html"), "utf8");
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain("viewport-fit=cover");
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain(`<meta name="theme-color" content="${COLOURS.bg}" />`);
  });
});
