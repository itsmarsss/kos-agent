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

let memory: ChatMemory;
function Chat({ turn, compact }: { turn: number; compact?: () => void }): ReactElement {
  const anchor = useRef<HTMLButtonElement>(null);
  memory = useChatMemory({ conversationId: "c1", refreshKey: turn, anchor, back: anchor, compact });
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
  it("says the limit nearer to being spent, and the model's window where it is known", () => {
    expect(memoryWords(use({}))).toEqual({ kept: "Chat memory 10% used · 2 of 40 messages" });
    expect(memoryWords(use({ exchanges: 36, pictures: 1 }))).toEqual({ kept: "Chat memory 90% used · 36 of 40 messages · 1 picture", level: "high" });
    expect(memoryWords(use({}, { window: 200_000, last: { inputTokens: 12_300, model: "m" } } as Partial<ContextUse>))?.kept).toBe("Chat memory 10% used · 2 of 40 messages · last message 12.3k of 200.0k tokens");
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
