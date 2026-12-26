// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type CronJob } from "./api.js";
import { allowedWords, Inspector, madeIn } from "./Inspector.js";

/**
 * The drawer a step or a run opens in: what went wrong in words, who let a
 * risky step run, and the way to its chat. A project's details are the
 * Projects list's pane (ProjectPane.test.tsx).
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a failed step's drawer", () => {
  it("leads with what went wrong in words, keeps the machinery under Details, and says Fix opens a chat", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    const onFix = vi.fn();
    render(
      <Inspector
        target={{
          kind: "tool",
          data: { id: 7, tool: "files.read", args: '{"path":"notes/missing-file.md"}', result: "tool error: ENOENT: no such file or directory, open '/Users/me/kos-workspace/notes/missing-file.md'", isError: true, riskTier: "safe", userId: "owner", createdAt: Date.now() },
        }}
        onFix={onFix}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Read a file")).toBeTruthy();
    expect(screen.getByText("There is no file or folder called “missing-file.md”.")).toBeTruthy();
    expect(screen.queryByText(/Tool call #7/)).toBeNull();
    const details = document.querySelector("details.insp-details")!;
    expect(details.hasAttribute("open")).toBe(false);
    // The raw words, the arguments and the risk are in the fold, not the headline.
    expect(details.textContent).toContain("ENOENT");
    expect(details.textContent).toContain("files.read");
    const lead = document.querySelector(".insp-lead")!.textContent ?? "";
    expect(lead).not.toMatch(/ENOENT|\/Users\//);
    const fix = screen.getByRole("button", { name: "Fix in a chat" });
    expect(fix.getAttribute("title")).toMatch(/Opens a chat/);
  });

  it("names a schedule's missing file from the workspace down, and says a schedule made the step", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    render(
      <Inspector
        workspace="/Users/me/kos-workspace"
        target={{
          kind: "tool",
          data: { id: 8, tool: "files.read", args: '{"path":"notes/todo.md"}', result: "ENOENT: no such file or directory, open '/Users/me/kos-workspace/blobs/recap/notes/todo.md'", isError: true, riskTier: "safe", userId: "owner", conversationId: "agent:recap", createdAt: Date.now() },
        }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("There is no file or folder at “blobs/recap/notes/todo.md”.")).toBeTruthy();
    expect(document.querySelector("details.insp-details")!.textContent).toContain("Recap, a blob");
    expect(screen.queryByText("You")).toBeNull();
  });
});

describe("who let a risky step run", () => {
  it("says the ask's place and number, a rule or Auto, and unknown for a step from before", () => {
    const at = Date.now();
    expect(allowedWords({ decidedVia: "discord", approvalId: 742, createdAt: at })).toMatch(/^Approved on Discord, .+, #742$/);
    expect(allowedWords({ decidedVia: "cli", approvalId: 743, createdAt: at })).toMatch(/^Approved on the command line, .+, #743$/);
    expect(allowedWords({ decidedVia: "rule", approvalId: null, createdAt: at })).toMatch(/^Approved by a remembered rule, /);
    expect(allowedWords({ decidedVia: null, approvalId: null, createdAt: at })).toMatch(/; where is unknown$/);
  });

  it("is said in a risky step's drawer", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    render(<Inspector target={{ kind: "tool", data: { id: 9, tool: "sql", args: "{}", result: "", isError: false, riskTier: "risky", decidedVia: "phone", approvalId: 12, createdAt: Date.now() } }} onClose={() => {}} />);
    expect(screen.getByText("Allowed")).toBeTruthy();
    expect(screen.getByText(/^Approved on KOS for iPhone, .+, #12$/)).toBeTruthy();
  });

  it("says a yes given on the command line as the command line's", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    render(<Inspector target={{ kind: "tool", data: { id: 10, tool: "sql", args: "{}", result: "", isError: false, riskTier: "risky", decidedVia: "cli", approvalId: 13, createdAt: Date.now() } }} onClose={() => {}} />);
    expect(screen.getByText(/^Approved on the command line, .+, #13$/)).toBeTruthy();
  });
});

describe("a step Whole screen let run", () => {
  const data = { id: 11, tool: "computer.act", args: "{}", result: "", isError: false, riskTier: "safe", decidedVia: "whole-screen", createdAt: Date.now() };

  it("says so though it is a safe one, and each step that would have asked and why", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    render(<Inspector target={{ kind: "tool", data: { ...data, skipped: [{ step: 2, hold: "presses “Send”, which sends or posts something others see" }, { step: 3, hold: "not judged: no list", unjudged: true }] } }} onClose={() => {}} />);
    expect(screen.getByText("By Whole screen")).toBeTruthy();
    expect(screen.getByText("Would have asked")).toBeTruthy();
    expect(screen.getByText(/^Presses “Send”/).closest("li")!.textContent).toContain("Step 2");
    expect(screen.queryByText(/not judged/i)).toBeNull();
  });

  it("says nothing of asking where nothing would have", () => {
    vi.spyOn(api, "call").mockRejectedValue(new Error("offline"));
    render(<Inspector target={{ kind: "tool", data: { ...data, skipped: [] } }} onClose={() => {}} />);
    expect(screen.getByText("By Whole screen")).toBeTruthy();
    expect(screen.queryByText("Would have asked")).toBeNull();
  });
});

describe("where a step was made", () => {
  it("says a schedule, a blob or a chat, never the owner for a schedule's step", () => {
    expect([madeIn("cron:3"), madeIn("agent:plant-watcher"), madeIn("c-1"), madeIn(null)]).toEqual(["A schedule's run", "Plant watcher, a blob", "A chat", "—"]);
  });
});

describe("a run in the drawer", () => {
  it("opens the chat a schedule's run was written into, beside the fix for a failed one", () => {
    const opened: string[] = [];
    const crons = [{ id: 28, name: "School Morning Digest", schedule: "32 7 * * *", type: "self_prompt", enabled: true, conversationId: "cron:28" }] as CronJob[];
    render(
      <Inspector
        target={{ kind: "run", data: { id: 4083, kind: "cron", ref: "28", status: "interrupted", error: "KOS restarted while it was running.", startedAt: Date.now() } }}
        onClose={() => {}}
        crons={crons}
        chats={new Set(["cron:28"])}
        onOpenChat={(id) => opened.push(id)}
        onFix={() => {}}
      />,
    );
    // Cut short is failed: it can be fixed, and read.
    expect(screen.getByRole("button", { name: "Fix in a chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open its chat" }));
    expect(opened).toEqual(["cron:28"]);
  });
});
