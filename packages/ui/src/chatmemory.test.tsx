// @vitest-environment jsdom
import { useRef, type ReactElement } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { api, type ContextUse } from "./api.js";
import { memoryWords, useChatMemory, type ChatMemory } from "./chatmemory.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});

const use = (history: Partial<NonNullable<ContextUse["history"]>>, more: Partial<ContextUse> = {}): ContextUse =>
  ({ conversationId: "c1", history: { historyChars: 100, maxChars: 1000, exchanges: 2, maxExchanges: 40, ...history }, ...more }) as ContextUse;

/** What the stream has told of the chat, and how often it has come back. */
const line = vi.hoisted(() => ({ used: { told: undefined as unknown, since: 0 } }));
vi.mock("./progress.js", async (actual) => ({ ...(await actual<object>()), useChatUsed: () => line.used }));

let memory: ChatMemory;
/** The chat's input at each render. */
const drawn: (number | undefined)[] = [];
function Chat({ turn, compact, id = "c1" }: { turn: number; compact?: () => void; id?: string }): ReactElement {
  const anchor = useRef<HTMLButtonElement>(null);
  memory = useChatMemory({ conversationId: id, refreshKey: turn, anchor, back: anchor, compact });
  drawn.push(memory.tokens?.chat.input);
  return (
    <>
      <button type="button" ref={anchor}>
        Add
      </button>
      {memory.panel}
    </>
  );
}

describe("how full a chat is, in words", () => {
  it("says the limit nearer to being spent, and nothing of the model's window, which the chat's tokens say", () => {
    expect(memoryWords(use({}))).toEqual({ kept: "Chat memory 10% used · 2 of 40 messages" });
    expect(memoryWords(use({ exchanges: 36, pictures: 1 }))).toEqual({ kept: "Chat memory 90% used · 36 of 40 messages · 1 picture", level: "high" });
  });

  it("never says a percentage past the limit", () => {
    expect(memoryWords(use({ exchanges: 55 }))).toEqual({ kept: "Chat memory full · 40 of 40 messages", level: "full" });
  });

  it("says nothing of a chat with no history", () => {
    expect(memoryWords(null)).toBeNull();
    expect(memoryWords(use({ historyChars: 2 }))).toBeNull();
  });
});

describe("a chat's memory in the message box's plus", () => {
  const recalled = (at: number): Partial<ContextUse> => ({ recalled: { at, projectSlug: null, facts: [{ id: 1, key: "name", value: "Sam", scope: "global", pinned: false, trust: "owner" }], events: [] } }) as Partial<ContextUse>;

  it("opens what was remembered, and shuts it when the next turn's comes", async () => {
    vi.spyOn(api, "context").mockResolvedValueOnce(use({ exchanges: 55 }, recalled(1))).mockResolvedValueOnce(use({}, recalled(2)));
    const { rerender } = render(<Chat turn={1} compact={() => undefined} />);
    await waitFor(() => expect(memory.items.map((i) => i.label)).toEqual(["What KOS remembered", "Compact this chat"]));
    expect(memory.items[0]!.hint).toBe("1 thing it knows");
    expect(memory.note).toEqual({ words: "Chat memory full", tone: "warn" });
    act(() => memory.items[0]!.act());
    expect(screen.getByRole("dialog", { name: "What KOS remembered for this turn" }).textContent).toContain("Chat memory full");
    rerender(<Chat turn={2} compact={() => undefined} />);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(memory.note).toBeUndefined();
  });

  it("says when nothing matched, and offers no compacting over words in the box", async () => {
    vi.spyOn(api, "context").mockResolvedValue(use({}, { recalled: { at: 1, projectSlug: null, facts: [], events: [] } } as Partial<ContextUse>));
    render(<Chat turn={1} />);
    await waitFor(() => expect(memory.items).toHaveLength(2));
    expect(memory.items.map((i) => [i.hint, i.disabled])).toEqual([["Nothing matched the last message", true], ["Chat memory 10% used · 2 of 40 messages", true]]);
  });
});

describe("what a chat has used, told and read", () => {
  const tokens = (input: number): ContextUse["tokens"] => ({ chat: { input, cached: 0, output: 0, agents: 0 } });
  const shown = (): number | undefined => memory.tokens?.chat.input;
  afterEach(() => void (line.used = { told: undefined, since: 0 }));

  it("keeps the newest it was told while the line is away and back, until a read made since, and when that fails", async () => {
    const context = vi.spyOn(api, "context").mockResolvedValueOnce(use({}, { tokens: tokens(5) }));
    const { rerender } = render(<Chat turn={1} />);
    await waitFor(() => expect(shown()).toBe(5));
    line.used = { told: { tokens: tokens(9), at: 0 }, since: 0 };
    rerender(<Chat turn={1} />);
    expect(shown()).toBe(9);

    let fails = (_: Error): void => undefined;
    context.mockReturnValueOnce(new Promise((_, no) => (fails = no)));
    line.used = { ...line.used, since: 1 };
    rerender(<Chat turn={1} />);
    expect(shown()).toBe(9);
    await act(async () => fails(new Error("away")));
    expect(shown()).toBe(9);

    context.mockResolvedValueOnce(use({}, { tokens: tokens(12) }));
    rerender(<Chat turn={2} />);
    await waitFor(() => expect(shown()).toBe(12));
    // Away and back again, nothing told between.
    context.mockRejectedValueOnce(new Error("away"));
    line.used = { ...line.used, since: 2 };
    rerender(<Chat turn={2} />);
    await act(async () => undefined);
    expect(shown()).toBe(12);
    line.used = { told: { tokens: tokens(14), at: 2 }, since: 2 };
    rerender(<Chat turn={2} />);
    expect(shown()).toBe(14);
  });

  it("never shows another chat's", async () => {
    vi.spyOn(api, "context").mockResolvedValueOnce(use({}, { tokens: tokens(5) })).mockReturnValue(new Promise(() => undefined));
    const { rerender } = render(<Chat turn={1} />);
    await waitFor(() => expect(shown()).toBe(5));
    drawn.length = 0;
    rerender(<Chat turn={1} id="c2" />);
    expect(drawn.every((n) => n === undefined)).toBe(true);
    expect(drawn.length).toBeGreaterThan(0);
  });
});
