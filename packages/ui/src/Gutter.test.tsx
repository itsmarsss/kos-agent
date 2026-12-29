// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Gutter } from "./Gutter.js";

function handle(grows: "right" | "left", value = 160): { el: HTMLElement; sizes: number[]; done: number[] } {
  const sizes: number[] = [];
  const done: number[] = [];
  const { container } = render(
    <Gutter label="the thing" value={value} min={64} max={480} fallback={160} grows={grows} onChange={(n) => sizes.push(n)} onDone={(n) => done.push(n)} />,
  );
  const el = container.querySelector("button")!;
  // jsdom has no pointer capture; the handle asks for it on every press.
  (el as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined;
  return { el, sizes, done };
}

describe("Gutter", () => {
  it("moves a column with the pointer's x, either way", () => {
    const left = handle("right");
    fireEvent.pointerDown(left.el, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(left.el, { clientX: 140, clientY: 300 });
    expect(left.sizes).toEqual([200]);
    expect(left.el.getAttribute("aria-orientation")).toBe("vertical");

    // A column right of the handle grows as the handle moves left.
    const right = handle("left");
    fireEvent.pointerDown(right.el, { button: 0, clientX: 400, clientY: 100 });
    fireEvent.pointerMove(right.el, { clientX: 370, clientY: 500 });
    fireEvent.pointerUp(right.el, { clientX: 370, clientY: 500 });
    expect(right.sizes).toEqual([190, 190]);
    expect(right.done).toEqual([190]);
  });

  it("takes the arrow keys, and stays within bounds", () => {
    const right = handle("left", 72);
    fireEvent.keyDown(right.el, { key: "ArrowLeft" });
    expect(right.sizes).toEqual([88]);
    fireEvent.keyDown(right.el, { key: "ArrowUp" });
    expect(right.sizes).toEqual([88]);
    const low = handle("left", 70);
    fireEvent.keyDown(low.el, { key: "ArrowRight" });
    expect(low.sizes).toEqual([64]);
    fireEvent.dblClick(low.el);
    expect(low.done).toEqual([64, 160]);
  });

  it("folds by a key at its narrowest, and opens by a key or a reset at the width it had", () => {
    const heard: string[] = [];
    const show = (value: number, collapsed: boolean): HTMLElement => {
      cleanup();
      const say = (name: string) => (n?: number) => void heard.push(n === undefined ? name : `${name} ${n}`);
      const { container } = render(<Gutter label="the thing" value={value} min={64} max={480} fallback={160} grows="right" collapsed={collapsed} onChange={say("to")} onDone={say("done")} onCollapse={say("fold")} onExpand={say("open")} />);
      return container.querySelector("button")!;
    };
    fireEvent.keyDown(show(70, false), { key: "ArrowLeft" });
    fireEvent.keyDown(show(64, false), { key: "ArrowLeft" });
    expect(heard.splice(0)).toEqual(["to 64", "done 64", "fold"]);
    fireEvent.keyDown(show(200, true), { key: "ArrowLeft" });
    fireEvent.keyDown(show(200, true), { key: "ArrowRight" });
    expect(heard.splice(0)).toEqual(["open"]);
    fireEvent.dblClick(show(200, true));
    expect(heard).toEqual(["open", "to 160", "done 160"]);
  });
});
