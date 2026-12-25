// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STOP_LATE_MS, stoppingWords, useStopping } from "./stopping.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A chat's Stop as a surface draws it: the button, and what the foot says. */
function Chat({ running, chat = "a", told }: { running: boolean; chat?: string; told: () => void }): ReactElement {
  const stop = useStopping(running, chat);
  return (
    <>
      <button type="button" disabled={stop.stopping === "pressed"} onClick={() => stop.press() && told()}>
        Stop
      </button>
      <output aria-label="Foot">{stop.stopping ? stoppingWords(stop.stopping) : running ? "Working" : ""}</output>
    </>
  );
}

const foot = (): string => screen.getByLabelText("Foot").textContent ?? "";

describe("Stop, said where it was pressed", () => {
  it("is said in the render after the press, with nothing heard back, and is told once while down", () => {
    const told = vi.fn();
    render(<Chat running told={told} />);
    fireEvent.click(screen.getByText("Stop"));
    expect(foot()).toBe("Stopping");
    expect(screen.getByText<HTMLButtonElement>("Stop").disabled).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("is over when what was running ends, and when the chat is left", () => {
    const told = vi.fn();
    const { rerender } = render(<Chat running told={told} />);
    fireEvent.click(screen.getByText("Stop"));
    rerender(<Chat running={false} told={told} />);
    expect(foot()).toBe("");
    // The next turn starts with no press left over.
    rerender(<Chat running told={told} />);
    expect(foot()).toBe("Working");
    fireEvent.click(screen.getByText("Stop"));
    rerender(<Chat running chat="b" told={told} />);
    expect(foot()).toBe("Working");
  });

  it("is not carried into the turn that begins as the stopped one ends, with no render between them idle", () => {
    const told = vi.fn();
    const { rerender } = render(<Chat running chat="a:turn-1" told={told} />);
    fireEvent.click(screen.getByText("Stop"));
    expect(foot()).toBe("Stopping");
    rerender(<Chat running chat="a:turn-2" told={told} />);
    expect(foot()).toBe("Working");
    expect(screen.getByText<HTMLButtonElement>("Stop").disabled).toBe(false);
  });

  it("says so when nothing has ended in two seconds, and can be pressed again", () => {
    vi.useFakeTimers();
    const told = vi.fn();
    render(<Chat running told={told} />);
    fireEvent.click(screen.getByText("Stop"));
    act(() => void vi.advanceTimersByTime(STOP_LATE_MS - 1));
    expect(foot()).toBe("Stopping");
    act(() => void vi.advanceTimersByTime(1));
    expect(foot()).toBe("Stopping, no answer from KOS yet");
    expect(screen.getByText<HTMLButtonElement>("Stop").disabled).toBe(false);
    fireEvent.click(screen.getByText("Stop"));
    expect(told).toHaveBeenCalledTimes(2);
    expect(foot()).toBe("Stopping");
  });
});
