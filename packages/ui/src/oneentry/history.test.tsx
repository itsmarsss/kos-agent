// @vitest-environment jsdom
import { afterEach, beforeEach, describe } from "vitest";

import { keepOneEntry } from "../navhistory.js";

/**
 * The suites that lean on the tab's history, a second time from their own
 * cases, with one entry kept as on an iPhone's Home Screen: what each says of
 * Back, Forward, overlays, a phone's stack and scroll holds there too.
 */

let stop: () => void;
beforeEach(() => {
  sessionStorage.clear();
  stop = keepOneEntry().stop;
});
afterEach(() => stop());

describe("one entry: the tab's history", () => import("../navhistory.test.js").then(() => undefined));
describe("one entry: overlays Back closes", () => import("../backcloses.test.js").then(() => undefined));
describe("one entry: a drawer", () => import("../Drawer.test.js").then(() => undefined));
describe("one entry: a page's tabs", () => import("../PageTabs.test.js").then(() => undefined));
describe("one entry: a phone's stack", () => import("../phonestack.test.js").then(() => undefined));
describe("one entry: where a page was scrolled to", () => import("../scrollmemory.test.js").then(() => undefined));
