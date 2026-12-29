import { oneEntryInPages } from "./inpages.js";

/** mobilepages.chrome.test.ts again, with one history entry kept. */
oneEntryInPages();
await import("../mobilepages.chrome.test.js");
