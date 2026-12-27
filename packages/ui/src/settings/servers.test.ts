import { describe, expect, it } from "vitest";

import type { McpServerInfo } from "../api.js";
import { serverState } from "./Extensions.js";

const server = (over: Partial<McpServerInfo>): McpServerInfo => ({ name: "a", transport: "stdio", command: "a", enabled: true, risk: "risky", floors: {}, projects: [], ...over });

describe("a server's row", () => {
  it("says what it waits on before what it does", () => {
    expect(serverState(server({ approval: { state: "waiting", ask: 4 } }))).toBe("Waits for your yes");
    // Its ask lapsed: the switch raises another.
    expect(serverState(server({ approval: { state: "waiting" } }))).toBe("Not approved: off and on asks");
    expect(serverState(server({ approval: { state: "refused" } }))).toBe("You refused");
    expect(serverState(server({ enabled: false, approval: { state: "waiting" } }))).toBe("Off");
    expect(serverState(server({ approval: { state: "approved" }, connected: true, tools: ["x"] }))).toBe("Serving 1 tool");
    expect(serverState(server({ connected: true, tools: ["x"], note: "set aside .env, in /k" }))).toBe("Serving 1 tool · set aside .env, in /k");
    // An older host says nothing of approvals.
    expect(serverState(server({}))).toBe("Starting");
  });
});
