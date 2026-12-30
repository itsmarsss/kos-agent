import { describe, expect, it } from "vitest";

import { modelUnreachable } from "./unreachable.js";
import { accountLimit, usageLimit } from "./usagelimit.js";

describe("when an account's usage limit is over", () => {
  const now = Date.parse("2026-12-01T15:30:00Z");
  const until = (error: string, at = now): string | undefined => {
    const limit = accountLimit(error, at, "America/Toronto");
    return limit?.until === undefined ? undefined : new Date(limit.until).toISOString();
  };

  it("is the time the engine names, in the zone it names", () => {
    expect(until("You've hit your session limit · resets 3pm (America/Toronto)")).toBe("2026-12-01T20:00:00.000Z");
    expect(until("You've hit your session limit · resets 6:30pm (UTC)")).toBe("2026-12-01T18:30:00.000Z");
    expect(until("You've hit your session limit · resets 2am")).toBe("2026-12-02T07:00:00.000Z");
    expect(until("You've hit your weekly limit · resets Dec 8, 2pm")).toBe("2026-12-08T19:00:00.000Z");
    expect(until("You've hit your weekly limit · resets Jan 2, 12am", Date.parse("2026-12-30T12:00:00Z"))).toBe("2027-01-02T05:00:00.000Z");
  });

  it("is an hour on for a time just past, as the limit lifts late", () => {
    for (const error of ["You've hit your session limit · resets 10:15am", "You've hit your weekly limit · resets Dec 1, 10:29am"]) expect(until(error)).toBe("2026-12-01T16:30:00.000Z");
  });

  it("is not known for one with no time, one past, or one not read", () => {
    for (const error of ["You've hit your weekly limit", "You've hit your weekly limit · resets soon", "You've hit your weekly limit · resets Dec 1, 9am"]) expect(accountLimit(error, now, "America/Toronto"), error).toEqual({});
  });

  it("is none for one model's limit, what is left to pay with, or another error", () => {
    for (const error of ["You've hit your Opus limit · resets 3pm", "You're out of usage credits", "529 Overloaded"]) expect(accountLimit(error, now, "America/Toronto"), error).toBeNull();
  });
});

describe("a usage limit in an engine's error", () => {
  it("is which one and when it resets, in the owner's zone or with the engine's", () => {
    expect(usageLimit("You've hit your session limit · resets 3pm (America/Toronto)", "America/Toronto")).toEqual({ label: "5-hour", resets: "3pm", everything: true });
    expect(usageLimit("API Error: You’ve hit your weekly limit · resets Dec 8, 2pm (UTC)", "America/Toronto")).toEqual({ label: "Weekly", resets: "Dec 8, 2pm (UTC)", everything: true });
    expect(usageLimit("You've hit your Opus limit · resets 10:30am")).toEqual({ label: "Opus", resets: "10:30am", everything: false });
    expect(usageLimit("You've hit your limit")).toEqual({ label: "Account", everything: true });
    expect(usageLimit("You've hit your monthly spend limit · raise it in the settings")).toEqual({ label: "Monthly spend", everything: true });
    expect(usageLimit("You've reached your Fancy limit for this week.")).toEqual({ label: "Fancy", everything: false });
  });

  it("knows the engine's other sentences for one used up", () => {
    expect(usageLimit("You've hit your org's monthly usage limit")).toEqual({ label: "Org's monthly usage", everything: true });
    expect(usageLimit("You’ve hit your channel’s monthly spend limit.")).toEqual({ label: "Channel's monthly spend", everything: true });
    expect(usageLimit("You're out of usage credits. It resets Dec 8, 2pm.")).toEqual({ label: "Usage credits", resets: "Dec 8, 2pm", everything: false });
    expect(usageLimit("You're out of extra usage")).toEqual({ label: "Extra usage", everything: false });
    expect(usageLimit("Your organization is out of usage credits. Contact your admin to add more.")).toEqual({ label: "Usage credits", everything: false });
    expect(usageLimit("The notes say you're out of usage credits")).toBeUndefined();
  });

  it("is the model not there to answer, so the run is tried again and is no failure of the job's", () => {
    for (const error of ["You've hit your session limit · resets 3pm", "You've reached your Fancy limit for this week."]) expect(modelUnreachable(error)).toBe(true);
  });

  it("is nothing in any other error, or in words that only mention one", () => {
    for (const error of ["529 Overloaded", "429 rate limit exceeded", "The page says: You've hit your weekly limit", "You've hit your storage quota", "You've hit your constructor"]) expect(usageLimit(error), error).toBeUndefined();
    expect(usageLimit("You've hit your constructor limit")).toMatchObject({ label: "constructor", everything: false });
  });
});
