// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useInstantSetting } from "./instant.js";
import { clearToasts, ToastHost } from "./Toast.js";

afterEach(() => {
  act(() => clearToasts());
  cleanup();
});

/** A number setting kept somewhere that clamps it to 100, as the host does. */
function Steps({ save, value = 10 }: { save: (n: number) => Promise<number | void>; value?: number }): ReactElement {
  const steps = useInstantSetting({ value, save, words: (kept, asked) => (kept === asked ? `Steps set to ${kept}` : `Steps set to ${kept}, the most allowed`) });
  return (
    <>
      <output aria-label="Steps">{steps.value}</output>
      <button type="button" onClick={() => steps.set(20)}>Twenty</button>
      <button type="button" onClick={() => steps.set(500)}>Five hundred</button>
      <button type="button" onClick={() => steps.set(10)}>Ten</button>
      <button type="button" onClick={() => steps.set(30)}>Thirty</button>
      <ToastHost />
    </>
  );
}

const shown = (): string => screen.getByLabelText("Steps").textContent ?? "";
const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
};

describe("an instant setting", () => {
  it("shows the change at once, writes it, and says so with Undo", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    expect(shown()).toBe("20");
    await settle();
    expect(save).toHaveBeenCalledWith(20);
    expect(screen.getByText("Steps set to 20")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("puts the value before back on Undo, by writing it", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await settle();
    expect(save).toHaveBeenLastCalledWith(10);
    expect(shown()).toBe("10");
    expect(screen.getByText("Put back: Steps set to 10")).toBeTruthy();
    // The undo's own toast offers no second undo, and the first toast is gone.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("goes back to what is kept when the write fails, and says why", async () => {
    const save = vi.fn(() => Promise.reject(new Error("the settings file is read-only")));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    expect(shown()).toBe("20");
    await settle();
    expect(shown()).toBe("10");
    expect(document.querySelector(".kos-toast--error")?.textContent).toContain("read-only");
  });

  it("shows what was kept when the host clamps it", async () => {
    render(<Steps save={(n) => Promise.resolve(Math.min(n, 100))} />);
    fireEvent.click(screen.getByText("Five hundred"));
    await settle();
    expect(shown()).toBe("100");
    expect(screen.getByText("Steps set to 100, the most allowed")).toBeTruthy();
  });

  it("writes nothing when the value is what is kept", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Ten"));
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps one Undo live: a later change puts the earlier toast away, and Undo goes back one step", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    await settle();
    fireEvent.click(screen.getByText("Thirty"));
    await settle();
    expect(shown()).toBe("30");
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await settle();
    expect(save).toHaveBeenLastCalledWith(20);
    expect(shown()).toBe("20");
  });

  it("settles on the last of two changes in flight, whichever answers first", async () => {
    const answers: ((n: number) => void)[] = [];
    const save = vi.fn((_n: number) => new Promise<number>((r) => answers.push(r)));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    fireEvent.click(screen.getByText("Thirty"));
    expect(shown()).toBe("30");
    await act(async () => answers[1]!(30));
    await act(async () => answers[0]!(20));
    await settle();
    // The earlier answer arriving late is still put away: one Undo, for the change made last.
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("follows a new value read from where it is kept", () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    const { rerender } = render(<Steps save={save} value={10} />);
    rerender(<Steps save={save} value={42} />);
    expect(shown()).toBe("42");
  });

  it("falls back to what the host kept when the newest write fails after an older one landed", async () => {
    let first: (n: number) => void = () => undefined;
    let fail: (e: Error) => void = () => undefined;
    const save = vi
      .fn<(n: number) => Promise<number>>()
      .mockImplementationOnce(() => new Promise<number>((resolve) => (first = resolve)))
      .mockImplementationOnce(() => new Promise<number>((_, reject) => (fail = reject)));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    fireEvent.click(screen.getByText("Thirty"));
    await act(async () => first(20));
    await act(async () => fail(new Error("refused")));
    await settle();
    // The host keeps 20, from the first write: never the 10 from before both.
    expect(shown()).toBe("20");
  });

  it("shows an older write's answer that lands after the newest failed", async () => {
    let first: (n: number) => void = () => undefined;
    let fail: (e: Error) => void = () => undefined;
    const save = vi
      .fn<(n: number) => Promise<number>>()
      .mockImplementationOnce(() => new Promise<number>((resolve) => (first = resolve)))
      .mockImplementationOnce(() => new Promise<number>((_, reject) => (fail = reject)));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    fireEvent.click(screen.getByText("Thirty"));
    await act(async () => fail(new Error("refused")));
    await settle();
    expect(shown()).toBe("10");
    await act(async () => first(20));
    await settle();
    // The host now keeps 20: shown, though the write that set it was not the newest.
    expect(shown()).toBe("20");
  });

  it("keeps the newest answer when an older one lands after it", async () => {
    const answers: ((n: number) => void)[] = [];
    const save = vi.fn((_n: number) => new Promise<number>((r) => answers.push(r)));
    render(<Steps save={save} />);
    fireEvent.click(screen.getByText("Twenty"));
    fireEvent.click(screen.getByText("Thirty"));
    await act(async () => answers[1]!(30));
    await act(async () => answers[0]!(20));
    await settle();
    expect(shown()).toBe("30");
  });
});

/** A limit where raising it widens what may happen: a raise waits for Allow, a cut is written at once. */
function Limit({ save, value = 10, show = true }: { save: (n: number) => Promise<number | void>; value?: number; show?: boolean }): ReactElement {
  return (
    <>
      {show && <LimitControl save={save} value={value} />}
      <ToastHost />
    </>
  );
}

function LimitControl({ save, value }: { save: (n: number) => Promise<number | void>; value: number }): ReactElement {
  const limit = useInstantSetting({
    value,
    save,
    words: (kept, _asked, before) => `Limit ${kept > before ? "raised" : "cut"} to ${kept}`,
    widens: (next, before) => next > before,
    gone: "Open the limit to allow it again",
  });
  return (
    <>
      <output aria-label="Limit">{limit.value}</output>
      <button type="button" onClick={() => limit.set(20)}>Raise</button>
      <button type="button" onClick={() => limit.set(5)}>Cut</button>
      {limit.asking && (
        <>
          <span>Allow {limit.asking.next}?</span>
          <button type="button" onClick={limit.asking.allow}>Allow</button>
          <button type="button" onClick={limit.asking.cancel}>Cancel</button>
        </>
      )}
    </>
  );
}

describe("an instant setting that widens", () => {
  it("writes a widening only once it is allowed, and names the change", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Raise"));
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Limit").textContent).toBe("10");
    fireEvent.click(screen.getByText("Allow"));
    await settle();
    expect(save).toHaveBeenCalledWith(20);
    expect(screen.getByText("Limit raised to 20")).toBeTruthy();
  });

  it("writes a narrowing at once, and asks before an Undo that widens again", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Cut"));
    await settle();
    expect(save).toHaveBeenCalledWith(5);
    expect(screen.getByText("Limit cut to 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Allow"));
    await settle();
    expect(save).toHaveBeenLastCalledWith(10);
    expect(screen.getByText("Put back: Limit raised to 10")).toBeTruthy();
  });

  it("drops a question once a later change is made, so its Allow writes nothing stale", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Raise"));
    fireEvent.click(screen.getByText("Cut"));
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenLastCalledWith(5);
    expect(screen.queryByText("Allow")).toBeNull();
  });

  it("drops a question when a new value comes from where it is kept", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    const { rerender } = render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Raise"));
    expect(screen.getByText("Allow 20?")).toBeTruthy();
    rerender(<Limit save={save} value={12} />);
    expect(screen.queryByText("Allow")).toBeNull();
    expect(screen.getByLabelText("Limit").textContent).toBe("12");
    expect(save).not.toHaveBeenCalled();
  });

  it("puts back a narrowing Undo after the control is gone, and says where to allow a widening one", async () => {
    const save = vi.fn((n: number) => Promise.resolve(n));
    const { rerender } = render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Raise"));
    fireEvent.click(screen.getByText("Allow"));
    await settle();
    rerender(<Limit save={save} show={false} />);
    // Undoing the raise narrows: it is written though the control is gone.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await settle();
    expect(save).toHaveBeenLastCalledWith(10);
    cleanup();
    act(() => clearToasts());
    save.mockClear();
    const again = render(<Limit save={save} />);
    fireEvent.click(screen.getByText("Cut"));
    await settle();
    again.rerender(<Limit save={save} show={false} />);
    // Undoing the cut widens, and there is nowhere to ask: nothing is written, and it says where to go.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Open the limit to allow it again")).toBeTruthy();
  });
});
