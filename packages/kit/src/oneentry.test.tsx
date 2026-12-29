// @vitest-environment jsdom
import { afterEach, beforeEach, describe } from "vitest";

import { keepOneEntry } from "./onehistory.js";

/** The lists' panes and pushed pages, a second time from their own cases, with one history entry kept as on an iPhone's Home Screen. */

let stop: () => void;
beforeEach(() => {
  sessionStorage.clear();
  stop = keepOneEntry().stop;
});
afterEach(() => stop());

describe("one entry: a list and its pane", () => import("./useListPane.test.js").then(() => undefined));
describe("one entry: a row's page on a phone", () => import("./PagePush.test.js").then(() => undefined));
