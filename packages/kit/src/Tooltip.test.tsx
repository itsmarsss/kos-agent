// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { timeCard } from "@kos/shared";

import { Markdown } from "./Markdown.js";
import { Tooltip } from "./Tooltip.js";

/** 2026-11-21 04:59 UTC: late on Friday the 20th in Toronto. */
const SECONDS = Date.UTC(2026, 10, 21, 4, 59) / 1000;

function chip(): HTMLElement {
  render(<Markdown text={`Due <t:${SECONDS}:R>.`} />);
  return document.querySelector<HTMLElement>(".md-time")!;
}

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const card = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="tooltip"]');
const spaced = (s: string | null | undefined): string => (s ?? "").replace(/\s/g, " ");

describe("the time's hover card", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens at once on hover, with the date over the time, and wires itself to the chip", () => {
    const time = chip();
    expect(time.hasAttribute("title")).toBe(false);
    // No tab stop per time in a long chat.
    expect(time.tabIndex).toBe(-1);
    expect(card()).toBeNull();
    expect(time.hasAttribute("aria-describedby")).toBe(false);

    fireEvent.pointerEnter(time, { pointerType: "mouse" });
    const tip = card();
    expect(tip).not.toBeNull();
    expect(time.getAttribute("aria-describedby")).toBe(tip?.id);
    const lines = [...(tip?.querySelectorAll(".md-time-card > span") ?? [])].map((l) => spaced(l.textContent));
    expect(lines).toEqual(timeCard(SECONDS).map(spaced));

    fireEvent.pointerLeave(time, { pointerType: "mouse" });
    expect(card()).toBeNull();
  });

  it("inside a link, leaves the link the one focusable element and opens on its focus", () => {
    render(
      <a href="https://example.com">
        see{" "}
        <Tooltip tip="the card">
          <span className="inner">soon</span>
        </Tooltip>
      </a>,
    );
    const link = document.querySelector<HTMLElement>("a")!;
    expect(document.querySelector(".inner")?.hasAttribute("tabindex")).toBe(false);
    act(() => link.focus());
    expect(card()?.textContent).toBe("the card");
    act(() => link.blur());
    expect(card()).toBeNull();
  });

  it("opens on a row's keyboard focus, not on the focus a press gives it", () => {
    render(
      <button type="button">
        Open <Tooltip tip="the card"><span className="inner">soon</span></Tooltip>
      </button>,
    );
    const row = document.querySelector<HTMLElement>("button")!;
    const pressed = vi.spyOn(row, "matches").mockImplementation((selector: string) => selector !== ":focus-visible");
    act(() => row.focus());
    expect(card()).toBeNull();
    act(() => row.blur());
    pressed.mockRestore();
    act(() => row.focus());
    expect(card()?.textContent).toBe("the card");
    // The row is what a screen reader is on: the open card describes it, not the words inside it.
    expect(row.getAttribute("aria-describedby")).toBe(card()?.id);
    expect(document.querySelector(".inner")?.hasAttribute("aria-describedby")).toBe(false);
    act(() => row.blur());
    expect(row.hasAttribute("aria-describedby")).toBe(false);
  });

  it("does not open over an element hidden in its place", () => {
    render(
      <Tooltip tip="the card">
        <span style={{ visibility: "hidden" }}>soon</span>
      </Tooltip>,
    );
    fireEvent.pointerEnter(document.querySelector("span")!, { pointerType: "mouse" });
    expect(card()).toBeNull();
  });

  it("leaves a tap inside a row to the row", () => {
    render(
      <a href="https://example.com">
        <Tooltip tip="the card"><span className="inner">soon</span></Tooltip>
      </a>,
    );
    const inner = document.querySelector<HTMLElement>(".inner")!;
    fireEvent.pointerDown(inner, { pointerType: "touch" });
    fireEvent.click(inner);
    expect(card()).toBeNull();
  });

  it("describes its element, or the row it sits in, in words while shut", () => {
    render(<Tooltip tip="the card" describe="Friday at noon"><span className="alone">soon</span></Tooltip>);
    const alone = document.querySelector<HTMLElement>(".alone")!;
    expect(document.getElementById(alone.getAttribute("aria-describedby")!)?.textContent).toBe("Friday at noon");
    render(
      <button type="button" aria-describedby="other">
        Open <Tooltip tip="the card" describe="Monday at nine"><span className="inner">soon</span></Tooltip>
      </button>,
    );
    const ids = document.querySelector("button")!.getAttribute("aria-describedby")!.split(" ");
    expect(ids[0]).toBe("other");
    expect(document.getElementById(ids[1]!)?.textContent).toBe("Monday at nine");
    expect(card()).toBeNull();
  });

  it("keeps a described row's one description while its card is open, so the words are not read twice", () => {
    render(
      <button type="button">
        Open <Tooltip tip="the card" describe="Monday at nine"><span className="inner">soon</span></Tooltip>
      </button>,
    );
    const row = document.querySelector<HTMLElement>("button")!;
    const shut = row.getAttribute("aria-describedby");
    // Keyboard focus, as the browser would match it.
    vi.spyOn(row, "matches").mockImplementation((selector: string) => selector === ":focus-visible");
    act(() => row.focus());
    expect(card()).not.toBeNull();
    expect(row.getAttribute("aria-describedby")).toBe(shut);
  });

  it("opens on focus that lands on it and closes on blur or Escape", () => {
    const time = chip();
    act(() => time.focus());
    expect(card()).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(card()).toBeNull();
    act(() => time.blur());
    act(() => time.focus());
    expect(screen.getByRole("tooltip")).toBeTruthy();
    act(() => time.blur());
    expect(card()).toBeNull();
  });

  it("closes on Escape without keeping it from what the chip sits in", () => {
    const time = chip();
    const parent = vi.fn();
    window.addEventListener("keydown", parent);
    try {
      fireEvent.pointerEnter(time, { pointerType: "mouse" });
      expect(card()).not.toBeNull();
      fireEvent.keyDown(time, { key: "Escape" });
      expect(card()).toBeNull();
      expect(parent).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", parent);
    }
  });

  it("toggles on a tap and closes on a tap away", () => {
    const time = chip();
    const tap = (): void => {
      fireEvent.pointerDown(time, { pointerType: "touch" });
      act(() => time.focus());
      fireEvent.click(time);
    };
    tap();
    expect(card()).not.toBeNull();
    tap();
    expect(card()).toBeNull();
    tap();
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(card()).toBeNull();
  });

  it("sits above the chip, below it near the top, and inside the window side to side", () => {
    let chipAt = rect(500, 300, 60, 20);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("kos-tip") ? rect(0, 0, 200, 50) : chipAt;
    });
    const open = (): HTMLElement => {
      const time = document.querySelector<HTMLElement>(".md-time")!;
      fireEvent.pointerEnter(time, { pointerType: "mouse" });
      return card()!;
    };
    const close = (): void => {
      fireEvent.pointerLeave(document.querySelector<HTMLElement>(".md-time")!, { pointerType: "mouse" });
    };
    chip();
    let tip = open();
    // Centred over the chip, 8px above it, its arrow on the chip's middle.
    expect([tip.style.left, tip.style.top, tip.style.getPropertyValue("--tip-arrow")]).toEqual(["430px", "242px", "100px"]);
    expect(tip.classList.contains("kos-tip--below")).toBe(false);
    close();

    chipAt = rect(4, 10, 60, 20);
    tip = open();
    // At the top left: under the chip, held 8px in, the arrow still on the chip.
    expect([tip.style.left, tip.style.top, tip.style.getPropertyValue("--tip-arrow")]).toEqual(["8px", "38px", "26px"]);
    expect(tip.classList.contains("kos-tip--below")).toBe(true);
  });

  it("follows its chip on a scroll, and closes only when the chip leaves the window", () => {
    let chipAt = rect(500, 300, 60, 20);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("kos-tip") ? rect(0, 0, 200, 50) : chipAt;
    });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
    const flush = (): void => act(() => frames.splice(0).forEach((run) => run(0)));
    const time = chip();
    fireEvent.pointerEnter(time, { pointerType: "mouse" });

    // A streaming chat scrolls itself under the pointer: the card moves with the chip, once a frame.
    chipAt = rect(500, 200, 60, 20);
    fireEvent.scroll(window);
    fireEvent.scroll(window);
    expect(frames).toHaveLength(1);
    flush();
    expect(card()?.style.top).toBe("142px");
    window.dispatchEvent(new Event("resize"));
    flush();
    expect(card()).not.toBeNull();

    chipAt = rect(500, -40, 60, 20);
    fireEvent.scroll(window);
    flush();
    expect(card()).toBeNull();
  });

  it("is the one card open at a time", () => {
    render(<Markdown text={`From <t:${SECONDS}:t> to <t:${SECONDS + 3600}:t>.`} />);
    const [first, second] = [...document.querySelectorAll<HTMLElement>(".md-time")];
    fireEvent.pointerEnter(first!, { pointerType: "mouse" });
    act(() => second!.focus());
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
    expect(second!.getAttribute("aria-describedby")).toBe(card()?.id);
    expect(first!.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("a control's hover card", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens after the pointer rests, keeps the control's tab stop and press, and never opens on a touch", () => {
    vi.useFakeTimers();
    const pressed = vi.fn();
    render(
      <Tooltip card control delay={400} tip={<span>Facts</span>}>
        <button type="button" onClick={pressed} onPointerDown={() => undefined}>
          Standup
        </button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "Standup" });
    expect(button.tabIndex).toBe(0);
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    expect(card()).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(card()?.className).toContain("kos-tip--card");
    // A press is the control's: the card goes, the press still lands.
    fireEvent.pointerDown(button, { pointerType: "mouse" });
    fireEvent.click(button);
    expect(card()).toBeNull();
    expect(pressed).toHaveBeenCalledTimes(1);
    // Leaving before the delay opens nothing.
    fireEvent.pointerEnter(button, { pointerType: "mouse" });
    fireEvent.pointerLeave(button, { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(800));
    expect(card()).toBeNull();
    fireEvent.pointerEnter(button, { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(800));
    expect(card()).toBeNull();
    fireEvent.pointerDown(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(card()).toBeNull();
  });
});
