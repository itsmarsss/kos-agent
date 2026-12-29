import { describe, expect, it } from "vitest";

import type { McpServerInfo } from "../api.js";
import { nextLook, serverState } from "./Extensions.js";

const server = (over: Partial<McpServerInfo>): McpServerInfo => ({ name: "a", transport: "stdio", command: "a", enabled: true, risk: "risky", floors: {}, projects: [], ...over });

describe("a server's row", () => {
  it("says what it waits on before what it does", () => {
    expect(serverState(server({ approval: { state: "waiting", ask: 4 } }))).toBe("Waits for your yes");
    // Its ask lapsed: the switch raises another.
    expect(serverState(server({ approval: { state: "waiting" } }))).toBe("Not approved: off and on asks");
    expect(serverState(server({ approval: { state: "refused" } }))).toBe("You refused");
    expect(serverState(server({ enabled: false, approval: { state: "waiting" } }))).toBe("Off");
    expect(serverState(server({ approval: { state: "approved" }, connected: true, tools: ["x"] }))).toBe("Serving 1 tool");
    expect(serverState(server({ connected: true, tools: ["x"], note: "set aside .env" }))).toBe("Serving 1 tool · set aside .env");
    const offers = (["off", "safe", "off"] as const).map((floor, i) => ({ name: `t${i}`, floor }));
    expect(serverState(server({ connected: true, tools: ["x"], offers }))).toBe("Serving 1 tool · 2 off");
    // An older host says nothing of approvals.
    expect(serverState(server({}))).toBe("Starting");
  });

  it("says when one that is not there is tried again, and is looked at then", () => {
    const soon = server({ connected: false, error: "not reachable", retryAt: Date.now() + 5_000 });
    const later = server({ connected: false, error: "not reachable", retryAt: Date.now() + 200_000 });
    expect(serverState(soon)).toBe("Not connected: not reachable · Trying again");
    expect(serverState(later)).toMatch(/^Not connected: not reachable · Next try .*\d:\d\d/);
    expect(nextLook([later, soon])).toBeGreaterThan(5_000);
    expect(nextLook([later, soon])).toBeLessThanOrEqual(6_000);
    expect(nextLook([server({ connected: false })])).toBe(2_000);
    expect(nextLook([server({ connected: true }), server({ connected: false, error: "401, needs a token" }), { ...soon, enabled: false }])).toBeUndefined();
  });
});
