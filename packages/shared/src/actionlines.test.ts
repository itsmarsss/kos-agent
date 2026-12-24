import { describe, expect, it } from "vitest";

import { actionOf, browserLine, computerLine, runRefusal, withLines } from "./actionlines.js";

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
    expect(computerLine("wait 30 Report  ready")).toEqual({ action: "wait", duration: 30, text: "Report ready" });
    expect(computerLine("move 3,4")).toEqual({ action: "mouse_move", coordinate: [3, 4] });
    expect(computerLine("drag 1,2 30,40")).toEqual({ action: "left_click_drag", start_coordinate: [1, 2], coordinate: [30, 40] });
    expect(computerLine("scroll down")).toEqual({ action: "scroll", scroll_direction: "down" });
    expect(computerLine("scroll up 5")).toEqual({ action: "scroll", scroll_direction: "up", scroll_amount: 5 });
    expect(computerLine("scroll down 5 400,300")).toEqual({ action: "scroll", scroll_direction: "down", scroll_amount: 5, coordinate: [400, 300] });
    expect(computerLine("scroll down 400,300")).toEqual({ action: "scroll", scroll_direction: "down", coordinate: [400, 300] });
    expect(computerLine("screenshot")).toEqual({ action: "screenshot" });
    expect(computerLine("read")).toEqual({ action: "read" });
    expect(computerLine("zoom 0,0,200,100")).toEqual({ action: "zoom", region: [0, 0, 200, 100] });
    expect(computerLine("zoom 0,0 200,100")).toEqual({ action: "zoom", region: [0, 0, 200, 100] });
  });

  it("reads a step by ref", () => {
    expect(computerLine("click @e12")).toEqual({ action: "left_click", ref: "@e12" });
    expect(computerLine("double_click @e3 cmd")).toEqual({ action: "double_click", ref: "@e3", text: "cmd" });
    expect(computerLine("fill @e4 Ada  Lovelace ")).toEqual({ action: "fill", ref: "@e4", text: "Ada  Lovelace " });
    expect(computerLine("fill @e4")).toEqual({ action: "fill", ref: "@e4", text: "" });
    expect(computerLine("fill @e4 @e5 click 1,2")).toEqual({ action: "fill", ref: "@e4", text: "@e5 click 1,2" });
    expect(computerLine("focus @e4")).toEqual({ action: "focus", ref: "@e4" });
    expect(computerLine("scroll_to @e40")).toEqual({ action: "scroll_to", ref: "@e40" });
    expect(computerLine("scroll down 5 @e7")).toEqual({ action: "scroll", scroll_direction: "down", scroll_amount: 5, ref: "@e7" });
    expect(computerLine("scroll up @e7")).toEqual({ action: "scroll", scroll_direction: "up", ref: "@e7" });
    expect(computerLine("pick File > Save As…")).toEqual({ action: "pick", text: "File > Save As…" });
    expect(computerLine("pick @e9 Dark blue")).toEqual({ action: "pick", ref: "@e9", text: "Dark blue" });
    expect(computerLine("open Text Edit")).toEqual({ action: "open", text: "Text Edit" });
  });

  it("types what is written, a ref's spelling too", () => {
    // Typing goes where the keyboard is: a line never reads a ref out of the text to type.
    expect(computerLine("type @e4 hello")).toEqual({ action: "type", text: "@e4 hello" });
  });

  it("reads no action in a line that spells none", () => {
    for (const line of ["click @e0", "click @x1", "click e12", "fill Ada", "fill", "fill 10,20 Ada", "focus", "focus 10,20", "focus @e1 @e2", "scroll_to", "move @e3", "drag @e1 @e2", "pick", "pick @e9", "open", "", "press Return", "click", "click here", "click 5", "click 5,6,7", "drag 1,2", "drag 1,2 3,4 5,6", "scroll sideways", "scroll down lots", "scroll down 0", "wait", "wait soon", "wait -1", "move 3,4 cmd", "screenshot now", "read on", "zoom 1,2,3", "key"]) {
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
    for (const line of ["", "click", "tap @e1", "Click @e1", "press", "press Enter twice", "press Enter 0", "press a b c", "set @e3", "select @e3", "scroll", "go", "go back now", "dialog", "wait", "wait soon", "wait text", "wait sleep long", "drag @e1 @e2", "open", "copy @e1 Code:"]) {
      expect(browserLine(line), line).toBeUndefined();
    }
  });
});

describe("a call's lines", () => {
  it("become actions by the tool's own reading, and the rest is left as it came", () => {
    const object = { action: "key", text: "Return" };
    expect(withLines("computer.act", { intent: "x", actions: ["click 1,2", object, "dance"] })).toEqual({ intent: "x", actions: [{ action: "left_click", coordinate: [1, 2] }, object, "dance"] });
    expect(withLines("browser.act", { actions: ["click @e1", { read: true }] })).toEqual({ actions: [{ click: "@e1" }, { read: true }] });
    // The browser's older name for the list is moved to the one name every rule and the runner read.
    expect(withLines("browser.act", { steps: ["press Enter"], then: "read" })).toEqual({ then: "read", actions: [{ press: "Enter" }] });
    expect(withLines("browser.act", { steps: [{ click: "@e1" }] })).toEqual({ actions: [{ click: "@e1" }] });
    // Said twice, or under a name a computer's call does not take, it is left as it came, to be refused.
    const twice = { actions: [{ read: true }], steps: ["click @e1"] };
    expect(withLines("browser.act", twice)).toBe(twice);
    const misnamed = { action: "screenshot", steps: ["click 400,300"] };
    expect(withLines("computer.act", misnamed)).toBe(misnamed);
    // A computer's line is no page step, and the other way round.
    expect(withLines("browser.act", { actions: ["click 1,2"] })).toEqual({ actions: [{ click: "1,2" }] });
    expect(withLines("computer.act", { actions: ["press Enter"] })).toEqual({ actions: ["press Enter"] });
    expect(withLines("files.write", { actions: ["click 1,2"] })).toEqual({ actions: ["click 1,2"] });
  });

  it("is the same call when it holds no line", () => {
    const plain = { action: "left_click", coordinate: [1, 2] };
    expect(withLines("computer.act", plain)).toBe(plain);
    const objects = { actions: [{ action: "key", text: "Return" }] };
    expect(withLines("computer.act", objects)).toBe(objects);
  });

  it("reads no verb in a name every object has", () => {
    for (const line of ["constructor 1,1", "__proto__ 1,1", "toString 1,1", "hasOwnProperty 1,1", "valueOf"]) {
      expect(computerLine(line), line).toBeUndefined();
      expect(browserLine(line), line).toBeUndefined();
      expect(actionOf("computer.act", line)).toBe(line);
    }
    expect(actionOf("constructor", "click 1,1")).toBe("click 1,1");
  });

  it("refuses a run said twice or under a name its tool does not take, and a line that spells nothing", () => {
    const shaped = (tool: string, input: Record<string, unknown>): string | undefined => runRefusal(tool, withLines(tool, input));
    // What the rules would read and what the runner would do must be one list.
    expect(shaped("computer.act", { action: "screenshot", steps: ["click 400,300"], intent: "Place order" })).toMatch(/`steps` is not read/);
    expect(shaped("computer.act", { action: "screenshot", actions: ["click 400,300"] })).toMatch(/one `action`, or a run as `actions`, not both/);
    expect(shaped("computer.act", { actions: ["click 1,1"], steps: ["click 2,2"] })).toMatch(/`actions` alone/);
    expect(shaped("browser.act", { actions: ["read"], steps: ["click @e1"] })).toMatch(/`actions` alone/);
    expect(shaped("browser.act", { actions: "read", steps: ["click @e1"] })).toMatch(/`actions` alone/);
    expect(shaped("computer.act", { actions: ["click 1,1", "dance about"] })).toBe('step 2: "dance about" spells no action; nothing was done. Write it as a line the tool lists, or as an object.');
    expect(shaped("browser.act", { steps: ["tap @e1"] })).toMatch(/^step 1: "tap @e1" spells no action/);
    for (const [tool, input] of [
      ["computer.act", { action: "left_click", coordinate: [1, 1] }],
      ["computer.act", { actions: ["click 1,1", { action: "key", text: "Return" }] }],
      ["browser.act", { steps: ["click @e1"] }],
      ["browser.act", { actions: [{ click: "@e1" }, "read"] }],
      ["browser.act", {}],
    ] as const) expect(shaped(tool, input), JSON.stringify(input)).toBeUndefined();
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
    expect(lines("browser.act", ["fill @e1 Ada", "click @e2", "read"])).toEqual(lines("browser.act", [{ fill: { target: "@e1", text: "Ada" } }, { click: "@e2" }, { read: true }]));
  });
});
