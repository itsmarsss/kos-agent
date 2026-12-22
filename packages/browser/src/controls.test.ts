import { describe, expect, it } from "vitest";

import { SET_INPUTS, alongTrack, badInputValue, pressesFor, sameValue } from "./controls.js";

describe("a control set to a value", () => {
  it("takes for each kind of input only a value of the shape the browser keeps for it", () => {
    expect(badInputValue("date", "2027-03-14")).toBeUndefined();
    expect(badInputValue("date", "14 March 2027")).toBe("it takes a date as YYYY-MM-DD");
    expect(badInputValue("time", "09:30")).toBeUndefined();
    expect(badInputValue("datetime-local", "2027-03-14T09:30")).toBeUndefined();
    expect(badInputValue("month", "2027-03")).toBeUndefined();
    expect(badInputValue("week", "2027-W11")).toBeUndefined();
    expect(badInputValue("color", "#1c4fd8")).toBeUndefined();
    expect(badInputValue("range", "70")).toBeUndefined();
    expect(badInputValue("range", "seventy")).toBe("it takes a number");
  });

  it("never writes a field that is typed into, a password least of all", () => {
    for (const type of ["password", "text", "email", "search", "tel", "url", "hidden", "file", "checkbox", "radio", "submit"]) {
      expect(SET_INPUTS).not.toContain(type);
      expect(badInputValue(type, "x")).toBe("it is not a slider or a date, time, number or colour field");
    }
  });

  it("counts the presses left from what one press moved, the other way when it overshot, none when the key moved nothing", () => {
    expect(pressesFor(30, 5)).toBe(6);
    expect(pressesFor(-10, 5)).toBe(-2);
    expect(pressesFor(30, -5)).toBe(-6);
    expect(pressesFor(30, 0)).toBeUndefined();
    expect(pressesFor(0.3, 0.1)).toBe(3);
  });

  it("places a value along a track, kept within it", () => {
    expect(alongTrack(70, 0, 100)).toBe(0.7);
    expect(alongTrack(5, 10, 20)).toBe(0);
    expect(alongTrack(3, 3, 3)).toBe(0);
    expect(sameValue(0.1 + 0.2, 0.3)).toBe(true);
  });
});
