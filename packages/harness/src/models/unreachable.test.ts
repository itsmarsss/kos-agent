import { describe, expect, it } from "vitest";

import { modelUnreachable, unreachableReply } from "./unreachable.js";

describe("telling an unreachable model from a failure", () => {
  it("knows transport, overload and rate-limit errors from every engine", () => {
    for (const error of [
      "API Error: Can't reach the API server, check your internet or DNS (ENOTFOUND)",
      "Connection error.",
      "fetch failed",
      "getaddrinfo EAI_AGAIN api.anthropic.com",
      "read ECONNRESET",
      "connect ETIMEDOUT 160.79.104.10:443",
      "Request timed out.",
      "API Error: 529 Overloaded",
      "503 Service Unavailable",
      "API Error: 500 {\"type\":\"api_error\"}",
      "429 Rate limit reached for requests",
      "You've hit your session limit · resets 3pm (America/Toronto)",
      "You've hit your weekly limit · resets Dec 8, 2pm",
      "You've hit your Opus limit · resets 3pm",
      "You've hit your monthly spend limit",
      "You've hit your limit · resets 3pm",
      "Claude AI usage limit reached|1764615600",
    ]) expect(modelUnreachable(error), error).toBe(true);
  });

  it("does not mistake the job's own failures, or a refused login, for it", () => {
    for (const error of [
      "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
      "no such table: tasks",
      "You've hit your storage quota",
      "It was written to post with notify, and posted nothing.",
      "API Error: 400 invalid_request_error: prompt is too long",
      null,
      undefined,
    ]) expect(modelUnreachable(error), String(error)).toBe(false);
  });

  it("reads a reply as the engine's error only over a turn that did nothing, and only a short one", () => {
    const error = "API Error: Can't reach the API server, check your internet or DNS (ENOTFOUND)";
    expect(unreachableReply(error, 0)).toBe(true);
    expect(unreachableReply(error, 1)).toBe(false);
    expect(unreachableReply(`${"A long digest. ".repeat(60)} The feed timed out (ETIMEDOUT) once.`, 0)).toBe(false);
  });
});
