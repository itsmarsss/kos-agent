import { oneEntryInPages } from "./inpages.js";

/** backtosender.chrome.test.ts again, with one history entry kept. */
oneEntryInPages();
await import("../backtosender.chrome.test.js");
