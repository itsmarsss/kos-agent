// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browsingNow, clearProgress, onRenamed, onTurnEnd, seedProgress, settleProgress, useChatUsed, useProgress, type Live } from "./progress.js";

/**
 * The store is a module singleton watching the dashboard's one socket, so
 * these drive it through the exported handles and read it through the hook,
 * which is how the app sees it.
 */
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send(): void {}
  close(): void {}
}

let source: FakeSocket;

function deliver(event: Record<string, unknown>): void {
  act(() => {
    source.onmessage?.({ data: JSON.stringify({ channel: "events", event }) });
  });
}

describe("progress handover", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "WebSocket",
      Object.assign(
        function WebSocketStub() {
          source = new FakeSocket();
          return source;
        },
        { OPEN: 1 },
      ),
    );
  });

  afterEach(() => {
    cleanup();
    clearProgress("c1");
    vi.unstubAllGlobals();
  });

  it("keeps what a chat has used, apart from its turns, until the line has been away", () => {
    const { result } = renderHook(() => ({ map: useProgress(), used: useChatUsed("c1") }));
    const use = (input: number) => ({ input, cached: 0, output: 0, agents: 0 });
    const tell = (chat: number, turn: number): void => deliver({ kind: "tokens", conversationId: "c1", tokens: { chat: use(chat), turn: use(turn) } });
    act(() => source.onopen?.());
    const { since } = result.current.used;
    // Beside no turn: the chat's figure, and no turn is drawn for it.
    tell(5, 5);
    expect([result.current.used.told?.tokens.chat.input, result.current.map["c1"]]).toEqual([5, undefined]);
    // A new turn's line says nothing until its first message does.
    deliver({ kind: "turn-start", conversationId: "c1" });
    expect(result.current.map["c1"]!.tokens).toBeUndefined();
    tell(9, 4);
    tell(9, 4);
    expect([result.current.used.told?.tokens.chat.input, result.current.map["c1"]!.tokens?.input]).toEqual([9, 4]);
    // What came after its end is the chat's: the line that has gone still is left as it was.
    deliver({ kind: "turn-end", conversationId: "c1" });
    tell(11, 4);
    expect(result.current.used).toEqual({ told: { tokens: { chat: use(11), turn: use(4) }, at: since }, since });
    vi.useFakeTimers();
    act(() => source.onclose?.());
    act(() => vi.advanceTimersByTime(60_000));
    act(() => source.onopen?.());
    vi.useRealTimers();
    expect(result.current.used).toMatchObject({ told: { tokens: { chat: { input: 11 } }, at: since }, since: since + 1 });
  });

  it("keeps what the owner said elsewhere, so the page can show it at once", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1", said: "what time is it", from: "discord", origin: { via: "discord", room: { kind: "channel", name: "verity" } }, files: [{ name: "a.pdf", path: "uploads/a.pdf" }] });
    expect(result.current["c1"]).toMatchObject({ said: "what time is it", from: "discord", origin: { via: "discord", room: { kind: "channel", name: "verity" } }, files: [{ name: "a.pdf", path: "uploads/a.pdf" }], steps: [] });
    deliver({ kind: "turn-start", conversationId: "c1" });
    expect(result.current["c1"]?.said).toBeUndefined();
    // The row a turn runs, when its words waited, so the page lets that row go.
    deliver({ kind: "turn-start", conversationId: "c1", said: "and the red one", pendingId: 9 });
    expect(result.current["c1"]).toMatchObject({ said: "and the red one", pendingId: 9 });
  });

  it("keeps what ran as it was while the line is out, and takes KOS's word for it once it is back", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useProgress());
      act(() => source.onopen?.());
      deliver({ kind: "turn-start", conversationId: "c1", said: "count the books" });
      deliver({ kind: "delta", conversationId: "c1", of: "text", text: "Forty so" });
      act(() => source.onclose?.());
      expect(result.current["c1"]).toMatchObject({ said: "count the books", text: "Forty so" });
      act(() => void vi.advanceTimersByTime(10_000));
      act(() => source.onopen?.());
      expect(result.current["c1"]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts a turn from when the host says it began, so a replay after a reconnect keeps its clock", () => {
    const { result } = renderHook(() => useProgress());
    const began = Date.now() - 90_000;
    deliver({ kind: "turn-start", conversationId: "c1", at: began });
    expect(result.current["c1"]?.since).toBe(began);
    // A clock ahead of this page's never starts the turn in the future.
    deliver({ kind: "turn-start", conversationId: "c1", at: Date.now() + 60_000 });
    expect(result.current["c1"]!.since).toBeLessThanOrEqual(Date.now());
  });

  it("puts a step's picture on the latest step of its tool, as the transcript will", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "browser.act", summary: "Open the form" });
    deliver({ kind: "tool-end", conversationId: "c1", tool: "browser.act", isError: false });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "browser.act", summary: "Fill it in" });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "files.ls", summary: "List ." });
    deliver({ kind: "frame", conversationId: "c1", tool: "browser.act", frameId: 7 });
    const steps = result.current.c1?.steps ?? [];
    expect(steps.map((s) => (s.kind === "tool" ? s.frameId : null))).toEqual([undefined, 7, undefined]);
  });

  it("moves the words said before a step to the steps, so the reply shows only what follows the last", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({ kind: "delta", conversationId: "c1", of: "text", text: "I'll run the scanner." });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "skills.run", summary: "Run research_job_scan" });
    deliver({ kind: "tool-end", conversationId: "c1", tool: "skills.run", isError: false });
    deliver({ kind: "delta", conversationId: "c1", of: "text", text: "Nothing new this hour." });
    const turn = result.current.c1!;
    expect(turn.steps.map((s) => (s.kind === "reasoning" ? `thought: ${s.text}` : s.kind))).toEqual(["thought: I'll run the scanner.", "tool"]);
    expect(turn.text).toBe("Nothing new this hour.");
  });

  it("drops the fragment a turn joined midway had streamed, rather than show it as a step's words", () => {
    const { result } = renderHook(() => useProgress());
    act(() => seedProgress(["c9"]));
    deliver({ kind: "delta", conversationId: "c9", of: "text", text: "the scanner." });
    expect(result.current.c9?.resumed).toBe(true);
    deliver({ kind: "tool-start", conversationId: "c9", tool: "skills.run", summary: "Run research_job_scan" });
    expect(result.current.c9!.steps.map((s) => s.kind)).toEqual(["tool"]);
    expect(result.current.c9!.text).toBe("");
    act(() => clearProgress("c9"));
  });

  it("puts words said mid-turn after the step that took them in, as the transcript keeps them", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1", said: "build a cart" });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "chrome.start", summary: "Start in Chrome" });
    deliver({ kind: "tool-end", conversationId: "c1", tool: "chrome.start", isError: false });
    deliver({ kind: "heard", conversationId: "c1", said: "skip the ebooks", from: "dashboard" });
    deliver({ kind: "tool-start", conversationId: "c1", tool: "browser.visit", summary: "Search", yours: true });
    const steps = result.current.c1?.steps ?? [];
    expect(steps.map((s) => (s.kind === "said" ? `you: ${s.text}` : s.kind === "tool" ? s.tool : s.kind))).toEqual(["chrome.start", "you: skip the ebooks", "browser.visit"]);
    // Where the step works rides with it, so KOS's browser window stays shut for one in the owner's Chrome.
    expect(steps[2]).toMatchObject({ kind: "tool", yours: true });
    expect(steps[1]).toEqual({ kind: "said", text: "skip the ebooks", from: "dashboard" });
  });

  it("keeps a finished turn's steps until the transcript takes over", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({
      kind: "tool-start",
      conversationId: "c1",
      tool: "files.ls",
      summary: "List .",
    });
    deliver({ kind: "turn-end", conversationId: "c1" });

    // The turn is over, but dropping it here is what left the screen with
    // neither the steps nor the transcript for the length of a fetch.
    expect(result.current.c1?.ended).toBe(true);
    expect(result.current.c1?.steps).toHaveLength(1);

    act(() => settleProgress("c1"));
    expect(result.current.c1).toBeUndefined();
  });

  it("will not hand over a turn that has started again", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({ kind: "turn-end", conversationId: "c1" });
    // A fetch that began before this turn started must not throw its steps
    // away when it lands.
    deliver({ kind: "turn-start", conversationId: "c1" });

    act(() => settleProgress("c1"));
    expect(result.current.c1).toBeDefined();
    expect(result.current.c1?.ended).toBeUndefined();
  });

  it("keeps a congregation's roster on the turn, replaced whole as it moves", () => {
    const { result } = renderHook(() => useProgress());
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({
      kind: "congregation",
      conversationId: "c1",
      members: [{ id: "a", title: "A", status: "working" }],
    });
    expect(result.current.c1?.congregation?.members[0]?.status).toBe("working");

    deliver({
      kind: "congregation",
      conversationId: "c1",
      members: [{ id: "a", title: "A", status: "done" }],
    });
    expect(result.current.c1?.congregation?.members[0]?.status).toBe("done");

    // The roster stays up while the combined reply streams in under it.
    deliver({ kind: "delta", conversationId: "c1", of: "text", text: "Combined" });
    expect(result.current.c1?.congregation?.members).toHaveLength(1);
    expect(result.current.c1?.text).toBe("Combined");

    // And a fresh turn starts without it.
    deliver({ kind: "turn-start", conversationId: "c1" });
    expect(result.current.c1?.congregation).toBeUndefined();
  });

  it("seeds a turn that started before the page was open", () => {
    const { result } = renderHook(() => useProgress());
    act(() => seedProgress(["c1"]));
    expect(result.current.c1?.resumed).toBe(true);
  });
});

describe("hearing a turn end", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "WebSocket",
      Object.assign(
        function WebSocketStub() {
          source = new FakeSocket();
          return source;
        },
        { OPEN: 1 },
      ),
    );
  });

  afterEach(() => {
    cleanup();
    clearProgress("c1");
    vi.unstubAllGlobals();
  });

  it("tells a listener which conversation's turn ended, until it stops listening", () => {
    // The chat list refreshes on this, so a reply landing in another thread
    // turns its dot green at once rather than on the next poll.
    renderHook(() => useProgress());
    const ended: string[] = [];
    const stop = onTurnEnd((id) => ended.push(id));
    deliver({ kind: "turn-start", conversationId: "c1" });
    deliver({ kind: "turn-end", conversationId: "c1" });
    expect(ended).toEqual(["c1"]);
    stop();
    deliver({ kind: "turn-end", conversationId: "c1" });
    expect(ended).toEqual(["c1"]);
  });

  it("tells whoever keeps a list that KOS archived a chat, and shows it as no turn", () => {
    const { result } = renderHook(() => useProgress());
    const told: string[] = [];
    const stop = onTurnEnd((id) => told.push(id));
    act(() => deliver({ kind: "archived", conversationId: "c1" }));
    stop();
    expect(told).toEqual(["c1"]);
    expect(result.current).toEqual({});
  });

  it("tells a listener a chat's new name, and leaves the running turn as it was", () => {
    // The list and the header fetch again on this, so a name KOS gives lands within a second of the turn starting.
    const { result } = renderHook(() => useProgress());
    const named: [string, string][] = [];
    const stop = onRenamed((id, title) => named.push([id, title]));
    deliver({ kind: "turn-start", conversationId: "c1", said: "draft me a message" });
    deliver({ kind: "renamed", conversationId: "c1", title: "Devpost support refund" });
    expect(named).toEqual([["c1", "Devpost support refund"]]);
    expect(result.current["c1"]?.steps).toEqual([]);
    stop();
  });
});

describe("who is browsing in KOS's own browser", () => {
  const turn = (steps: Live["steps"]): Live => ({ steps, text: "", since: 0 });
  const step = (tool: string, done: boolean, yours?: true) => ({ kind: "tool" as const, tool, summary: tool, done, isError: false, ...(yours ? { yours } : {}) });

  it("names a turn whose latest browser step ran in KOS's browser", () => {
    expect(browsingNow({ c1: turn([step("browser.visit", false)]) })).toEqual({ id: "c1", doing: "browser.visit" });
  });

  it("leaves out a turn working in the owner's Chrome, even after earlier steps in KOS's", () => {
    expect(browsingNow({ c1: turn([step("chrome.start", true), step("browser.visit", false, true)]) })).toBeNull();
    expect(browsingNow({ c1: turn([step("browser.visit", true), step("chrome.start", true), step("browser.act", true, true)]) })).toBeNull();
    expect(browsingNow({ c1: turn([step("browser.act", true, true)]), c2: turn([step("browser.look", true)]) })).toEqual({ id: "c2" });
  });

  it.each(["browser.tabs", "browser.use_tab", "browser.new_tab", "browser.look", "browser.visit", "browser.act", "browser.eval", "browser.handoff", "browser.watch"])(
    "leaves out %s in the owner's Chrome, running or done",
    (tool) => {
      expect(browsingNow({ c1: turn([step(tool, false, true)]) })).toBeNull();
      expect(browsingNow({ c1: turn([step(tool, true, true)]) })).toBeNull();
    },
  );

  it.each(["browser.use_tab", "browser.new_tab", "browser.look", "browser.visit", "browser.act", "browser.eval", "browser.handoff", "browser.watch"])("names %s in KOS's own browser", (tool) => {
    expect(browsingNow({ c1: turn([step(tool, false)]) })).toEqual({ id: "c1", doing: tool });
  });

  it("leaves out listing the tabs, which works no page and never starts KOS's browser", () => {
    expect(browsingNow({ c1: turn([step("browser.tabs", false)]) })).toBeNull();
    expect(browsingNow({ c1: turn([step("chrome.start", true), step("browser.tabs", true)]) })).toBeNull();
    // A page it did work there earlier in the turn still counts.
    expect(browsingNow({ c1: turn([step("browser.look", true), step("browser.tabs", false)]) })).toEqual({ id: "c1" });
  });
});
