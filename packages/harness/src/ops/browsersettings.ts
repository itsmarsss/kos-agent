import { findChrome, parseBrowserConfig, type BrowserConfig } from "@kos/browser";

import type { SettingsStore } from "../store/settings.js";

/** Where Settings > Browser is kept. */
export const BROWSER_KEY = "browser";
/** The DevTools port of KOS's Chrome: fixed, so a Chrome left running is found again on it. */
export const BROWSER_PORT = 9225;

export function browserConfig(settings: SettingsStore): BrowserConfig {
  return parseBrowserConfig(settings.get(BROWSER_KEY));
}

/** Whether KOS's own browser can run on this host: a Chrome is there to start, the one Settings > Browser names or a known one. */
export function ownBrowserHere(settings: SettingsStore, exists?: (path: string) => boolean): boolean {
  return findChrome(browserConfig(settings).chrome, exists) !== undefined;
}
