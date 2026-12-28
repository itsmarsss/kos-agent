// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MenuMore, rowFade } from "./MenuMore.js";

const ROW = 30;
const BOX = 200;

/** A menu of rows of 30 in a box of 200, laid out by hand: jsdom lays out nothing. */
function List({ count }: { count: number }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-testid="box" data-count={count}>
      <MenuMore way="up" box={box} />
      {Array.from({ length: count }, (_, i) => (
        <button key={i} type="button" role="menuitem" data-row={i}>
          {i}
        </button>
      ))}
      <MenuMore way="down" box={box} />
    </div>
  );
}

const rect = (top: number, height: number): DOMRect => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => "" });
const boxOf = (): HTMLElement => document.querySelector<HTMLElement>("[data-testid=box]")!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(BOX);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return Number(this.dataset["count"] ?? 0) * ROW;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.dataset["row"] ? rect(Number(this.dataset["row"]) * ROW - boxOf().scrollTop, ROW) : rect(0, BOX);
  });
  HTMLElement.prototype.scrollBy = function (this: HTMLElement, by: ScrollToOptions) {
    this.scrollTop = Math.min(this.scrollHeight - BOX, Math.max(0, this.scrollTop + (by.top ?? 0)));
    this.dispatchEvent(new Event("scroll"));
  } as typeof HTMLElement.prototype.scrollBy;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const signs = (): string[] => [...document.querySelectorAll<HTMLElement>(".menu-more")].filter((s) => !s.hidden).map((s) => s.dataset["way"]!);
const sign = (way: string): HTMLElement => document.querySelector<HTMLElement>(`[data-way=${way}]`)!;
const scrollTo = (top: number): void => {
  boxOf().scrollTop = top;
  fireEvent.scroll(boxOf());
};

describe("a menu with more than its room", () => {
  it("has a chevron at each edge only while there is more that way", () => {
    render(<List count={6} />);
    expect(signs()).toEqual([]);
    cleanup();
    render(<List count={20} />);
    expect(signs()).toEqual(["down"]);
    scrollTo(150);
    expect(signs()).toEqual(["up", "down"]);
    scrollTo(400);
    expect(signs()).toEqual(["up"]);
  });

  it("fades the row past the edge from where it begins, and no whole row", () => {
    render(<List count={20} />);
    // 200 down, less the 16 kept clear: the row from 180 to 210 is 4 in.
    expect(sign("down").style.getPropertyValue("--inner")).toBe("20px");
    expect(sign("down").style.getPropertyValue("--outer")).toBe("-10px");
    scrollTo(41);
    // The row from 30 to 60 stands from 11 over the top to 19 under it, 3 of it past the clear strip.
    expect(sign("up").style.getPropertyValue("--inner")).toBe("19px");
    expect(sign("up").style.getPropertyValue("--reach")).toBe("19px");
    // Its clear strip ends where the row from 210 begins, which takes every press of its own.
    scrollTo(26);
    expect(sign("down").style.getPropertyValue("--reach")).toBe("16px");
    expect(rowFade(1, ROW)).toEqual({ inner: 46, outer: 16, near: 1, far: 1 });
    expect(rowFade(0.1, ROW)).toMatchObject({ near: 0, far: 0 });
  });

  it("goes on by what shows when pressed, and a row at a time under a resting pointer", () => {
    render(<List count={20} />);
    const button = sign("down").querySelector("button")!;
    fireEvent.click(button);
    expect(boxOf().scrollTop).toBe(4 * ROW);
    const to = (clientY: number, pointerType = "mouse"): boolean => fireEvent.pointerMove(button, { pointerType, clientX: 50, clientY });
    to(190, "touch");
    to(191, "touch");
    act(() => void vi.advanceTimersByTime(1_000));
    expect(boxOf().scrollTop).toBe(4 * ROW);
    // It came under a still pointer, which the browser tells of all the same.
    to(191);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(boxOf().scrollTop).toBe(4 * ROW);
    to(192);
    act(() => void vi.advanceTimersByTime(250 + 90));
    expect(boxOf().scrollTop).toBe(6 * ROW);
    fireEvent.pointerLeave(button);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(boxOf().scrollTop).toBe(6 * ROW);
  });

  it("is not for the keyboard or a screen reader, which have every row", () => {
    render(<List count={20} />);
    expect(sign("down").getAttribute("aria-hidden")).toBe("true");
    expect(sign("down").querySelector("button")!.tabIndex).toBe(-1);
  });
});
