import { oneEntryInPages } from "./inpages.js";

/** overlays.chrome.test.ts again, with one history entry kept. */
oneEntryInPages();
await import("../overlays.chrome.test.js");
