// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLACEHOLDER_DELAY_MS, PLACEHOLDER_MIN_MS, showAt, SLOW_MS, TranscriptLoading, useHeld, Waiting } from "./wait.js";

describe("when what arrived takes its placeholder's place", () => {
  it("at once when it came before the placeholder showed", () => {
    expect(showAt(1000, 1000)).toBe(1000);
    expect(showAt(1000, 1000 + PLACEHOLDER_DELAY_MS)).toBe(1000 + PLACEHOLDER_DELAY_MS);
  });

  it("no sooner than the placeholder has been up its minimum, once it showed", () => {
    const shown = 1000 + PLACEHOLDER_DELAY_MS;
    expect(showAt(1000, shown + 1)).toBe(shown + PLACEHOLDER_MIN_MS);
    expect(showAt(1000, shown + PLACEHOLDER_MIN_MS - 1)).toBe(shown + PLACEHOLDER_MIN_MS);
  });

  it("as it comes after that", () => {
    expect(showAt(1000, 5000)).toBe(5000);
  });
});

function Pane({ value }: { value: string | undefined }): React.ReactElement {
  const shown = useHeld(value);
  return <p>{shown ?? "placeholder"}</p>;
}

describe("useHeld", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("never holds what was there from the first render", () => {
    render(<Pane value="kept" />);
    expect(screen.getByText("kept")).toBeTruthy();
  });

  it("shows a quick answer at once, with no placeholder between", () => {
    const { rerender } = render(<Pane value={undefined} />);
    act(() => void vi.advanceTimersByTime(PLACEHOLDER_DELAY_MS - 50));
    rerender(<Pane value="quick" />);
    expect(screen.getByText("quick")).toBeTruthy();
  });

  it("keeps a placeholder that showed up for its minimum, then shows the answer", () => {
    const { rerender } = render(<Pane value={undefined} />);
    act(() => void vi.advanceTimersByTime(PLACEHOLDER_DELAY_MS + 50));
    rerender(<Pane value="late" />);
    expect(screen.getByText("placeholder")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(PLACEHOLDER_MIN_MS - 60));
    expect(screen.getByText("placeholder")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(20));
    expect(screen.getByText("late")).toBeTruthy();
  });

  it("starts the wait again when the value goes", () => {
    const { rerender } = render(<Pane value="first" />);
    rerender(<Pane value={undefined} />);
    act(() => void vi.advanceTimersByTime(PLACEHOLDER_DELAY_MS + 10));
    rerender(<Pane value="second" />);
    expect(screen.getByText("placeholder")).toBeTruthy();
    act(() => void vi.advanceTimersByTime(PLACEHOLDER_MIN_MS));
    expect(screen.getByText("second")).toBeTruthy();
  });
});

describe("Waiting", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("is busy at once, and says it is slow, with Retry, only after a few seconds", () => {
    const retry = vi.fn();
    const { container } = render(
      <Waiting onRetry={retry}>
        <TranscriptLoading />
      </Waiting>,
    );
    expect(container.querySelector("[aria-busy='true']")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Loading messages" })).toBeTruthy();
    expect(screen.queryByText("Still loading")).toBeNull();
    act(() => void vi.advanceTimersByTime(SLOW_MS + 10));
    expect(screen.getByText("Still loading")).toBeTruthy();
    screen.getByRole("button", { name: "Retry" }).click();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("says a read failed, with Retry, at once", () => {
    render(
      <Waiting failed onRetry={() => undefined}>
        <TranscriptLoading />
      </Waiting>,
    );
    expect(screen.getByText("Couldn't load")).toBeTruthy();
  });
});
