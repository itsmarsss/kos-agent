// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useRef, useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBackCloses } from "./backcloses.js";
import { useStickToBottom } from "./composer.js";
import { position, startHistory } from "./navhistory.js";

/** Lets the browser's queued work (a step's popstate, a hashchange, a let-go) run. */
const settle = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, 30)));

let stop: () => void;
beforeEach(async () => {
  sessionStorage.clear();
  history.replaceState(null, "", "#/chats/a");
  await new Promise((r) => setTimeout(r, 20));
  stop = startHistory(window);
});
afterEach(() => {
  cleanup();
  stop();
});

let openIt: () => void = () => {};
let shutIt: () => void = () => {};
function Overlay({ onClose }: { onClose?: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  openIt = () => setOpen(true);
  shutIt = () => setOpen(false);
  useBackCloses(open, () => {
    onClose?.();
    setOpen(false);
  });
  return <p>{open ? "open" : "shut"}</p>;
}

describe("an overlay Back closes", () => {
  it("shuts on Back and leaves the page where it was", async () => {
    const closed = vi.fn();
    const view = render(<Overlay onClose={closed} />);
    const start = position();
    act(() => openIt());
    await settle();
    expect(position()).toBe(start + 1);
    expect(window.location.hash).toBe("#/chats/a");
    history.back();
    await settle();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(view.getByText("shut")).toBeTruthy();
    expect(position()).toBe(start);
    expect(window.location.hash).toBe("#/chats/a");
  });

  it("takes its entry back off when shut by its own close, so the next Back leaves the page", async () => {
    render(<Overlay />);
    const start = position();
    act(() => openIt());
    await settle();
    act(() => shutIt());
    await settle();
    expect(position()).toBe(start);
  });

  it("makes one entry under React's dev mode, which mounts twice", async () => {
    render(
      <StrictMode>
        <Overlay />
      </StrictMode>,
    );
    const start = position();
    act(() => openIt());
    await settle();
    expect(position()).toBe(start + 1);
    act(() => shutIt());
    await settle();
    expect(position()).toBe(start);
  });
});

/** A thread as tall as `height`, in a box 100 tall, that sticks to its bottom and keeps its place under `chat`. */
function Thread({ chat, height }: { chat: string; height: number }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useStickToBottom(ref, [chat, height], chat, `thread:${chat}`);
  return (
    <div
      data-testid="box"
      ref={(el) => {
        ref.current = el;
        if (!el) return;
        Object.defineProperty(el, "clientHeight", { value: 100, configurable: true });
        Object.defineProperty(el, "scrollHeight", { value: height, configurable: true });
      }}
    />
  );
}

describe("a thread, on Back", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  });

  it("opens where it was left, not at the newest; a link to it opens at the newest", async () => {
    const view = render(<Thread chat="a" height={1000} />);
    const box = view.getByTestId("box");
    expect(box.scrollTop).toBe(1000);
    // The reader scrolls up to read.
    box.scrollTop = 300;
    box.dispatchEvent(new Event("scroll"));
    window.location.hash = "#/artifacts/x";
    await settle();
    view.unmount();
    history.back();
    await settle();
    const again = render(<Thread chat="a" height={1000} />);
    await settle();
    expect(again.getByTestId("box").scrollTop).toBe(300);
    again.unmount();
    // A link to the same chat is a new entry: the newest.
    window.location.hash = "#/inbox";
    await settle();
    window.location.hash = "#/chats/a";
    await settle();
    const fresh = render(<Thread chat="a" height={1000} />);
    expect(fresh.getByTestId("box").scrollTop).toBe(1000);
  });
});
