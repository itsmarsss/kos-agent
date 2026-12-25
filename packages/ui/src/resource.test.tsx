// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { changed, dropAll, keep, KEPT_MAX_CHARS, KEPT_ONE_MAX_CHARS, peek, reload, SHARE_MS, tick, useKept, useResource } from "./resource.js";

afterEach(() => {
  cleanup();
  dropAll();
});

function Page({ name, read, live = false }: { name: string; read: () => Promise<string>; live?: boolean }): React.ReactElement {
  const { data, error, reload: again } = useResource(name, read, { live });
  return (
    <div>
      <p>{data ?? (error ? "failed" : "placeholder")}</p>
      <button type="button" onClick={again}>
        Again
      </button>
    </div>
  );
}

describe("the dashboard's kept reads", () => {
  it("draws what a page last read at once on the next visit, and reads again quietly", async () => {
    let answer = "first";
    const read = vi.fn(() => Promise.resolve(answer));
    const first = render(<Page name="home" read={read} />);
    expect(screen.getByText("placeholder")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("first")).toBeTruthy());
    first.unmount();
    answer = "second";
    render(<Page name="home" read={read} />);
    // No placeholder on the way back: the last read, then the new one in its place.
    expect(screen.getByText("first")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("second")).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("makes one request for two askers of the same thing", async () => {
    let done: (v: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((ok) => (done = ok)));
    render(
      <>
        <Page name="list" read={read} />
        <Page name="list" read={read} />
      </>,
    );
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => done("rows"));
    expect(screen.getAllByText("rows")).toHaveLength(2);
  });

  it("keeps the same value when a read answers with what is held, so nothing is drawn again", async () => {
    const rows = ["a", "b"];
    let draws = 0;
    function List(): React.ReactElement {
      const { data } = useResource("rows", () => Promise.resolve(rows));
      draws += 1;
      return <p>{data?.join(",") ?? "placeholder"}</p>;
    }
    render(<List />);
    await waitFor(() => expect(screen.getByText("a,b")).toBeTruthy());
    const before = draws;
    await act(async () => void (await reload("rows", () => Promise.resolve(rows))));
    expect(draws).toBe(before);
  });

  it("reads what is on screen again after a change, and only a live read on a tick", async () => {
    const still = vi.fn(() => Promise.resolve("still"));
    const live = vi.fn(() => Promise.resolve("live"));
    const gone = vi.fn(() => Promise.resolve("gone"));
    render(<Page name="gone" read={gone} />).unmount();
    render(
      <>
        <Page name="still" read={still} />
        <Page name="live" read={live} live />
      </>,
    );
    await waitFor(() => expect(screen.getByText("live")).toBeTruthy());
    act(() => tick());
    await waitFor(() => expect(live).toHaveBeenCalledTimes(2));
    expect(still).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    changed();
    changed();
    await act(async () => void (await vi.runAllTimersAsync()));
    vi.useRealTimers();
    expect(still).toHaveBeenCalledTimes(2);
    expect(live).toHaveBeenCalledTimes(3);
    // A page that is not open is not read for.
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("keeps the last read on screen when a later one fails, and says a first read failed", async () => {
    let fail = false;
    const read = vi.fn(() => (fail ? Promise.reject(new Error("down")) : Promise.resolve("kept")));
    render(<Page name="flaky" read={read} />);
    await waitFor(() => expect(screen.getByText("kept")).toBeTruthy());
    fail = true;
    await act(async () => screen.getByRole("button", { name: "Again" }).click());
    expect(screen.getByText("kept")).toBeTruthy();
    cleanup();
    render(<Page name="never" read={() => Promise.reject(new Error("down"))} />);
    await waitFor(() => expect(screen.getByText("failed")).toBeTruthy());
  });

  it("keeps a value a page read its own way, and forgets everything on a lockout", async () => {
    keep("chat:a", { events: [1] });
    expect(peek<{ events: number[] }>("chat:a")?.events).toEqual([1]);
    const read = vi.fn(() => Promise.resolve("fresh"));
    render(<Page name="locked" read={read} />);
    await waitFor(() => expect(screen.getByText("fresh")).toBeTruthy());
    act(() => dropAll());
    expect(peek("chat:a")).toBeUndefined();
    // Still open: read again from nothing.
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it("keeps a page's own state between visits, by its key", () => {
    function Runs({ list }: { list: string }): React.ReactElement {
      const [rows, setRows] = useKept<string[] | null>(`runs:${list}`, null);
      return (
        <button type="button" onClick={() => setRows((was) => [...(was ?? []), `row ${(was ?? []).length}`])}>
          {rows ? rows.join(",") : "placeholder"}
        </button>
      );
    }
    const first = render(<Runs list="all" />);
    act(() => screen.getByRole("button").click());
    act(() => screen.getByRole("button").click());
    expect(screen.getByText("row 0,row 1")).toBeTruthy();
    first.unmount();
    // Opened again: what it held, at once.
    const again = render(<Runs list="all" />);
    expect(screen.getByText("row 0,row 1")).toBeTruthy();
    // Another key with nothing kept shows what is held until its own is set; one with something kept takes it.
    keep("runs:failed", ["only failed"]);
    again.rerender(<Runs list="failed" />);
    expect(screen.getByText("only failed")).toBeTruthy();
  });

  it("says what it drew from an earlier visit is stale until a read answers, and never before anything was read", async () => {
    function Asks({ read }: { read: () => Promise<string> }): React.ReactElement {
      const { data, stale } = useResource("asks", read);
      return <p>{data === undefined ? "placeholder" : `${data}${stale ? " (stale)" : ""}`}</p>;
    }
    let done: (v: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((ok) => (done = ok)));
    const first = render(<Asks read={read} />);
    expect(screen.getByText("placeholder")).toBeTruthy();
    await act(async () => done("one ask"));
    // Its own first read: nothing kept was drawn, so nothing is stale.
    await waitFor(() => expect(screen.getByText("one ask")).toBeTruthy());
    first.unmount();
    render(<Asks read={read} />);
    expect(screen.getByText("one ask (stale)")).toBeTruthy();
    await act(async () => done("no asks"));
    await waitFor(() => expect(screen.getByText("no asks")).toBeTruthy());
  });

  it("clears stale when KOS answers that nothing changed: the same object back, the page told once and no more", async () => {
    const kept = { asks: 1 };
    let draws = 0;
    function Asks({ read }: { read: () => Promise<{ asks: number }> }): React.ReactElement {
      const { data, stale } = useResource("asks", read, { live: true });
      draws += 1;
      return <p>{data === undefined ? "placeholder" : `${data.asks} ask${stale ? " (stale)" : ""}`}</p>;
    }
    // What a read answered 304 gives back: the held object itself.
    const read = vi.fn(() => Promise.resolve(kept));
    const first = render(<Asks read={read} />);
    await waitFor(() => expect(screen.getByText("1 ask")).toBeTruthy());
    first.unmount();
    let land: (v: { asks: number }) => void = () => undefined;
    read.mockImplementation(() => new Promise((ok) => (land = ok)));
    render(<Asks read={read} />);
    expect(screen.getByText("1 ask (stale)")).toBeTruthy();
    await act(async () => land(kept));
    await waitFor(() => expect(screen.getByText("1 ask")).toBeTruthy());
    // Confirmed: later polls that find nothing new draw nothing again.
    read.mockImplementation(() => Promise.resolve(kept));
    const settled = draws;
    await act(async () => tick());
    await act(async () => tick());
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(draws).toBe(settled);
  });

  it("reads again after a change, never waiting on a read that left before it", async () => {
    let land: (v: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((ok) => (land = ok)));
    render(<Page name="asks" read={read} />);
    expect(read).toHaveBeenCalledTimes(1);
    const early = land;
    read.mockImplementation(() => Promise.resolve("after"));
    changed();
    await waitFor(() => expect(screen.getByText("after")).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2);
    // The earlier read lands late: it is not what shows.
    await act(async () => early("before"));
    expect(screen.getByText("after")).toBeTruthy();
  });

  it("stays stale when the read fails, and Again gives up on a read that hangs", async () => {
    function Asks({ read }: { read: () => Promise<string> }): React.ReactElement {
      const { data, stale, error, reload: again } = useResource("asks", read);
      return (
        <button type="button" onClick={again}>
          {`${data ?? "placeholder"}${stale ? " (stale)" : ""}${error ? " (failed)" : ""}`}
        </button>
      );
    }
    keep("asks", "one ask");
    const read = vi.fn<() => Promise<string>>(() => Promise.reject(new Error("no route")));
    render(<Asks read={read} />);
    await waitFor(() => expect(screen.getByText("one ask (stale) (failed)")).toBeTruthy());
    // A read that never answers: pressed again, a new one is sent rather than waited on.
    read.mockImplementation(() => new Promise<string>(() => undefined));
    act(() => screen.getByRole("button").click());
    expect(read).toHaveBeenCalledTimes(2);
    read.mockImplementation(() => Promise.resolve("no asks"));
    act(() => screen.getByRole("button").click());
    expect(read).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.getByText("no asks")).toBeTruthy());
  });

  it("stops waiting on a read that has been out too long", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const hung = vi.fn(() => new Promise<string>(() => undefined));
      void reload("slow", hung);
      void reload("slow", hung);
      expect(hung).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + SHARE_MS + 1);
      await expect(reload("slow", () => Promise.resolve("here"))).resolves.toBe("here");
      expect(peek("slow")).toBe("here");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps no more than its size allows: the oldest go first, and one too large is not kept at all", () => {
    const big = (n: number): string => "x".repeat(n);
    keep("huge", big(KEPT_ONE_MAX_CHARS + 1));
    expect(peek("huge")).toBeUndefined();
    const each = Math.floor(KEPT_ONE_MAX_CHARS / 2);
    const count = Math.ceil(KEPT_MAX_CHARS / each) + 2;
    for (let i = 0; i < count; i++) keep(`chat:${i}`, big(each));
    expect(peek("chat:0")).toBeUndefined();
    expect(peek(`chat:${count - 1}`)).toBeDefined();
  });
});
