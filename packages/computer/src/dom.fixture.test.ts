import { describe, expect, it } from "vitest";

import { DOM_BUDGET, DomScreen, domRole, stillIs, type DomNode } from "./dom.fixture.js";

const space = { width: 1000, height: 600 };
const box = { x: 10, y: 10, width: 100, height: 20 };
const node = (key: number, tag: string, name: string, over: Partial<DomNode> = {}): DomNode => ({ key, tag, name, box, ...over });

describe("a page as a stand-in Mac's screen", () => {
  it("maps the DOM to the index's roles", () => {
    expect(domRole({ tag: "button" })).toBe("button");
    expect(domRole({ tag: "a" })).toBe("link");
    expect(domRole({ tag: "input" })).toBe("textbox");
    expect(domRole({ tag: "input", type: "search" })).toBe("searchbox");
    expect(domRole({ tag: "input", type: "submit" })).toBe("button");
    expect(domRole({ tag: "input", type: "checkbox" })).toBe("checkbox");
    expect(domRole({ tag: "input", type: "hidden" })).toBeUndefined();
    expect(domRole({ tag: "select" })).toBe("combobox");
    expect(domRole({ tag: "div", role: "tab" })).toBe("tab");
    expect(domRole({ tag: "div", role: "text" })).toBeUndefined();
    expect(domRole({ tag: "h2" })).toBe("heading");
    expect(domRole({ tag: "div" })).toBeUndefined();
  });

  it("keeps an element's ref across looks and never gives one twice", () => {
    const screen = new DomScreen();
    const page = [node(1, "button", "One"), node(2, "button", "Two"), node(3, "button", "Three")];
    expect(screen.index(page, space).elements.map((e) => e.ref)).toEqual(["e1", "e2", "e3"]);
    page.splice(1, 1, node(9, "button", "New"));
    expect(screen.index(page, space).elements.map((e) => `${e.ref} ${e.name}`)).toEqual(["e1 One", "e4 New", "e3 Three"]);
    expect(screen.nodeOf("e2")).toBeUndefined();
    expect(screen.nodeOf("e4")?.name).toBe("New");
  });

  it("drops what is off the screen, unnamed presses and words said twice, and never reads a password", () => {
    const screen = new DomScreen();
    const index = screen.index(
      [
        node(1, "button", "Off", { box: { x: 2000, y: 10, width: 50, height: 20 } }),
        node(2, "button", ""),
        node(3, "button", "Save"),
        node(0, "#text", "Save"),
        node(0, "#text", "Draft saved"),
        node(4, "input", "Password", { type: "password", value: "hunter2" }),
        node(5, "input", "", { value: "kept without a name" }),
        node(6, "button", "Edge", { box: { x: 990, y: 590, width: 50, height: 50 } }),
      ],
      space,
    );
    expect(index.elements.map((e) => `${e.role} ${e.name ?? ""}`.trim())).toEqual(["button Save", "text Draft saved", "textbox Password", "textbox", "button Edge"]);
    expect(index.elements[2]).toMatchObject({ states: ["secure"] });
    expect(JSON.stringify(index)).not.toContain("hunter2");
    // What shows of an element at the edge is where it can be pressed.
    expect(index.elements[4]!.frame).toEqual({ x: 990, y: 590, width: 10, height: 10 });
  });

  it("caps the controls, counts them all, and cuts the words at the budget", () => {
    const many = Array.from({ length: DOM_BUDGET.controls + 15 }, (_, i) => node(i + 1, "button", `Button ${i}`));
    const capped = new DomScreen().index(many, space);
    expect(capped.elements).toHaveLength(DOM_BUDGET.controls);
    expect(capped.total).toBe(DOM_BUDGET.controls + 15);
    const wordy = Array.from({ length: 60 }, (_, i) => node(0, "#text", `${i} ${"word ".repeat(80)}`));
    const cut = new DomScreen().index(wordy, space);
    expect(cut.cut).toBe(true);
    expect(cut.elements.every((e) => (e.name ?? "").length <= DOM_BUDGET.text)).toBe(true);
    expect(cut.elements.reduce((n, e) => n + (e.name ?? "").length, 0)).toBeLessThanOrEqual(DOM_BUDGET.characters);
  });

  it("is thin with almost nothing to press, or under a canvas", () => {
    const three = [node(1, "button", "A"), node(2, "button", "B"), node(3, "button", "C")];
    expect(new DomScreen().index(three, space).thin).toBeUndefined();
    expect(new DomScreen().index(three.slice(0, 2), space).thin).toBe(true);
    expect(new DomScreen().index([...three, node(4, "canvas", "", { box: { x: 0, y: 0, width: 1000, height: 400 } })], space).thin).toBe(true);
  });

  it("tells whether an element is still what was judged", () => {
    const send = node(1, "button", "Send");
    expect(stillIs(send, { role: "button", name: "Send" })).toBe(true);
    expect(stillIs(send, { role: "button" })).toBe(true);
    expect(stillIs(send, { role: "button", name: "Next" })).toBe(false);
    expect(stillIs(send, { role: "link", name: "Send" })).toBe(false);
    expect(stillIs(send, undefined)).toBe(true);
  });
});
