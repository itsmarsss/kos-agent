import { oneEntryInPages } from "./inpages.js";

/** navhistory.chrome.test.ts again, with one history entry kept. */
oneEntryInPages();
await import("../navhistory.chrome.test.js");
