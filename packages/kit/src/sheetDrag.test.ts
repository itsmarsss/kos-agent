// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dragToShut, markChanged, shutsOnRelease, useSheetDrag } from "./sheetDrag.js";

describe("shutsOnRelease", () => {
  it("shuts a sheet pulled far enough, however slowly", () => {
    expect(shutsOnRelease(230, 0, 600)).toBe(true);
    // A short sheet a floor's worth, a tall one a third of itself.
    expect(shutsOnRelease(85, 0, 200)).toBe(true);
    expect(shutsOnRelease(70, 0, 200)).toBe(false);
    expect(shutsOnRelease(190, 0, 600)).toBe(false);
    expect(shutsOnRelease(210, 0, 600)).toBe(true);
  });
  it("shuts on a flick from a short way down", () => {
    expect(shutsOnRelease(30, 0.8, 600)).toBe(true);
  });
  it("keeps it open when let go short and slow, or barely moved", () => {
    expect(shutsOnRelease(60, 0.1, 600)).toBe(false);
    expect(shutsOnRelease(4, 2, 600)).toBe(false);
  });
});

/** A touch event with the one finger at `y` (and `x`), at time `t`. */
function touch(type: string, y: number, t: number, x = 100): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const at = [{ clientX: x, clientY: y }];
  Object.defineProperties(e, { touches: { value: type === "touchend" ? [] : at }, changedTouches: { value: at }, timeStamp: { value: t } });
  return e;
}

function sheetWith(scrollTop = 0): { sheet: HTMLElement; body: HTMLElement; field: HTMLInputElement } {
  const sheet = document.createElement("aside");
  // A draft's form, as a drawer's editor is: what changes in it is kept from a pull.
  const body = document.createElement("form");
  const field = document.createElement("input");
  body.style.overflowY = "auto";
  Object.defineProperties(body, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
  body.scrollTop = scrollTop;
  body.append(field);
  sheet.append(body);
  Object.defineProperty(sheet, "offsetHeight", { value: 600 });
  document.body.append(sheet);
  return { sheet, body, field };
}

describe("dragToShut", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("moves the sheet with a finger pulling down, and shuts it let go far down", () => {
    const { sheet, body } = sheetWith();
    const shut = vi.fn();
    const stop = dragToShut(sheet, shut);
    body.dispatchEvent(touch("touchstart", 100, 0));
    body.dispatchEvent(touch("touchmove", 120, 100));
    expect(sheet.style.translate).toBe("0 20px");
    body.dispatchEvent(touch("touchmove", 320, 800));
    expect(sheet.style.translate).toBe("0 220px");
    body.dispatchEvent(touch("touchend", 320, 820));
    expect(shut).toHaveBeenCalledOnce();
    stop();
  });

  it("settles back when let go short, and holds the page while it pulls", () => {
    const { sheet, body } = sheetWith();
    const shut = vi.fn();
    dragToShut(sheet, shut);
    body.dispatchEvent(touch("touchstart", 100, 0));
    const pull = touch("touchmove", 140, 400);
    body.dispatchEvent(pull);
    expect(pull.defaultPrevented).toBe(true);
    body.dispatchEvent(touch("touchend", 140, 800));
    expect(shut).not.toHaveBeenCalled();
    expect(sheet.style.translate).toBe("");
  });

  it("leaves a swipe to its scroller while there is more above, and one that goes up or across", () => {
    const shut = vi.fn();
    const { sheet, body } = sheetWith(120);
    dragToShut(sheet, shut);
    body.dispatchEvent(touch("touchstart", 100, 0));
    const scroll = touch("touchmove", 300, 100);
    body.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    expect(sheet.style.translate).toBe("");
    body.scrollTop = 0;
    body.dispatchEvent(touch("touchstart", 300, 200));
    body.dispatchEvent(touch("touchmove", 200, 300));
    body.dispatchEvent(touch("touchstart", 300, 400, 100));
    body.dispatchEvent(touch("touchmove", 310, 500, 200));
    body.dispatchEvent(touch("touchend", 400, 600, 200));
    expect(sheet.style.translate).toBe("");
    expect(shut).not.toHaveBeenCalled();
  });

  it("leaves a swipe to an outer scroller with more above, though the inner one is at its top", () => {
    const shut = vi.fn();
    const { sheet, body } = sheetWith(200);
    const inner = document.createElement("div");
    inner.style.overflowY = "auto";
    Object.defineProperties(inner, { scrollHeight: { value: 400 }, clientHeight: { value: 100 } });
    body.append(inner);
    dragToShut(sheet, shut);
    inner.dispatchEvent(touch("touchstart", 100, 0));
    const scroll = touch("touchmove", 300, 100);
    inner.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    expect(sheet.style.translate).toBe("");
  });

  it("leaves a sheet that shuts where the finger let it, never snapping it back", async () => {
    const { sheet, body } = sheetWith();
    let stop = (): void => undefined;
    stop = dragToShut(sheet, () => stop());
    body.dispatchEvent(touch("touchstart", 100, 0));
    body.dispatchEvent(touch("touchmove", 300, 100));
    body.dispatchEvent(touch("touchend", 300, 120));
    await new Promise((r) => setTimeout(r, 400));
    expect(sheet.style.translate).toBe("0 200px");
  });

  it("puts back a sheet whose close did not take it away", async () => {
    const { sheet, body } = sheetWith();
    dragToShut(sheet, () => undefined);
    body.dispatchEvent(touch("touchstart", 100, 0));
    body.dispatchEvent(touch("touchmove", 300, 100));
    body.dispatchEvent(touch("touchend", 300, 120));
    expect(sheet.style.translate).toBe("0 200px");
    await new Promise((r) => setTimeout(r, 400));
    expect(sheet.style.translate).toBe("");
  });

  it("never shuts on a pull once something was typed in it, and lightens what dims the page as it goes", () => {
    const { sheet, body, field } = sheetWith();
    const dim = document.createElement("div");
    const shut = vi.fn();
    dragToShut(sheet, shut, () => dim);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    body.dispatchEvent(touch("touchstart", 100, 0));
    body.dispatchEvent(touch("touchmove", 400, 100));
    expect(dim.style.filter).toBe("opacity(0.5)");
    body.dispatchEvent(touch("touchend", 400, 120));
    expect(shut).not.toHaveBeenCalled();
    expect(sheet.style.translate).toBe("");
    expect(dim.style.filter).toBe("");
  });

  it("still shuts on a pull after a search was typed, and not once anything else changed", () => {
    const { sheet, body } = sheetWith();
    const search = document.createElement("input");
    search.type = "search";
    body.append(search);
    const shut = vi.fn();
    dragToShut(sheet, shut);
    const pull = (): void => {
      body.dispatchEvent(touch("touchstart", 100, 0));
      body.dispatchEvent(touch("touchmove", 400, 100));
      body.dispatchEvent(touch("touchend", 400, 120));
    };
    search.dispatchEvent(new Event("input", { bubbles: true }));
    pull();
    expect(shut).toHaveBeenCalledOnce();
    // A box ticked, as a chip, a switch or a pick says with markChanged.
    const box = document.createElement("input");
    box.type = "checkbox";
    body.append(box);
    box.dispatchEvent(new Event("change", { bubbles: true }));
    pull();
    expect(shut).toHaveBeenCalledOnce();
  });

  it("still shuts Quick Look on a pull after its File or Raw was chosen: a way to look, outside any form", () => {
    const { sheet, body } = sheetWith();
    const view = document.createElement("div");
    const raw = document.createElement("button");
    view.append(raw);
    sheet.prepend(view);
    const shut = vi.fn();
    dragToShut(sheet, shut);
    markChanged(raw);
    body.dispatchEvent(touch("touchstart", 100, 0));
    body.dispatchEvent(touch("touchmove", 400, 100));
    body.dispatchEvent(touch("touchend", 400, 120));
    expect(shut).toHaveBeenCalledOnce();
  });

  it("never pulls from a field", () => {
    const shut = vi.fn();
    const { sheet, field } = sheetWith();
    dragToShut(sheet, shut);
    field.dispatchEvent(touch("touchstart", 100, 0));
    field.dispatchEvent(touch("touchmove", 400, 100));
    field.dispatchEvent(touch("touchend", 400, 120));
    expect(sheet.style.translate).toBe("");
    expect(shut).not.toHaveBeenCalled();
  });
});

describe("useSheetDrag", () => {
  it("puts a sheet pulled shut back at rest when it is opened again before it had gone", () => {
    const sheet = document.createElement("div");
    const dim = document.createElement("div");
    const { rerender } = renderHook(({ open }) => useSheetDrag({ current: sheet }, open, () => undefined, { current: dim }), { initialProps: { open: false } });
    sheet.style.translate = "0 240px";
    dim.style.filter = "opacity(0.4)";
    rerender({ open: true });
    expect(sheet.style.translate).toBe("");
    expect(dim.style.filter).toBe("");
  });
});
