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
  "cli/src/host.ts:daemonState x2": "made as the host starts",
  "cli/src/host.ts:setInterval x3": "made as the host starts",
  "computer/src/hub.ts:gone": "made as a device's line drops, and only ends its sessions",
  "computer/src/link.ts:constructor": "made as a device dials in",
  "computer/src/story.ts:tell": "one line of a running turn's story, sent to the owner's devices",
  "computer/src/routes.ts:deviceSocketServer": "made as the host starts",
  "computer/src/voice.ts:heard": "ends with the recording it watches",
  "harness/src/builds/runner.ts:waitForDecision": "ends with its build, which is never an app's",
  "harness/src/calendar/accounts.ts:start": "set again by its own tick, whose first is nobody's",
  "harness/src/connections/manager.ts:poll": "set again by its own tick, whose first is nobody's",
  "harness/src/context/shelf.ts:deadline": "ends one call",
  "harness/src/cron/scheduler.ts:hold": "held only by start, as nobody",
  "harness/src/cron/scheduler.ts:missedTick": "set by a timer's tick, which is nobody's",
  "harness/src/files/viewer/run.ts:childJobs": "ends with the child it watches",
  "harness/src/kernel/boot.ts:setInterval": "made as the kernel boots",
  "harness/src/kernel/kernel.ts:constructor x3": "made as the kernel boots",
  "harness/src/kernel/socket.ts:serve": "made as a page connects",
  "harness/src/systems/artifactcheck.ts:browser": "the socket is made in dial, which is nobody's",
};

/** A timer held in a local, a child and a worker: each here only bounds or does one call's work, or is shared and does what it is handed, making nothing that is anyone's. */
const ENDS_WITH_ITS_CALL: readonly string[] = [
  "browser/src/cdp.ts:dial",
  "browser/src/cdp.ts:send",
  "browser/src/chrome.ts:start",
  "browser/src/chrome.ts:stop",
  "browser/src/chrome.ts:waitExit",
  "browser/src/live.ts:purgeNow",
  "browser/src/live.ts:whileHeld",
  "browser/src/page.ts:waitUntil",
  "browser/src/testing.ts:stopChromeGroup",
  "cli/src/deviceupdates.ts:macInstaller x2",
  "cli/src/host.ts:daemonState",
  "cli/src/host.ts:scrubOutput",
  "cli/src/lifecycle.ts:stopWithin",
  "cli/src/main.ts:cmdConnections",
  "cli/src/main.ts:cmdStart",
  "cli/src/porttaken.ts:stopChild",
  "computer/src/dashboard.ts:answer",
  "computer/src/hub.ts:untilHandedBack",
  "computer/src/link.ts:call",
  "computer/src/watch.ts:open",
  "harness/src/builds/runner.ts:runBuild",
  "harness/src/calendar/accounts.ts:withTimeout",
  "harness/src/channels/runtime.ts:narrate",
  "harness/src/chat/sdkchat.ts:runQueries",
  "harness/src/chat/sdkmodels.ts:read",
  "harness/src/connections/microsoft.ts:spawnLogin",
  "harness/src/daemons/supervisor.ts:onExit",
  "harness/src/daemons/supervisor.ts:start",
  "harness/src/daemons/supervisor.ts:stop",
  "harness/src/files/pdftext.ts:withPdf",
  "harness/src/files/pixels.ts:ask",
  "harness/src/files/pixels.ts:workerUrl",
  "harness/src/files/viewer/run.ts:childJobs x2",
  "harness/src/google/connection.ts:spawnInstall x2",
  "harness/src/kernel/search.ts:searchAll",
  "harness/src/live/loop.ts:runLive x2",
  "harness/src/live/loop.ts:within",
  "harness/src/live/scripted.ts:sleep",
  "harness/src/live/scripted.ts:wake",
  "harness/src/models/router.ts:retryAfterMs",
  "harness/src/ops/approvals.ts:waitFor",
  "harness/src/ops/reach.ts:now",
  "harness/src/sandbox/capture.ts:runCaptured x2",
  "harness/src/sandbox/jailrun.ts:jailed",
  "harness/src/sandbox/jailrun.ts:networked",
  "harness/src/sandbox/jailrun.ts:startNat x2",
  "harness/src/systems/artifactcheck.ts:queue",
  "harness/src/systems/artifactexport.ts:inChrome",
  "harness/src/systems/exportrender.ts:loaded",
  "harness/src/systems/pagequeries.ts:pump",
  "harness/src/systems/pagequeries.ts:spawn",
  "harness/src/tools/chats.ts:withTimeout",
  "harness/src/tools/http.ts:doFetch",
];

describe("what outlives the work that made it", () => {
  const nobodys = /\b(?:asNobody|apart)\(/;

  it("is made in nobody's context", () => {
    const lasting = /\bsetInterval\(|\bcron\.schedule\(|\bnew WebSocket\(|\bfs\.watch\(|^\s*setTimeout\(|[\w)]!?\.\w+ (?:\?\?)?= setTimeout\(/;
    expect(placesOf(lasting, nobodys)).toEqual(Object.keys(NOT_THROUGH_NOBODY).sort());
  });

  it("is told from what ends with its call", () => {
    const local = /(?<!\.\w+ (?:\?\?)?)= setTimeout\(|(?<!private )\bspawn\(|\bnew Worker\(/;
    expect(placesOf(local, nobodys)).toEqual(ENDS_WITH_ITS_CALL);
  });
});
