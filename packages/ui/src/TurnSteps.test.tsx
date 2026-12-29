// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Steps, type StepsRow } from "@kos/kit";

import { PictureGallery } from "./Lightbox.js";
import { socket } from "./socket.js";
import { headline, stretchesOf, TurnSteps, type StepEvent } from "./TurnSteps.js";

afterEach(cleanup);

let place = 0;
/** A step's chip, opened, in a place of its own. */
function opened(event: StepEvent, runs = false): HTMLElement {
  const { container } = render(<TurnSteps items={[event]} place={`p${place++}`} runs={runs} />);
  fireEvent.click(container.querySelector(".steps-chip")!);
  return container;
}
const rowOf = (c: HTMLElement): HTMLButtonElement => c.querySelector<HTMLButtonElement>("button.steps-row")!;

describe("what a turn's steps saw", () => {
  const shot = (id: number): StepEvent => ({ kind: "tool", name: "browser.open", summary: `Open ${id}`, args: {}, result: "ok", frameId: id });
  let come: (of: Element) => void;
  let signs: string[];
  beforeEach(() => {
    const watched = new Map<Element, () => void>();
    come = (of) => act(() => watched.get(of)?.());
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private readonly told: (r: { isIntersecting: boolean }[]) => void) {}
      observe(el: Element): void { watched.set(el, () => this.told([{ isIntersecting: true }])); }
      disconnect(): void {}
    });
    signs = [];
    vi.stubGlobal("fetch", async (path: string) => {
      signs.push(path);
      return new Response(JSON.stringify({ url: `/signed/${signs.length}`, expiresAt: Date.now() + 900_000 }), { status: 200 });
    });
    sessionStorage.setItem("kos.dashboardToken", "s3cret");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });
  const frames = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>(".step-picture")];
  const src = (of: HTMLElement): string | null | undefined => of.querySelector("img")?.getAttribute("src");

  it("is asked for as each comes near, its frame there before, and afresh when its address has lapsed", async () => {
    const { container: c } = render(<TurnSteps items={[shot(1), shot(2)]} place={`p${place++}`} />);
    expect(frames(c)).toHaveLength(2);
    expect([signs, c.querySelector("img")]).toEqual([[], null]);
    const [first, second] = frames(c) as [HTMLElement, HTMLElement];
    come(second);
    await waitFor(() => expect(src(second)).toBe("/signed/1"));
    expect(signs).toHaveLength(1);
    expect(src(first)).toBeUndefined();
    expect(frames(c)[1]).toBe(second);
    fireEvent.error(second.querySelector("img")!);
    await waitFor(() => expect(src(second)).toBe("/signed/2"));
  });

  it("asks for no more addresses once a picture is here, as long as it stays", async () => {
    vi.useFakeTimers();
    try {
      const { container: c } = render(<TurnSteps items={[shot(1), shot(2)]} place={`p${place++}`} />);
      const [here, late] = frames(c) as [HTMLElement, HTMLElement];
      come(here);
      come(late);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(signs).toHaveLength(2);
      fireEvent.load(here.querySelector("img")!);
      // Past an hour of addresses good for 15 minutes: only the one that has not come has its own renewed.
      for (let i = 0; i < 4; i++) await act(() => vi.advanceTimersByTimeAsync(900_000));
      expect(src(here)).toBe("/signed/1");
      expect(signs.slice(2).length).toBeGreaterThanOrEqual(3);
      expect(signs.slice(2).every((s) => s === signs[1])).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("say so quietly of one KOS no longer keeps, after one fresh address and no more", async () => {
    const { container: c } = render(<TurnSteps items={[shot(1)]} place={`p${place++}`} />);
    const [frame] = frames(c) as [HTMLElement];
    come(frame);
    await waitFor(() => expect(src(frame)).toBe("/signed/1"));
    fireEvent.error(frame.querySelector("img")!);
    // Not a broken picture while the fresh address is on its way.
    expect(frame.querySelector("img")).toBeNull();
    await waitFor(() => expect(src(frame)).toBe("/signed/2"));
    fireEvent.error(frame.querySelector("img")!);
    const gone = frames(c)[0] as HTMLButtonElement;
    expect([gone.textContent, gone.disabled, gone.querySelector("img")]).toEqual(["Picture gone", true, null]);
    await new Promise((r) => setTimeout(r, 50));
    expect(signs).toHaveLength(2);
  });

  it.each([["held", true], ["not held", false]])("say so while KOS restarts, and come once it is back, with a token %s", async (_, token) => {
    if (!token) sessionStorage.clear();
    let said: (up: boolean) => void = () => undefined;
    const watching = vi.spyOn(socket, "onState").mockImplementation((listener) => {
      said = listener;
      listener(true);
      return () => undefined;
    });
    const working = fetch;
    try {
      const { container: c } = render(<TurnSteps items={[shot(1)]} place={`p${place++}`} />);
      come(frames(c)[0]!);
      await waitFor(() => expect(src(frames(c)[0]!)).toBeTruthy());
      // Gone from under it: the picture fails, and so does the fresh address asked for.
      vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
      fireEvent.error(c.querySelector(".step-picture img")!);
      await waitFor(() => expect(frames(c)[0]!.textContent).toBe("Picture gone"));
      act(() => said(false));
      expect(frames(c)[0]!.textContent).toBe("Picture gone");
      vi.stubGlobal("fetch", working);
      act(() => said(true));
      await waitFor(() => expect(src(frames(c)[0]!)).toBe(token ? "/signed/2" : "/api/frames/1"));
      expect(frames(c)[0]!.textContent).toBe("");
    } finally {
      watching.mockRestore();
    }
  });

  it("comes though KOS was back before its fresh address was known to have failed", async () => {
    let said: (up: boolean) => void = () => undefined;
    const watching = vi.spyOn(socket, "onState").mockImplementation((listener) => {
      said = listener;
      listener(true);
      return () => undefined;
    });
    const working = fetch;
    try {
      const { container: c } = render(<TurnSteps items={[shot(1)]} place={`p${place++}`} />);
      come(frames(c)[0]!);
      await waitFor(() => expect(src(frames(c)[0]!)).toBe("/signed/1"));
      let fail: (why: Error) => void = () => undefined;
      vi.stubGlobal("fetch", () => new Promise((_, no) => (fail = no)));
      fireEvent.error(c.querySelector(".step-picture img")!);
      act(() => said(false));
      vi.stubGlobal("fetch", working);
      act(() => said(true));
      await act(async () => fail(new TypeError("Failed to fetch")));
      // The address it has is tried again; refused, a fresh one is asked for.
      expect(src(frames(c)[0]!)).toBe("/signed/1");
      fireEvent.error(c.querySelector(".step-picture img")!);
      await waitFor(() => expect(src(frames(c)[0]!)).toBe("/signed/2"));
    } finally {
      watching.mockRestore();
    }
  });

  it("ask for no more addresses once gone", async () => {
    vi.useFakeTimers();
    try {
      const { container: c } = render(<TurnSteps items={[shot(1)]} place={`p${place++}`} />);
      come(frames(c)[0]!);
      for (const asked of [1, 2]) {
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(signs).toHaveLength(asked);
        fireEvent.error(c.querySelector(".step-picture img")!);
      }
      for (let i = 0; i < 4; i++) await act(() => vi.advanceTimersByTimeAsync(900_000));
      expect(signs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("all come for print", async () => {
    const { container: c } = render(<TurnSteps items={[shot(1), shot(2)]} place={`p${place++}`} />);
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    await waitFor(() => expect(frames(c).every((f) => src(f))).toBe(true));
  });

  it("open one after another in the viewer, those not yet asked for too", async () => {
    const { container: c } = render(<PictureGallery><TurnSteps items={[shot(1), shot(2)]} place={`p${place++}`} /></PictureGallery>);
    fireEvent.click(frames(c)[1]!);
    expect(document.querySelector(".lightbox-count")?.textContent).toBe("2 of 2");
    await waitFor(() => expect(document.querySelector(".lightbox-img")?.getAttribute("src")).toBe("/signed/1"));
  });
});

describe("a turn of many steps", () => {
  it("draws only the new one's row when one more comes", () => {
    let drawn = 0;
    // Counted as React draws it: words that say when they are.
    const Words = ({ i }: { i: number }) => (drawn++, <>Step {i}</>);
    const steps = Array.from({ length: 301 }, (_, i): StepsRow => ({ key: String(i), what: `Step ${i}`, words: <Words i={i} /> }));
    const { rerender } = render(<Steps rows={steps.slice(0, 300)} open onOpen={() => undefined} />);
    expect(drawn).toBeGreaterThanOrEqual(300);
    drawn = 0;
    // Told anew, as the side panel tells them: the same words in rows made again.
    rerender(<Steps rows={steps.map((s) => ({ ...s }))} open onOpen={() => undefined} />);
    expect(drawn).toBe(1);
  });

  it("makes no row again of a step that has no news", () => {
    const items = Array.from({ length: 50 }, (_, i): StepEvent => ({ kind: "tool", name: "files.read", summary: `Read ${i}.md`, args: {}, result: "ok" }));
    const at = `p${place++}`;
    const { container, rerender } = render(<TurnSteps items={items} place={at} runs />);
    fireEvent.click(container.querySelector(".steps-chip")!);
    let read = 0;
    for (const e of items) Object.defineProperty(e, "summary", { get: () => (read++, "Read it") });
    rerender(<TurnSteps items={[...items]} place={at} runs />);
    expect(read).toBe(0);
  });
});

describe("a step's row", () => {
  const event: StepEvent = { kind: "tool", name: "files.read", summary: "Read notes.md", args: { path: "notes.md" }, result: "ok" };

  it("opens the file a step names on its own click, without opening the row", () => {
    window.location.hash = "";
    const c = opened({ ...event, summary: "Read blobs/verity/blob.md." });
    fireEvent.click(screen.getByRole("link", { name: "blobs/verity/blob.md" }));
    expect(window.location.hash).toBe("#/files/blobs%2Fverity%2Fblob.md");
    expect(rowOf(c).getAttribute("aria-expanded")).toBe("false");
  });

  it("says what the step did, never the tool's name, which stays its tooltip and the first line under it", async () => {
    const c = opened(event);
    expect(rowOf(c).textContent).toBe("Read notes.md");
    expect(rowOf(c).title).toBe("files.read");
    fireEvent.click(rowOf(c));
    expect(rowOf(c).getAttribute("aria-expanded")).toBe("true");
    expect(c.querySelector(".step-detail")?.textContent).toContain("files.read");
    fireEvent.click(rowOf(c));
    await waitFor(() => expect(c.querySelector(".step-detail")).toBeNull());
  });

  it("puts the tool's words where the summary is only its name and arguments", () => {
    expect(headline({ name: "secrets.write", summary: "secrets.write: handle=visa-ending-4242-d6xh, kind=card", args: { handle: "visa-ending-4242-d6xh" } })).toBe("Save a secret");
    expect(headline({ name: "weird.thing", summary: "", args: { path: "a.txt" } })).toBe("Weird thing: a.txt");
  });

  it("says how long a timed call took, the wait on the owner under it, and nothing for one never timed", () => {
    const c = opened({ ...event, ms: 2_400, waitedMs: 125_000 });
    expect(c.querySelector(".steps-row-time")?.textContent).toBe("2.4s");
    fireEvent.click(rowOf(c));
    expect(c.querySelector(".step-waited")?.textContent).toBe("waited 2m for you");
    cleanup();
    expect(opened(event).querySelector(".steps-row-time")).toBeNull();
  });

  it("counts a running call each second", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      const c = opened({ kind: "tool", name: "shell.run", summary: "Run: make", args: {}, startedAt: 97_000 }, true);
      expect(c.querySelector(".steps-row-time")?.textContent).toBe("3s");
      act(() => void vi.advanceTimersByTime(61_000));
      expect(c.querySelector(".steps-row-time")?.textContent).toBe("1m 04s");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what a finished call says of itself", () => {
  const fetch = { kind: "tool" as const, name: "http.fetch", summary: "Fetch https://example.com", args: { url: "https://example.com" } };
  const saidOf = (event: StepEvent): (string | null | undefined)[] => {
    const c = opened(event);
    const says = [c.querySelector(".steps-chip")?.getAttribute("aria-label"), c.querySelector(".steps-row-end")?.textContent];
    cleanup();
    return says;
  };

  it("says a call that did not run did not, on the chip and its row, and nothing of one that ran", () => {
    expect(saidOf({ ...fetch, result: "x", outcome: "denied" })).toEqual(["1 step, Denied", "Denied"]);
    expect(saidOf({ ...fetch, result: "x", outcome: "lapsed" })).toEqual(["1 step, Lapsed", "Lapsed"]);
    expect(saidOf({ ...fetch, result: "boom", isError: true })).toEqual(["1 step, Failed", "Failed"]);
    // Its turn ended without an answer to it.
    expect(saidOf(fetch)).toEqual(["1 step, Failed", "Failed"]);
    expect(saidOf({ ...fetch, result: "200" })).toEqual(["1 step", undefined]);
    // A page may say anything.
    expect(saidOf({ ...fetch, result: "The owner denied this: x" })).toEqual(["1 step", undefined]);
  });

  it("reads a queued call by the decision on it, and is no chip while it is held or not known to have run", () => {
    const queued = { ...fetch, result: "queued for approval (pending #2); not executed.", pendingId: "2" };
    expect(saidOf({ ...queued, outcome: "denied" })).toEqual(["1 step, Denied", "Denied"]);
    expect(saidOf({ ...queued, outcome: "approved" })).toEqual(["1 step", undefined]);
    for (const [i, held] of [queued, { ...fetch, held: true }].entries()) {
      const { container } = render(<TurnSteps items={[held]} place={`held${i}`} />);
      expect(container.textContent).toBe("");
      cleanup();
    }
    // Its turn was over first, and what became of it is on its way: it neither failed nor ran.
    const cut = opened({ ...fetch, cut: true });
    expect([cut.querySelector(".steps-chip")?.getAttribute("aria-label"), cut.querySelector(".steps-row")?.hasAttribute("data-running"), cut.querySelector(".steps-row-end")]).toEqual(["1 step", true, null]);
  });
});

describe("a chat's stretches of steps", () => {
  const said = (role: "you" | "kos", text: string) => ({ kind: "message" as const, role, text });
  const step: StepEvent = { kind: "tool", name: "files.ls", summary: "List notes", args: {}, result: "ok" };
  const thought = { kind: "reasoning" as const, text: "Hm" };

  it("are one a turn, thoughts among them, each in the place its running turn drew it in", () => {
    const before = [said("you", "one"), thought, step, step, said("kos", "Done"), said("you", "two")];
    const { at, next } = stretchesOf(before, "c", 3);
    expect([...at].map(([i, s]) => [i, s.items.length, s.place])).toEqual([[1, 3, "c:4:0"]]);
    expect([next(0), next(1)]).toEqual(["c:5:0", "c:6:0"]);
    const after = stretchesOf([...before, step, said("you", "and this"), step, said("kos", "Done")], "c", 3);
    expect([...after.at.values()].map((s) => s.place)).toEqual(["c:4:0", "c:5:0", "c:6:0"]);
    // More work on the same words, a yes that ran later say, is another chip.
    expect(stretchesOf([said("you", "one"), step, said("kos", "Done")], "c", 0).next(0)).toBe("c:1:1");
  });
});
