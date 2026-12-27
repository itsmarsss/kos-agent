// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { VOICE_BARS } from "@kos/shared";

import { ListeningBars } from "./kit.js";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Each bar's height, the newest first; none where it is the stylesheet's, flat. */
const heights = (): string[] => [...document.querySelectorAll<HTMLElement>(".listening-bars i")].map((bar) => bar.style.height);
const pass = (steps: number): void => act(() => void vi.advanceTimersByTime(steps * VOICE_BARS.stepMs));

it("draws the microphone's own level, and is flat in silence", () => {
  let level = 0;
  render(<ListeningBars on level={() => level} />);
  pass(3);
  expect(new Set(heights())).toEqual(new Set([`${VOICE_BARS.flat}px`]));
  level = 0.2;
  pass(4);
  const [newest, ...older] = heights().map(parseFloat);
  expect(newest).toBeGreaterThan(19);
  expect(older.at(-1)).toBe(VOICE_BARS.flat);
  level = 0;
  pass(40);
  expect(Math.max(...heights().map(parseFloat))).toBeLessThan(VOICE_BARS.flat + 0.1);
});

it("knows the room again at the next listening", () => {
  const fan = 0.03;
  const { unmount } = render(<ListeningBars on level={() => fan} />);
  pass(5);
  expect(parseFloat(heights()[0]!)).toBeGreaterThan(8);
  pass(600);
  unmount();
  render(<ListeningBars on level={() => fan} />);
  pass(5);
  expect(Math.max(...heights().map(parseFloat))).toBeLessThan(VOICE_BARS.flat + 0.5);
});

it("takes no level yet for nothing known, not for silence: the room it learned is kept", () => {
  const fan = 0.03;
  let level: number | undefined = fan;
  render(<ListeningBars on level={() => level} />);
  pass(600);
  level = undefined;
  pass(10);
  expect(Math.max(...heights().map(parseFloat))).toBe(VOICE_BARS.flat);
  level = fan;
  pass(5);
  expect(Math.max(...heights().map(parseFloat))).toBeLessThan(VOICE_BARS.flat + 0.5);
  // Nor is what came after it drawn where it was.
  level = undefined;
  pass(10);
  level = 0.5;
  pass(1);
  expect(heights().slice(1).map(parseFloat)).toEqual(Array(VOICE_BARS.count - 1).fill(VOICE_BARS.flat));
});

it("is flat and still while not on, where no level is known, and under reduced motion", () => {
  const loud = (): number => 0.5;
  const { rerender } = render(<ListeningBars on={false} level={loud} />);
  const flat = Array<string>(VOICE_BARS.count).fill("");
  pass(5);
  expect(heights()).toEqual(flat);
  rerender(<ListeningBars on />);
  pass(5);
  expect(heights()).toEqual(flat);
  rerender(<ListeningBars on level={loud} />);
  pass(5);
  expect(heights()).not.toEqual(flat);
  rerender(<ListeningBars on={false} level={loud} />);
  expect(heights()).toEqual(flat);
  cleanup();
  render(
    <MotionConfig reducedMotion="always">
      <ListeningBars on level={loud} />
    </MotionConfig>,
  );
  pass(5);
  expect(heights()).toEqual(flat);
});
