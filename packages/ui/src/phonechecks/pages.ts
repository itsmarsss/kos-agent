import { hrefFor, NAV, type Route } from "../routes.js";
import { TABS } from "../settingsindex.js";

/**
 * Every page the scan visits, as data: the sidebar's own list, every tab of
 * Settings, and the addresses the made-up host (phonetaps.fixture.json) has
 * something behind. A new page in NAV or TABS is scanned with no change
 * here; a new address with made-up data is one line in DETAIL.
 */

/** Addresses past the sidebar's: what the fixture can open. */
const DETAIL: Route[] = [
  { name: "crons" },
  { name: "builds" },
  { name: "settings" },
  { name: "chats", id: "primary:owner" },
  { name: "chats", compose: true },
  { name: "project", slug: "bakery" },
  { name: "project", slug: "bakery", id: "project:bakery" },
  { name: "files", path: "." },
  { name: "blobs", blob: "recap" },
  { name: "blobs", blob: "new" },
  { name: "crons", job: "kos.backup" },
  { name: "inbox", view: "decided" },
  { name: "usage", section: "rates" },
  { name: "artifacts", trash: true },
];

const ROUTES: Route[] = [...NAV.map((item) => item.route), ...DETAIL, ...TABS.map((tab): Route => ({ name: "settings", section: tab.id }))];

/** Each page's address, which is also its name in the baseline. */
export const PAGES: string[] = [...new Set(ROUTES.map((route) => hrefFor(route).slice(1)))];

/** Where a scan starts from. */
export const HOME = PAGES[0]!;
/** The pages whose shell stands for every page's: Home's, and one kept in the sidebar's More, which is drawn open there. */
export const SHELL_PAGES: string[] = [HOME, hrefFor({ name: "usage" }).slice(1)];

/** The scan is a few files (phonescan1.chrome.test.ts and on), so CI's shards share it: every PARTS-th page is a part's. */
export const PARTS = 3;
export const pagesOf = (part: number): string[] => PAGES.filter((_, i) => i % PARTS === part - 1);

/** What the harness can press on any page with no knowledge of it: probe.ts finds the first of each that is seen. */
export const PRESSES = ["tab", "menu", "row", "dialog"] as const;

export interface Viewport {
  name: "phone" | "desktop";
  width: number;
  height: number;
}

export const PHONE: Viewport = { name: "phone", width: 390, height: 844 };
export const DESKTOP: Viewport = { name: "desktop", width: 1280, height: 800 };
