// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LIFT_MS, useUnderFinger } from "./underfinger.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function List({ rows, of = "all", holds = false }: { rows: string; of?: string; holds?: boolean }): ReactElement {
  const { shown, touch } = useUnderFinger(rows, of, holds);
  return (
    <ul aria-label="chats" {...touch}>
      {shown}
    </ul>
  );
}
const said = (): string | null => screen.getByRole("list").textContent;
const lift = (touches: object[] = []): void => void fireEvent.touchEnd(screen.getByRole("list"), { touches });

it("stays as it was under a finger, and is as it has become once the finger's press is told", () => {
  const { rerender } = render(<List rows="ab" />);
  rerender(<List rows="ba" />);
  expect(said()).toBe("ba");
  fireEvent.touchStart(screen.getByRole("list"));
  rerender(<List rows="cba" />);
  expect(said()).toBe("ba");
  // One of two fingers lifted is a finger still on it.
  lift([{}]);
  act(() => vi.advanceTimersByTime(LIFT_MS * 2));
  expect(said()).toBe("ba");
  lift();
  expect(said()).toBe("ba");
  act(() => vi.advanceTimersByTime(LIFT_MS));
  expect(said()).toBe("cba");
});

it("stays through a finger back on it before that, and while a row's menu is open", () => {
  const { rerender } = render(<List rows="ab" />);
  fireEvent.touchStart(screen.getByRole("list"));
  lift();
  act(() => vi.advanceTimersByTime(LIFT_MS - 1));
  fireEvent.touchStart(screen.getByRole("list"));
  rerender(<List rows="ba" holds />);
  act(() => vi.advanceTimersByTime(LIFT_MS));
  expect(said()).toBe("ab");
  lift();
  act(() => vi.advanceTimersByTime(LIFT_MS));
  expect(said()).toBe("ab");
  rerender(<List rows="ba" />);
  expect(said()).toBe("ba");
});

it("is another list at once where another is asked for", () => {
  const { rerender } = render(<List rows="ab" />);
  fireEvent.touchStart(screen.getByRole("list"));
  rerender(<List rows="c" of="schedules" />);
  expect(said()).toBe("c");
  rerender(<List rows="cd" of="schedules" />);
  expect(said()).toBe("c");
});

it("hears the last of two fingers lift off elsewhere", () => {
  const { rerender } = render(<List rows="ab" />);
  fireEvent.touchStart(screen.getByRole("list"));
  rerender(<List rows="ba" />);
  lift([{}]);
  fireEvent.touchEnd(document.body, { touches: [] });
  act(() => vi.advanceTimersByTime(LIFT_MS));
  expect(said()).toBe("ba");
});
