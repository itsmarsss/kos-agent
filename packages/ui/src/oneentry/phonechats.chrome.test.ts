import { oneEntryInPages } from "./inpages.js";

/** phonechats.chrome.test.ts again, with one history entry kept. */
oneEntryInPages();
await import("../phonechats.chrome.test.js");
