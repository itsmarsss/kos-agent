// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
