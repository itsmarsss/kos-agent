// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clockWords, MESSAGE_MENU_LOOK } from "@kos/shared";

import { holdWords, MessageMark, useMessageMenu, type MenuMessage } from "./MessageMenu.js";

const AT = Date.UTC(2026, 10, 18, 14, 41);
const spaced = (s: string | null | undefined): string => (s ?? "").replace(/\s/g, " ");
const MESSAGES: Record<string, MenuMessage> = {
  last: { state: "last", own: true, changed: false, words: "Compare these mugs", of: "your message “Compare these mugs”", at: AT },
  busy: { state: "working", own: true, changed: false, words: "Compare", of: "your message “Compare”", at: AT },
  reply: { state: "kos", own: false, changed: true, words: "The 12 oz.", of: "KOS's reply “The 12 oz.”", at: AT },
};

const does = vi.fn();
const copied = vi.fn();
function Thread({ messages = MESSAGES }: { messages?: Record<string, MenuMessage> }): ReactElement {
  const menus = useMessageMenu({ of: (id) => messages[id], act: does, copied });
  return (
    <>
      <div {...menus.area}>
        {Object.entries(messages).map(([id, message]) => (
          <div key={id} data-testid={id}>
            <div {...holdWords(id, message.state === "kos" ? "kos" : "owner", menus.held === id)}>
              <p>{message.words}</p>
              <a href="#there">a link</a>
              <pre>code</pre>
            </div>
            <MessageMark id={id} message={message} opened={menus.opened === id} ways={menus.ways} />
          </div>
        ))}
      </div>
      {menus.menu}
    </>
  );
}

const writeText = vi.fn(async (_: string) => undefined);
beforeEach(() => void vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } })));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const items = (): (string | null)[] => screen.getAllByRole("menuitem").map((el) => el.textContent);
const hold = (el: Element): void => {
  vi.useFakeTimers();
  fireEvent.pointerDown(el, { pointerType: "touch", clientX: 20, clientY: 30 });
  act(() => void vi.advanceTimersByTime(MESSAGE_MENU_LOOK.hold + 50));
  vi.useRealTimers();
};

describe("a message's mark", () => {
  it("opens its menu, or copies by itself where that is all there is", async () => {
    render(<Thread />);
    const more = screen.getByRole("button", { name: "More for your message “Compare these mugs”" });
    fireEvent.click(more);
    expect(items()).toEqual(["Copy", "Edit", "Retry"]);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(does).toHaveBeenCalledWith("last", "edit");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy your message “Compare”" })));
    expect(writeText).toHaveBeenCalledWith("Compare");
    expect(copied).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: "Copied your message “Compare”" })).toBeTruthy();
  });

  it("gives the focus back to the mark on Escape", () => {
    render(<Thread />);
    const more = screen.getByRole("button", { name: /^More for KOS's reply/ });
    fireEvent.click(more);
    expect(items()).toEqual(["Copy", "Undo changes…"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(document.activeElement).toBe(more);
  });

  it("goes with its message", () => {
    const { rerender } = render(<Thread />);
    fireEvent.click(screen.getByRole("button", { name: /^More for your message/ }));
    rerender(<Thread messages={{ reply: MESSAGES["reply"]! }} />);
    expect(screen.queryByRole("button", { name: /^More for your message/ })).toBeNull();
    rerender(<Thread />);
    expect(screen.getByRole("button", { name: /^More for your message/ }).getAttribute("aria-expanded")).toBe("false");
  });
});

describe("a menu open on a message that waits", () => {
  const waits: MenuMessage = { state: "queued", own: true, changed: false, words: "Order flour", of: "your message “Order flour”" };
  const next: MenuMessage = { ...waits, words: "Order rye", of: "your message “Order rye”" };
  const open = {
    "its mark": () => fireEvent.click(screen.getByRole("button", { name: /Order flour/ })),
    "a hold": () => hold(screen.getByText("Order flour")),
  };

  it.each(Object.entries(open))("is over as KOS begins on it, by %s: no other thing comes under the press", async (_, opens) => {
    const { rerender } = render(<Thread messages={{ a: waits, b: next }} />);
    opens();
    const drop = screen.getByRole("menuitem", { name: "Drop" });
    // Begun, and later done: neither what it is then nor the next in the queue takes the press.
    for (const a of [{ ...waits, state: "working" as const }, { ...waits, state: "last" as const }]) {
      rerender(<Thread messages={{ a, b: next }} />);
      fireEvent.click(drop);
      expect(does).not.toHaveBeenCalled();
    }
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    rerender(<Thread messages={{ b: next }} />);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("a finger's hold on a message", () => {
  it("opens the menu under its time, with Select text, and lights what is held", () => {
    render(<Thread />);
    hold(screen.getByText("Compare these mugs"));
    expect(items()).toEqual(["Copy", "Select text", "Edit", "Retry"]);
    expect(spaced(document.querySelector(".kos-menu-head")?.textContent)).toBe(spaced(clockWords(AT)));
    expect(document.querySelectorAll("[data-held]")).toHaveLength(1);
  });

  it("leaves links and code their own presses", () => {
    render(<Thread />);
    hold(screen.getAllByText("a link")[0]!);
    hold(screen.getAllByText("code")[0]!);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("selects the words when asked to, which are a finger's own to select until none is", () => {
    render(<Thread />);
    const words = document.querySelector<HTMLElement>('[data-hold-id="last"]')!;
    hold(screen.getByText("Compare these mugs"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select text" }));
    expect([getSelection()?.anchorNode, getSelection()?.isCollapsed]).toEqual([words, false]);
    expect(words.dataset["selecting"]).toBe("");
    getSelection()?.removeAllRanges();
    fireEvent(document, new Event("selectionchange"));
    expect(words.dataset["selecting"]).toBeUndefined();
  });
});

it("is drawn at the sizes every app draws it at", () => {
  const css = readFileSync(join(import.meta.dirname, "kit.css"), "utf8");
  const { size, gap } = MESSAGE_MENU_LOOK.mark;
  expect(css).toContain(`width: ${size}px; height: ${size}px; border-radius: 50%; color: var(--muted); cursor: pointer; opacity: 0;`);
  expect(css).toContain(`.msg-mark::after { content: ""; position: absolute; inset: -${gap}px; }`);
});
