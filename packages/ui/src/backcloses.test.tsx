// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { Fragment, StrictMode, useEffect, useRef, useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useBackCloses } from "./backcloses.js";
import { useStickToBottom } from "./composer.js";
import { position, replaceHash, startHistory } from "./navhistory.js";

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

  it("stays, opened again by Back while the step past its old entry is still on its way", async () => {
    // Quick Look on a chosen file (its address): shut as the file is opened (?open=1), back as Back leaves that.
    history.replaceState(null, "", "#/files/a.md");
    function Look(): ReactElement {
      const chosen = (): boolean => window.location.hash === "#/files/a.md";
      const [open, setOpen] = useState(chosen);
      useEffect(() => {
        const follow = (): void => setOpen(chosen());
        window.addEventListener("hashchange", follow);
        return () => window.removeEventListener("hashchange", follow);
      }, []);
      useBackCloses(open, () => setOpen(false));
      return <p>{open ? "open" : "shut"}</p>;
    }
    const start = position();
    const view = render(<Look />);
    expect(position()).toBe(start + 1);
    window.location.hash = "#/files/a.md?open=1";
    await settle();
    expect(view.getByText("shut")).toBeTruthy();
    // A busy browser: the step past lands some time after it is asked for.
    const go = history.go.bind(history);
    const slow = vi.spyOn(history, "go").mockImplementation((by) => void setTimeout(() => go(by), 15));
    history.back();
    await settle();
    await settle();
    slow.mockRestore();
    expect(view.getByText("open")).toBeTruthy();
    expect(position()).toBe(start + 1);
    // Its entry is its own: Back shuts it, on the file still.
    history.back();
    await settle();
    expect(view.getByText("shut")).toBeTruthy();
    expect(position()).toBe(start);
  });

  it("stays, opened as another shut by its own close is still stepping off its entry", async () => {
    let first: (open: boolean) => void = () => {};
    let second: (open: boolean) => void = () => {};
    function Two(): ReactElement {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      first = setA;
      second = setB;
      useBackCloses(a, () => setA(false));
      useBackCloses(b, () => setB(false));
      return <p>{b ? "open" : "shut"}</p>;
    }
    const view = render(<Two />);
    const start = position();
    act(() => first(true));
    await settle();
    const step = history.back.bind(history);
    const slow = vi.spyOn(history, "back").mockImplementation(() => void setTimeout(step, 30));
    act(() => first(false));
    await act(() => new Promise<void>((r) => setTimeout(r, 10)));
    act(() => second(true));
    await settle();
    await settle();
    slow.mockRestore();
    expect(view.getByText("open")).toBeTruthy();
    expect(position()).toBe(start + 1);
    history.back();
    await settle();
    expect(view.getByText("shut")).toBeTruthy();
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

  it("waits for a thread that mounts empty, and finds a wordless row by its anchor though messages came in above and below", async () => {
    /** Rows by transcript place, each a picture with no words, 100 tall, its anchor at its start. */
    let ids: number[] = [];
    let fill: (next: number[]) => void = () => {};
    function Anchored(): ReactElement {
      const ref = useRef<HTMLDivElement | null>(null);
      const [rows, setRows] = useState<number[]>(ids);
      fill = setRows;
      useStickToBottom(ref, ["c", rows.length], "c", "thread:c");
      return (
        <div
          data-testid="box"
          ref={(el) => {
            ref.current = el;
            if (!el) return;
            Object.defineProperty(el, "clientHeight", { value: 100, configurable: true });
            Object.defineProperty(el, "scrollHeight", { get: () => el.querySelectorAll("img").length * 100, configurable: true });
            el.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
          }}
        >
          {rows.map((id, i) => (
            <Fragment key={id}>
              <span
                data-anchor={String(id)}
                ref={(a) => {
                  if (a) a.getBoundingClientRect = () => ({ top: i * 100 - ref.current!.scrollTop, bottom: i * 100 - ref.current!.scrollTop }) as DOMRect;
                }}
              />
              <img alt="" />
            </Fragment>
          ))}
        </div>
      );
    }
    ids = Array.from({ length: 20 }, (_, i) => i);
    const view = render(<Anchored />);
    const box = view.getByTestId("box");
    // Picture 7 at the top, 30 of it above the edge.
    box.scrollTop = 730;
    box.dispatchEvent(new Event("scroll"));
    window.location.hash = "#/artifacts/z";
    await settle();
    view.unmount();
    history.back();
    await settle();
    // Back: the thread mounts empty, as a chat does before its messages are read again.
    ids = [];
    const again = render(<Anchored />);
    const back = again.getByTestId("box");
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    // Read in: two earlier ones shown above it now, and three replies below.
    act(() => fill(Array.from({ length: 25 }, (_, i) => i - 2)));
    await settle();
    // Picture 7 now stands ninth: its start at 900, the top 30 past it.
    expect(back.scrollTop).toBe(930);
  });
});

/** An overlay with an address of its own, opened while its page is shown, as a run's page is by `?run=`. */
function Kept({ open }: { open: boolean }): ReactElement {
  useBackCloses(open, () => undefined, { keep: true });
  return <p>{open ? "open" : "shut"}</p>;
}

describe("an overlay with an address of its own", () => {
  it("left by a link while open, is come back to by Back and taken up again rather than stepped over", async () => {
    const view = render(<Kept open={false} />);
    const start = position();
    view.rerender(<Kept open />);
    await settle();
    expect(position()).toBe(start + 1);
    // A link away: the address moves on, the page goes with it, and its overlay's entry is kept.
    window.location.hash = "#/chats/b";
    await settle();
    view.unmount();
    await settle();
    expect(position()).toBe(start + 2);
    history.back();
    await settle();
    expect(position()).toBe(start + 1);
    // The page opens it again from its address: the same entry, not one more over it.
    render(<Kept open />);
    await settle();
    expect(position()).toBe(start + 1);
    history.back();
    await settle();
    expect(position()).toBe(start);
  });
});

/** An overlay its address opens (`?o=1` on the entry over the page's), as a run's page is by `?run=`. */
function Addressed(): ReactElement {
  const says = (): boolean => window.location.hash.endsWith("?o=1");
  const [open, setOpen] = useState(says);
  useEffect(() => {
    const read = (): void => setOpen(says());
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
    };
  }, []);
  useBackCloses(open, () => setOpen(false), { keep: true });
  useEffect(() => {
    const href = open ? "#/chats/a?o=1" : "#/chats/a";
    if (window.location.hash !== href) replaceHash(href);
  }, [open]);
  openIt = () => setOpen(true);
  return <p>{open ? "open" : "shut"}</p>;
}

describe("an overlay its address opens", () => {
  it("comes back on Forward after Back on its own entry, not on another made over it", async () => {
    const view = render(<Addressed />);
    const start = position();
    act(() => openIt());
    await settle();
    expect(position()).toBe(start + 1);
    const entries = history.length;
    history.back();
    await settle();
    expect(view.getByText("shut")).toBeTruthy();
    history.forward();
    await settle();
    expect(view.getByText("open")).toBeTruthy();
    expect(position()).toBe(start + 1);
    expect(history.length).toBe(entries);
    history.back();
    await settle();
    expect(position()).toBe(start);
    expect(view.getByText("shut")).toBeTruthy();
  });
});

describe("an addressed overlay the window widens past", () => {
  it("keeps its entry and its address when it stops being over the page but is still shown", async () => {
    const Widening = ({ over }: { over: boolean }): ReactElement => {
      useBackCloses(over, () => undefined, { keep: true, stays: true });
      useEffect(() => replaceHash("#/chats/a?o=1"), []);
      return <p>shown</p>;
    };
    const view = render(<Widening over />);
    await settle();
    const at = position();
    view.rerender(<Widening over={false} />);
    await settle();
    expect(position()).toBe(at);
    expect(window.location.hash).toBe("#/chats/a?o=1");
  });
});
