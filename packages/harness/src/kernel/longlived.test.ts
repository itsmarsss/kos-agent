import { describe, expect, it } from "vitest";

import { placesOf } from "../mcpserver/source.fixture.js";

/**
 * A timer or a socket keeps the context it was made in, so one made while
 * an outside app's work runs would have all it later does taken for that
 * app's. Each place that makes one that outlives the call makes it as
 * nobody (caller.ts, asNobody), or is here with why it need not.
 */
const NOT_THROUGH_NOBODY: Record<string, string> = {
  "browser/src/inpage.ts:changedThenStill": "runs in the page",
  "browser/src/inpage.ts:domQuiet": "runs in the page",
  "browser/src/inpage.ts:grownPast": "runs in the page",
  "browser/src/live.ts:constructor": "the socket is made in dial, which is nobody's",
  "cli/src/deviceupdates.ts:macInstaller": "ends one build",
  "cli/src/host.ts:daemonState": "made as the host starts",
  "cli/src/host.ts:setInterval": "made as the host starts",
  "computer/src/hub.ts:gone": "made as a device's line drops, and only ends its sessions",
  "computer/src/link.ts:constructor": "made as a device dials in",
  "computer/src/panel.ts:narrate": "one line of a running turn's story, sent to the owner's devices",
  "computer/src/routes.ts:deviceSocketServer": "made as the host starts",
  "computer/src/voice.ts:heard": "ends with the recording it watches",
  "harness/src/builds/runner.ts:waitForDecision": "ends with its build, which is never an app's",
  "harness/src/calendar/accounts.ts:start": "set again by its own tick, whose first is nobody's",
  "harness/src/context/shelf.ts:deadline": "ends one call",
  "harness/src/cron/scheduler.ts:hold": "held only by start, as nobody",
  "harness/src/cron/scheduler.ts:missedTick": "set by a timer's tick, which is nobody's",
  "harness/src/files/viewer/run.ts:childJobs": "ends with the child it watches",
  "harness/src/kernel/boot.ts:setInterval": "made as the kernel boots",
  "harness/src/kernel/kernel.ts:constructor": "made as the kernel boots",
  "harness/src/kernel/socket.ts:serve": "made as a page connects",
  "harness/src/systems/artifactcheck.ts:browser": "the socket is made in dial, which is nobody's",
};

describe("what outlives the work that made it", () => {
  it("is made in nobody's context", () => {
    const lasting = /\bsetInterval\(|\bcron\.schedule\(|\bnew WebSocket\(|^\s*setTimeout\(|\b\w+!?\.\w+ (?:\?\?)?= setTimeout\(/;
    expect(placesOf(lasting, /\b(?:asNobody|apart)\(/)).toEqual(Object.keys(NOT_THROUGH_NOBODY).sort());
  });
});
