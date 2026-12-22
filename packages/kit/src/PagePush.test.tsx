// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DetailPane, ListLayout } from "./DetailPane.js";
import { openLayer } from "./layers.js";
import { springCurve } from "./springCurve.js";

/** Motion wanted or not; jsdom has no Element.animate, so a move ends as it starts and the stages are what is tested. */
function motion(reduced: boolean): void {
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") ? reduced : false, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
}

function Page({ onClosed = () => undefined }: { onClosed?: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
    onClosed();
  };
  return (
    <ListLayout mode="page" bar={<header className="the-bar">Runs</header>} pane={open && <DetailPane title="Recap" mark={<i />} backLabel="Runs" onClose={close} />}>
      <button type="button" className="the-row" onClick={() => setOpen(true)}>
        Recap
      </button>
    </ListLayout>
  );
}

/** A touch at `x` at `at` ms: jsdom has no Touch, so the event carries a plain one. */
function touch(el: Element, type: string, x: number, at = 0, y = 300): void {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  const point = { clientX: x, clientY: y };
  Object.defineProperty(ev, "timeStamp", { value: at });
  Object.defineProperty(ev, "touches", { value: type === "touchend" ? [] : [point] });
  Object.defineProperty(ev, "changedTouches", { value: [point] });
  el.dispatchEvent(ev);
}

let scrolled: number[] = [];
beforeEach(() => {
  scrolled = [];
  window.scrollTo = ((_: number, y: number) => {
    scrolled.push(y);
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  }) as typeof window.scrollTo;
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
});
afterEach(cleanup);

describe("a row's page on a phone", () => {
  it("is pushed over the list it came from and taken off it, the list where it was left", () => {
    motion(false);
    const { container } = render(<Page />);
    Object.defineProperty(window, "scrollY", { value: 640, configurable: true });
    fireEvent.click(container.querySelector(".the-row")!);
    // Settled at once here: the page alone, as the window's, from its top.
    expect(container.querySelector(".list-under")).toBeNull();
    expect(container.querySelector(".list-over.is-floating")).toBeNull();
    expect(container.querySelector(".list-layout")?.classList.contains("has-pane")).toBe(true);
    expect(scrolled.at(-1)).toBe(0);
    fireEvent.click(container.querySelector("button[aria-label='Back to Runs']")!);
    expect(container.querySelector(".list-pane")).toBeNull();
    expect(container.querySelector(".the-bar")).not.toBeNull();
    expect(scrolled.at(-1)).toBe(640);
  });

  it("is a cut with reduced motion, and keeps the list's place all the same", () => {
    motion(true);
    const { container } = render(<Page />);
    Object.defineProperty(window, "scrollY", { value: 320, configurable: true });
    fireEvent.click(container.querySelector(".the-row")!);
    expect(container.querySelector(".list-pane--page")).not.toBeNull();
    expect(container.querySelector(".the-bar")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".list-pane")).toBeNull();
    expect(scrolled.at(-1)).toBe(320);
  });

  it("shuts when a finger from the left edge pulls it most of the way, and stays for a short pull or one from inside", () => {
    motion(false);
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    const onClosed = vi.fn();
    const { container } = render(<Page onClosed={onClosed} />);
    fireEvent.click(container.querySelector(".the-row")!);
    const page = container.querySelector(".list-pane--page")!;
    // From inside the window, a pull is a scroll or a tap, not Back.
    act(() => {
      touch(page, "touchstart", 120, 0);
      touch(page, "touchmove", 330, 300);
      touch(page, "touchend", 330, 320);
    });
    expect(onClosed).not.toHaveBeenCalled();
    // A short pull from the edge goes back in.
    act(() => {
      touch(page, "touchstart", 6, 1000);
      touch(page, "touchmove", 30, 1100);
      touch(page, "touchmove", 40, 1200);
      touch(page, "touchend", 40, 1220);
    });
    expect(onClosed).not.toHaveBeenCalled();
    expect(container.querySelector(".list-pane--page")).not.toBeNull();
    // Most of the way across, it shuts.
    act(() => {
      touch(page, "touchstart", 6, 2000);
      touch(page, "touchmove", 60, 2100);
      touch(page, "touchmove", 300, 2500);
      touch(page, "touchend", 300, 2520);
    });
    expect(onClosed).toHaveBeenCalledOnce();
    expect(container.querySelector(".list-pane")).toBeNull();
  });

  it("keeps a pull from the edge from reaching the page under it, where the menu drawer opens from the same edge", () => {
    motion(false);
    const { container } = render(<Page />);
    fireEvent.click(container.querySelector(".the-row")!);
    const heard = vi.fn();
    document.addEventListener("touchstart", heard);
    touch(container.querySelector(".list-pane--page")!, "touchstart", 6);
    touch(container.querySelector(".list-pane--page")!, "touchstart", 200);
    document.removeEventListener("touchstart", heard);
    expect(heard).toHaveBeenCalledOnce();
  });

  it("is not pulled from the edge while a sheet is open over it", () => {
    motion(false);
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    const onClosed = vi.fn();
    const { container } = render(<Page onClosed={onClosed} />);
    fireEvent.click(container.querySelector(".the-row")!);
    const page = container.querySelector(".list-pane--page")!;
    const sheet = openLayer(() => null);
    try {
      act(() => {
        touch(page, "touchstart", 6, 0);
        touch(page, "touchmove", 60, 100);
        touch(page, "touchmove", 300, 400);
        touch(page, "touchend", 300, 420);
      });
    } finally {
      sheet.close();
    }
    expect(onClosed).not.toHaveBeenCalled();
    expect(container.querySelector(".list-over.is-floating")).toBeNull();
  });
});

describe("a row's page on a phone, moving", () => {
  /** Moves that never end, so a page still moving is seen moving. */
  let restore: () => void = () => undefined;
  beforeEach(() => {
    const was = Element.prototype.animate;
    Element.prototype.animate = (() => ({ finished: new Promise(() => undefined), cancel: () => undefined })) as unknown as typeof Element.prototype.animate;
    window.CSS ??= { supports: () => true } as unknown as typeof CSS;
    restore = () => void (Element.prototype.animate = was);
  });
  afterEach(() => restore());
  const floating = (c: HTMLElement): boolean => c.querySelector(".list-over.is-floating") !== null;
  const settle = (c: HTMLElement): void => {
    // Opened as a cut, so the tests start from the page at rest.
    motion(true);
    fireEvent.click(c.querySelector(".the-row")!);
    motion(false);
  };

  it("slides out on its own back, and does not when the browser drew its own Back (Safari's edge swipe)", () => {
    const { container } = render(<Page />);
    settle(container);
    fireEvent.click(container.querySelector("button[aria-label='Back to Runs']")!);
    expect(floating(container)).toBe(true);
    cleanup();
    const again = render(<Page />).container;
    settle(again);
    const step = new PopStateEvent("popstate");
    Object.defineProperty(step, "hasUAVisualTransition", { value: true });
    window.dispatchEvent(step);
    fireEvent.click(again.querySelector("button[aria-label='Back to Runs']")!);
    expect(floating(again)).toBe(false);
    expect(again.querySelector(".list-pane")).toBeNull();
  });

  it("goes back in place at once when the browser takes a pull, and with reduced motion after a short one", () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    const { container } = render(<Page />);
    settle(container);
    const page = container.querySelector(".list-pane--page")!;
    act(() => {
      touch(page, "touchstart", 6, 0);
      touch(page, "touchmove", 120, 200);
    });
    expect(floating(container)).toBe(true);
    act(() => touch(page, "touchcancel", 120, 220));
    expect(floating(container)).toBe(false);
    expect(container.querySelector(".list-pane--page")).not.toBeNull();
    motion(true);
    act(() => {
      touch(page, "touchstart", 6, 5000);
      touch(page, "touchmove", 60, 5200);
      touch(page, "touchend", 60, 5220);
    });
    expect(floating(container)).toBe(false);
    expect(container.querySelector(".list-pane--page")).not.toBeNull();
  });
});

describe("springCurve", () => {
  const points = (easing: string): number[] => easing.slice("linear(".length, -1).split(", ").map(Number);

  it("is the design's spring from 0 to 1, settling without passing its mark, a frame a point", () => {
    const { easing, ms } = springCurve();
    const p = points(easing);
    expect(p[0]).toBe(0);
    expect(p.at(-1)).toBe(1);
    expect(Math.max(...p)).toBeLessThanOrEqual(1.001);
    expect(ms).toBeGreaterThan(300);
    expect(ms).toBeLessThan(900);
    expect(Math.round(ms / (1000 / 60))).toBe(p.length - 1);
  });

  it("sets off faster for a finger already moving, and is under way sooner", () => {
    const still = points(springCurve(0).easing);
    const thrown = points(springCurve(4).easing);
    expect(thrown[2]!).toBeGreaterThan(still[2]!);
  });
});
