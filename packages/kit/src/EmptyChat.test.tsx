// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_ASKS, CHAT_EMPTY_LOOK as LOOK } from "@kos/shared";

import { EmptyChat } from "./EmptyChat.js";

afterEach(cleanup);

describe("an empty chat", () => {
  it("is the face and the things to ask, each sent as it reads, and no sentence", () => {
    const onAsk = vi.fn();
    const { container } = render(<EmptyChat link="on" asks={CHAT_ASKS.chrome} onAsk={onAsk} />);
    expect(container.querySelector(".blob--idle")).not.toBeNull();
    expect(container.textContent).toBe(CHAT_ASKS.chrome.join(""));
    fireEvent.click(screen.getByRole("button", { name: CHAT_ASKS.chrome[1] }));
    expect(onAsk.mock.calls).toEqual([[CHAT_ASKS.chrome[1]]]);
  });

  it("says why KOS cannot be asked, the face asleep, and takes no press meanwhile", async () => {
    const onAsk = vi.fn();
    const { container, rerender } = render(<EmptyChat link="on" asks={CHAT_ASKS.chrome} onAsk={onAsk} mood="working" />);
    expect(container.querySelector(".blob--working")).not.toBeNull();
    rerender(<EmptyChat link="away" asks={CHAT_ASKS.chrome} onAsk={onAsk} mood="working" />);
    expect(container.querySelector(".blob--asleep")).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Can't reach KOS");
    expect(container.querySelector(".chat-empty-asks")?.hasAttribute("inert") ?? true).toBe(true);
    await waitFor(() => expect(container.querySelector(".chat-empty-asks")).toBeNull());
    // A header says it: the face asleep alone.
    rerender(<EmptyChat link="away" said asks={CHAT_ASKS.chrome} onAsk={onAsk} />);
    await waitFor(() => expect(container.querySelector(".chat-empty-line, .chat-empty-ask")).toBeNull());
    expect(container.querySelector(".blob--asleep")).not.toBeNull();
  });

  it("is drawn at the contract's sizes", () => {
    const css = readFileSync(`${import.meta.dirname}/kit.css`, "utf8");
    const rule = (selector: string): string => new RegExp(`^${selector.replace(/[.:]/g, "\\$&")} \\{([^}]*)\\}`, "m").exec(css)![1]!;
    expect(rule(".chat-empty")).toContain(`gap: ${LOOK.gap}px`);
    expect(rule(".chat-empty-asks")).toContain(`gap: ${LOOK.ask.gap}px`);
    expect(rule(".chat-empty-ask")).toContain(`height: ${LOOK.ask.height}px; padding: 0 ${LOOK.ask.pad}px`);
    // A step of the scale each: 15 and 14 at a desk.
    expect(rule(".chat-empty-line")).toContain("font-size: var(--text-lg)");
    expect(rule(".chat-empty-ask")).toContain("font-size: var(--text-md)");
    expect(rule(".chat-empty-ask::after")).toContain(`height: ${LOOK.ask.tap}px`);
  });
});
