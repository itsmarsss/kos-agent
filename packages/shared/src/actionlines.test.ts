import { describe, expect, it } from "vitest";

import { actionOf, browserLine, computerLine, withLines } from "./actionlines.js";

describe("a computer action as a line", () => {
  it("spells each click with its place, and the keys held", () => {
    expect(computerLine("click 261,230")).toEqual({ action: "left_click", coordinate: [261, 230] });
    expect(computerLine("double_click 10,20")).toEqual({ action: "double_click", coordinate: [10, 20] });
    expect(computerLine("right_click 5,6")).toEqual({ action: "right_click", coordinate: [5, 6] });
    expect(computerLine("triple_click 5,6")).toEqual({ action: "triple_click", coordinate: [5, 6] });
    expect(computerLine("click 5,6 cmd shift")).toEqual({ action: "left_click", coordinate: [5, 6], text: "cmd+shift" });
    expect(computerLine("left_click 5,6")).toEqual({ action: "left_click", coordinate: [5, 6] });
  });

  it("types everything after the verb as written", () => {
    expect(computerLine("type hello  world, 2 ")).toEqual({ action: "type", text: "hello  world, 2 " });
    expect(computerLine("type click 5,6")).toEqual({ action: "type", text: "click 5,6" });
    expect(computerLine("type")).toBeUndefined();
    expect(computerLine("type ")).toBeUndefined();
  });

  it("spells keys, waits, moves, drags, scrolls and looks", () => {
    expect(computerLine("key cmd+a")).toEqual({ action: "key", text: "cmd+a" });
    expect(computerLine("key Return")).toEqual({ action: "key", text: "Return" });
    expect(computerLine("wait 2.5")).toEqual({ action: "wait", duration: 2.5 });
    expect(computerLine("move 3,4")).toEqual({ action: "mouse_move", coordinate: [3, 4] });
    expect(computerLine("drag 1,2 30,40")).toEqual({ action: "left_click_drag", start_coordinate: [1, 2], coordinate: [30, 40] });
    expect(computerLine("scroll down")).toEqual({ action: "scroll", scroll_direction: "down" });
    expect(computerLine("scroll up 5")).toEqual({ action: "scroll", scroll_direction: "up", scroll_amount: 5 });
    expect(computerLine("scroll down 5 400,300")).toEqual({ action: "scroll", scroll_direction: "down", scroll_amount: 5, coordinate: [400, 300] });
    expect(computerLine("scroll down 400,300")).toEqual({ action: "scroll", scroll_direction: "down", coordinate: [400, 300] });
    expect(computerLine("screenshot")).toEqual({ action: "screenshot" });
    expect(computerLine("zoom 0,0,200,100")).toEqual({ action: "zoom", region: [0, 0, 200, 100] });
    expect(computerLine("zoom 0,0 200,100")).toEqual({ action: "zoom", region: [0, 0, 200, 100] });
  });

  it("reads no action in a line that spells none", () => {
    for (const line of ["", "press Return", "click", "click here", "click 5", "click 5,6,7", "drag 1,2", "drag 1,2 3,4 5,6", "scroll sideways", "scroll down lots", "scroll down 0", "wait", "wait soon", "wait -1", "move 3,4 cmd", "screenshot now", "zoom 1,2,3", "key"]) {
      expect(computerLine(line), line).toBeUndefined();
    }
  });

});

describe("a page step as a line", () => {
  it("spells a step on one target, spaces and all", () => {
    expect(browserLine("click @e9")).toEqual({ click: "@e9" });
    expect(browserLine("click button:has-text('Submit order')")).toEqual({ click: "button:has-text('Submit order')" });
    expect(browserLine("check @e5")).toEqual({ check: "@e5" });
    expect(browserLine("uncheck @e5")).toEqual({ uncheck: "@e5" });
    expect(browserLine("hover @e2")).toEqual({ hover: "@e2" });
    expect(browserLine("dblclick @e2")).toEqual({ dblclick: "@e2" });
    expect(browserLine("rightclick @e2")).toEqual({ rightclick: "@e2" });
    expect(browserLine("open https://example.org/a b")).toEqual({ open: "https://example.org/a b" });
  });

  it("fills and types everything after the target as written", () => {
    expect(browserLine("fill @e4 (436) 555-5423")).toEqual({ fill: { target: "@e4", text: "(436) 555-5423" } });
    expect(browserLine("fill @e4  two  spaces ")).toEqual({ fill: { target: "@e4", text: " two  spaces " } });
    expect(browserLine("fill @e4")).toEqual({ fill: { target: "@e4", text: "" } });
    expect(browserLine("type input[name=q] click @e1")).toEqual({ type: { target: "input[name=q]", text: "click @e1" } });
    expect(browserLine("type @e4")).toBeUndefined();
    expect(browserLine("fill")).toBeUndefined();
  });

  it("spells keys, values, moves, waits, reads and dialogs", () => {
    expect(browserLine("copy @e1 Code:")).toEqual({ fill: { target: "@e1", after: "Code:" } });
    expect(browserLine("copy @e1 Your reference is")).toEqual({ fill: { target: "@e1", after: "Your reference is" } });
    expect(browserLine("press Enter")).toEqual({ press: "Enter" });
    expect(browserLine("press ArrowDown 5")).toEqual({ press: { key: "ArrowDown", times: 5 } });
    expect(browserLine("press Tab 1")).toEqual({ press: "Tab" });
    expect(browserLine("set @e3 2027-03-14")).toEqual({ set: { target: "@e3", value: "2027-03-14" } });
    expect(browserLine("select @e3 Next week")).toEqual({ select: { target: "@e3", values: ["Next week"] } });
    expect(browserLine("scroll bottom")).toEqual({ scroll: "bottom" });
    expect(browserLine("scroll @e40")).toEqual({ scroll: "@e40" });
    expect(browserLine("go back")).toEqual({ go: "back" });
    expect(browserLine("read")).toEqual({ read: true });
    expect(browserLine("read table.orders tbody")).toEqual({ read: "table.orders tbody" });
    expect(browserLine("dialog accept")).toEqual({ dialog: "accept" });
    expect(browserLine("wait 500")).toEqual({ wait: 500 });
    expect(browserLine("wait sleep 500")).toEqual({ wait: { sleep: 500 } });
    expect(browserLine("wait text Report ready")).toEqual({ wait: { text: "Report ready" } });
    expect(browserLine("wait gone Loading")).toEqual({ wait: { gone: "Loading" } });
    expect(browserLine("wait selector #done")).toEqual({ wait: { selector: "#done" } });
  });

  it("reads no step in a line that spells none", () => {
    for (const line of ["", "click", "tap @e1", "Click @e1", "press", "press Enter twice", "press Enter 0", "press a b c", "set @e3", "select @e3", "scroll", "go", "go back now", "dialog", "wait", "wait soon", "wait text", "wait sleep long", "drag @e1 @e2", "open", "copy @e1", "copy"]) {
      expect(browserLine(line), line).toBeUndefined();
    }
  });
});

describe("a call's lines", () => {
  it("become actions by the tool's own reading, and the rest is left as it came", () => {
    const object = { action: "key", text: "Return" };
    expect(withLines("computer.act", { intent: "x", actions: ["click 1,2", object, "dance"] })).toEqual({ intent: "x", actions: [{ action: "left_click", coordinate: [1, 2] }, object, "dance"] });
    expect(withLines("browser.act", { actions: ["click @e1", { read: true }] })).toEqual({ actions: [{ click: "@e1" }, { read: true }] });
    expect(withLines("browser.act", { steps: ["press Enter"] })).toEqual({ steps: [{ press: "Enter" }] });
    // A computer's line is no page step, and the other way round.
    expect(withLines("browser.act", { actions: ["click 1,2"] })).toEqual({ actions: [{ click: "1,2" }] });
    expect(withLines("computer.act", { actions: ["click @e1"] })).toEqual({ actions: ["click @e1"] });
    expect(withLines("files.write", { actions: ["click 1,2"] })).toEqual({ actions: ["click 1,2"] });
  });

  it("is the same call when it holds no line", () => {
    const plain = { action: "left_click", coordinate: [1, 2] };
    expect(withLines("computer.act", plain)).toBe(plain);
    const objects = { actions: [{ action: "key", text: "Return" }] };
    expect(withLines("computer.act", objects)).toBe(objects);
  });

  it("reads one action for whoever words a stored call", () => {
    expect(actionOf("computer.act", "type hi")).toEqual({ action: "type", text: "hi" });
    expect(actionOf("browser.act", "nonsense here")).toBe("nonsense here");
    expect(actionOf("browser.act", { click: "@e1" })).toEqual({ click: "@e1" });
  });
});

describe("a stored call whose actions are lines", () => {
  it("is worded for the owner as the objects it spells", async () => {
    const { actionSteps, stepText } = await import("./format-action.js");
    const lines = (tool: string, actions: unknown[]): string[] => actionSteps(tool, { actions })!.map(stepText);
    expect(lines("computer.act", ["click 10,20", "type hello", "key Return"])).toEqual(lines("computer.act", [{ action: "left_click", coordinate: [10, 20] }, { action: "type", text: "hello" }, { action: "key", text: "Return" }]));
    // A copy is said by the label it reads after, since what it will type is not known when the owner is asked.
    expect(lines("browser.act", ["copy @e1 Code:"])).toEqual(lines("browser.act", [{ fill: { target: "@e1", after: "Code:" } }]));
    expect(lines("browser.act", ["copy @e1 Code:"])[0]).toMatch(/^Copy what the page shows after “Code:” into/);
    expect(lines("browser.act", ["fill @e1 Ada", "click @e2", "read"])).toEqual(lines("browser.act", [{ fill: { target: "@e1", text: "Ada" } }, { click: "@e2" }, { read: true }]));
  });
});
