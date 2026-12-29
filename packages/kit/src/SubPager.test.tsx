// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { axisOf, SubPager, turns } from "./SubPager.js";

describe("a finger on a page with sub-pages", () => {
  it("is across or down by the first way it goes past 10 px, and across only when plainly so", () => {
    expect([axisOf(8, 6), axisOf(-14, 4), axisOf(14, 12), axisOf(3, 12), axisOf(40, 26)]).toEqual([null, "across", "down", "down", "across"]);
  });

  it("turns past 35% of the width or by a flick, and not when it is flicked back", () => {
    expect([turns(0.2, 0.1), turns(0.4, 0.1), turns(0.1, 0.6), turns(0.5, -0.6)]).toEqual([0, 1, 1, 0]);
    expect([turns(-0.2, -0.1), turns(-0.4, 0), turns(-0.1, -0.6), turns(-0.5, 0.6)]).toEqual([0, -1, -1, 0]);
  });
});

/** The animations the browser would run, ended when the test says. */
let ends: (() => void)[];
let still: boolean;

function Pages({ onChange, held, follow = true }: { onChange: (id: string) => void; held?: boolean; follow?: boolean }): ReactElement {
  const [at, setAt] = useState("waiting");
  const page = (id: string, words: string): { id: string; node: ReactElement } => ({
    id,
    node: (
      <>
        <div className="list-filter-bar--pages">
          <nav className="list-pages">
            {["waiting", "decided"].map((p) => (
              <button key={p} aria-current={p === at ? "page" : undefined} onClick={() => setAt(p)}>
                {p}
              </button>
            ))}
          </nav>
          <div className="strip">{words}</div>
        </div>
        <div className="list-split">{words}<input aria-label={words} /></div>
      </>
    ),
  });
  return (
    <SubPager
      current={at}
      {...(held ? { held } : {})}
      onChange={(id) => {
        onChange(id);
        if (follow) setAt(id);
      }}
      pages={[page("waiting", "what waits"), page("decided", "what was decided")]}
    />
  );
}

beforeEach(() => {
  ends = [];
  still = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: /reduced-motion/.test(q) ? still : /max-width/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("innerWidth", 400);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(400);
  window.scrollTo = vi.fn();
  HTMLElement.prototype.animate = function () {
    let end = (): void => undefined;
    const finished = new Promise<void>((r) => (end = r));
    ends.push(end);
    return { finished, cancel: () => undefined } as unknown as Animation;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

const drawn = (): string[] => [...document.querySelectorAll(".sub-page .list-split")].map((p) => p.textContent!);
const on = (): Element => document.querySelector(".sub-page:not(.is-over) .list-split")!;
let clock = 0;
const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y = 300, target = on()): boolean => {
  const e = new Event(type.toLowerCase(), { bubbles: true, cancelable: true });
  Object.assign(e, { touches: type === "touchEnd" ? [] : [{ clientX: x, clientY: y }] });
  Object.defineProperty(e, "timeStamp", { value: (clock += 100) });
  let through = true;
  act(() => void (through = target.dispatchEvent(e)));
  return through;
};
const swipe = (xs: number[], y?: number, target?: Element): boolean[] => {
  const moved = xs.map((x, i) => touch(i === 0 ? "touchStart" : "touchMove", x, y, target)).slice(1);
  touch("touchEnd", 0, y, target);
  return moved;
};
const settle = async (): Promise<void> => {
  await act(async () => {
    for (const end of ends.splice(0)) end();
    await Promise.resolve();
  });
};

describe("SubPager on a phone", () => {
  it("draws one page at rest, both while a finger moves them, and goes over once", async () => {
    const onChange = vi.fn();
    render(<Pages onChange={onChange} />);
    expect(drawn()).toEqual(["what waits"]);
    touch("touchStart", 300);
    // Across, the page is held from scrolling and the one beside it comes with the finger.
    expect(touch("touchMove", 280)).toBe(false);
    touch("touchMove", 90);
    expect(drawn()).toEqual(["what waits", "what was decided"]);
    expect((document.querySelector(".sub-page.is-over .list-split") as HTMLElement).style.transform).toBe("translate3d(200px, 0px, 0)");
    expect(document.querySelector(".sub-page.is-over")!.hasAttribute("inert")).toBe(true);
    touch("touchEnd", 0);
    expect(onChange.mock.calls).toEqual([["decided"]]);
    await settle();
    expect(drawn()).toEqual(["what was decided"]);
    expect((on() as HTMLElement).style.transform).toBe("");
  });

  it("goes back when the finger did not go far enough, and says nothing", async () => {
    const onChange = vi.fn();
    render(<Pages onChange={onChange} />);
    swipe([300, 280, 250]);
    await settle();
    expect(drawn()).toEqual(["what waits"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("goes to where the app is when it did not follow", async () => {
    render(<Pages onChange={vi.fn()} follow={false} />);
    swipe([300, 280, 60]);
    await settle();
    await settle();
    expect(drawn()).toEqual(["what waits"]);
  });

  it("pulls against the first page's end, with nothing beside it", () => {
    render(<Pages onChange={vi.fn()} />);
    touch("touchStart", 100);
    touch("touchMove", 210);
    expect((on() as HTMLElement).style.transform).toBe("translate3d(30px, 0px, 0)");
    expect(drawn()).toEqual(["what waits"]);
  });

  it("leaves a scroll down, the menu's edge, a field, a strip that scrolls sideways and chosen rows alone", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Pages onChange={onChange} />);
    touch("touchStart", 300, 300);
    expect(touch("touchMove", 295, 340)).toBe(true);
    expect(touch("touchMove", 60, 340)).toBe(true);
    touch("touchEnd", 0);
    expect(swipe([20, 200, 300])).toEqual([true, true]);
    expect(swipe([300, 200, 60], 300, document.querySelector("input")!)).toEqual([true, true]);
    const strip = document.querySelector<HTMLElement>(".strip")!;
    strip.style.overflowX = "auto";
    Object.defineProperty(strip, "scrollWidth", { value: 900 });
    expect(swipe([300, 200, 60], 300, strip)).toEqual([true, true]);
    rerender(<Pages onChange={onChange} held />);
    expect(swipe([300, 200, 60])).toEqual([true, true]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("slides to a tab pressed, the focus going to the new page's tab", async () => {
    render(<Pages onChange={vi.fn()} />);
    const tab = document.querySelectorAll<HTMLElement>(".list-pages button")[1]!;
    tab.focus();
    fireEvent.click(tab);
    expect(drawn()).toEqual(["what waits", "what was decided"]);
    // The page left is not to be pressed as it goes.
    expect(document.querySelector(".sub-page:not(.is-over)")!.hasAttribute("inert")).toBe(true);
    await settle();
    expect(drawn()).toEqual(["what was decided"]);
    expect(document.activeElement).toBe(document.querySelector('.list-pages [aria-current="page"]'));
  });

  it("with reduced motion a swipe still works, decided as it lets go, and nothing moves", () => {
    still = true;
    render(<Pages onChange={vi.fn()} />);
    touch("touchStart", 300);
    touch("touchMove", 280);
    touch("touchMove", 60);
    expect(drawn()).toEqual(["what waits"]);
    touch("touchEnd", 0);
    expect(drawn()).toEqual(["what was decided"]);
    expect(ends).toEqual([]);
  });
});

it("at a desk is there at once, faded in, and no finger turns it", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const onChange = vi.fn();
  render(<Pages onChange={onChange} />);
  swipe([300, 200, 60]);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(document.querySelectorAll(".list-pages button")[1]!);
  expect(drawn()).toEqual(["what was decided"]);
  expect(ends.length).toBeGreaterThan(0);
});
