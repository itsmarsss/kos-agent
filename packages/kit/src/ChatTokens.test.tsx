// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TOKENS_LOOK as LOOK, type ChatTokens as Tokens } from "@kos/shared";

import { ChatTokens, TurnTokens } from "./ChatTokens.js";

const use = (input: number, cached: number, output: number, agents = 0) => ({ input, cached, output, agents });
const tokens: Tokens = { chat: use(29_400, 612_000, 8_800, 6_400), turn: use(2_200, 88_000, 900), window: { used: 90_200, of: 200_000 } };
const full: Tokens = { ...tokens, window: { used: 183_000, of: 200_000 } };

describe("what a chat has used, in its head", () => {
  afterEach(cleanup);

  it("is nothing before the chat has used anything", () => {
    const { container } = render(<><ChatTokens tokens={undefined} /><ChatTokens tokens={{ chat: use(0, 0, 0) }} /><TurnTokens use={undefined} /><TurnTokens use={use(0, 0, 0)} /></>);
    expect(container.innerHTML).toBe("");
  });

  it("says new and cached, in words to a screen reader, and is told as it changes to nobody", () => {
    const { container, rerender } = render(<ChatTokens tokens={tokens} />);
    const button = screen.getByRole("button", { name: "38.2 thousand new tokens, 612 thousand cached" });
    expect(button.textContent).toBe("38.2k new612k cached");
    expect(container.querySelector("[aria-live], [role='status'], .chat-tokens-ring")).toBeNull();
    rerender(<ChatTokens tokens={full} />);
    expect(screen.getByRole("button", { name: /cached, Context window 92% full$/ })).toBe(button);
    expect(container.querySelector(".chat-tokens-ring")).not.toBeNull();
  });

  it("opens to the turn beside the chat and the window, counts there as it goes, and gives the focus back", async () => {
    const { rerender } = render(<ChatTokens tokens={tokens} />);
    const button = screen.getByRole("button");
    fireEvent.click(button);
    const card = await screen.findByRole("dialog", { name: "Tokens" });
    await waitFor(() => expect(card.contains(document.activeElement)).toBe(true));
    const row = (name: string): (string | null)[] => within(within(card).getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent);
    expect(row("New")).toEqual(["3.1k", "38.2k"]);
    expect(row("New by sub-agents")).toEqual(["0", "6.4k"]);
    expect(card.textContent).toContain("90.2k of 200k · 45%");
    expect(within(card).queryByRole("button")).toBeNull();
    rerender(<ChatTokens tokens={{ ...tokens, turn: use(5_200, 88_000, 900) }} />);
    expect(row("New")).toEqual(["6.1k", "38.2k"]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it("offers to compact once the window is nearly full, by the keys as well", async () => {
    const onCompact = vi.fn();
    render(<ChatTokens tokens={full} onCompact={onCompact} />);
    fireEvent.click(screen.getByRole("button"));
    const card = await screen.findByRole("dialog");
    await waitFor(() => expect(card.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Compact this chat" }));
    fireEvent.click(document.activeElement!, { detail: 0 });
    expect(onCompact).toHaveBeenCalledOnce();
  });

  it("says why it cannot compact, and goes back to the figure by Shift and Tab", async () => {
    render(<ChatTokens tokens={full} />);
    const button = screen.getByRole("button");
    fireEvent.click(button);
    const card = await screen.findByRole("dialog");
    expect(within(card).getByRole("button", { name: /Compact this chat/ }).textContent).toContain("Clear the message box first");
    await waitFor(() => expect(card.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it("leaves the arrows to scroll what has nothing to choose", async () => {
    render(<ChatTokens tokens={tokens} />);
    fireEvent.click(screen.getByRole("button"));
    const card = await screen.findByRole("dialog");
    expect(fireEvent.keyDown(card, { key: "ArrowDown" })).toBe(true);
  });

  it("keeps a running turn's count from a screen reader, who has the chat's", () => {
    const { container } = render(<>{[use(2_200, 88_000, 900), use(2_600, 0, 800)].map((u) => <span key={u.input} className="live-end"><TurnTokens use={u} /></span>)}</>);
    const [cached, plain] = [...container.querySelectorAll(".live-end")];
    expect([cached!.textContent, plain!.textContent]).toEqual(["3.1k new · 88.0k cached", "3.4k tokens"]);
    expect([...cached!.children].map((e) => e.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
  });

  it("is drawn at the contract's sizes", () => {
    const css = readFileSync(`${import.meta.dirname}/kit.css`, "utf8");
    const px = (selector: string, property: string): number => Number(new RegExp(`^${selector.replace(/\./g, "\\.")} \\{[^}]*?(?:^|[; {])${property}: ([\\d.]+)px`, "m").exec(css)![1]);
    expect([px(".chat-tokens", "height"), px(".chat-tokens", "min-width")]).toEqual([LOOK.tap, LOOK.tap]);
    expect([px(".chat-tokens-words b", "line-height"), px(".chat-tokens-words span", "line-height"), px(".chat-tokens-ring", "width")]).toEqual([LOOK.new.height, LOOK.cached.height, LOOK.ring]);
  });
});
