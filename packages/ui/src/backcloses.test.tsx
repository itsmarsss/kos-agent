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

/**
 * A thread of rows `heights` tall in a box 100 tall, laid out by hand (jsdom
 * has no layout): each row's box follows the thread's scroll, so a row that
 * grows above pushes the rest down as a picture loading does.
 */
function lay(box: HTMLElement, heights: number[]): void {
  Object.defineProperty(box, "clientHeight", { value: 100, configurable: true });
  Object.defineProperty(box, "scrollHeight", { get: () => heights.reduce((a, b) => a + b, 0), configurable: true });
  box.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
  [...box.children].forEach((row, i) => {
    (row as HTMLElement).getBoundingClientRect = () => {
      const top = heights.slice(0, i).reduce((a, b) => a + b, 0) - box.scrollTop;
      return { top, bottom: top + heights[i]! } as DOMRect;
    };
  });
}

function Thread({ chat, heights }: { chat: string; heights: number[] }): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useStickToBottom(ref, [chat, heights.length], chat, `thread:${chat}`);
  const rows = heights.length;
  return (
    <div
      data-testid="box"
      ref={(el) => {
        ref.current = el;
        if (el) lay(el, heights);
      }}
    >
      {Array.from({ length: rows }, (_, i) => (
        <p key={i}>row {i}</p>
      ))}
    </div>
  );
}

describe("a thread, on Back", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  });

  it("opens on the message it was left at, held there as what is above it grows; a link opens at the newest", async () => {
    const heights = Array.from({ length: 20 }, () => 100);
    const view = render(<Thread chat="a" heights={heights} />);
    const box = view.getByTestId("box");
    // The reader scrolls up: row 7 is at the top, 30 of it above the edge.
    box.scrollTop = 730;
    box.dispatchEvent(new Event("scroll"));
    window.location.hash = "#/artifacts/x";
    await settle();
    view.unmount();
    history.back();
    await settle();
    // Back: the thread is read again, and a picture in its first row has loaded taller.
    heights[0] = 160;
    const again = render(<Thread chat="a" heights={heights} />);
    const back = again.getByTestId("box");
    await settle();
    expect(back.scrollTop).toBe(790);
    // Another picture above loads while it settles: the place holds, and the newest is not snapped to.
    heights[2] = 140;
    await settle();
    expect(back.scrollTop).toBe(830);
    again.unmount();
    // A link to the same chat is a new entry: the newest.
    window.location.hash = "#/inbox";
    await settle();
    window.location.hash = "#/chats/a";
    await settle();
    const fresh = render(<Thread chat="a" heights={heights} />);
    const box3 = fresh.getByTestId("box");
    expect(box3.scrollTop).toBe(box3.scrollHeight);
  });

  it("keeps the newest only when it was truly at the newest", async () => {
    const heights = Array.from({ length: 20 }, () => 100);
    const view = render(<Thread chat="b" heights={heights} />);
    const box = view.getByTestId("box");
    // 20 px above the bottom: close, but not there, so its place is kept, not "the newest"; two replies come in while away.
    box.scrollTop = 1880;
    box.dispatchEvent(new Event("scroll"));
    window.location.hash = "#/artifacts/y";
    await settle();
    view.unmount();
    history.back();
    await settle();
    heights.push(100, 100);
    const again = render(<Thread chat="b" heights={heights} />);
    const back = again.getByTestId("box");
    await settle();
    expect(back.scrollTop).toBe(1880);
  });
});
