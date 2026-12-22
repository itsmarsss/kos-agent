// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { domMax, LazyMotion } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addMonthsTo, MonthPicker, monthDays } from "./MonthPicker.js";

afterEach(cleanup);

const draw = (props: Partial<Parameters<typeof MonthPicker>[0]> = {}): ReturnType<typeof vi.fn> => {
  const onPick = vi.fn();
  render(
    <LazyMotion features={domMax}>
      <MonthPicker value="2026-12-16" today="2026-12-17" onPick={onPick} {...props} />
    </LazyMotion>,
  );
  return onPick;
};
const day = (d: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[data-day="${d}"]`)!;

describe("the days a month is drawn with", () => {
  it("are six weeks from the Monday on or before its first", () => {
    const days = monthDays("2026-12");
    expect([days.length, days[0], days[41]]).toEqual([42, "2026-11-30", "2027-01-10"]);
    expect(monthDays("2027-02")[0]).toBe("2027-02-01");
  });

  it("moves by a month, kept to the shorter month's last day", () => {
    expect(addMonthsTo("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsTo("2026-12-16", 1)).toBe("2027-01-16");
    expect(addMonthsTo("2026-03-31", -1)).toBe("2026-02-28");
  });
});

describe("MonthPicker", () => {
  it("raises the day picked, rings today, and picks a day pressed", () => {
    const onPick = draw();
    expect(screen.getByText("December 2026")).toBeTruthy();
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeTruthy();
    const cell = (d: string): Element => day(d).closest('[role="gridcell"]')!;
    expect(day("2026-12-16").hasAttribute("role")).toBe(false);
    expect(cell("2026-12-16").getAttribute("aria-selected")).toBe("true");
    expect(cell("2026-12-15").getAttribute("aria-selected")).toBe("false");
    expect(day("2026-12-17").getAttribute("aria-current")).toBe("date");
    expect(day("2026-11-30").className).toContain("is-other");
    fireEvent.click(day("2026-12-22"));
    expect(onPick).toHaveBeenCalledWith("2026-12-22");
  });

  it("keeps one day in the tab order, moving it by the arrows, a month by Page Down", () => {
    const onPick = draw();
    expect([...document.querySelectorAll('[data-day][tabindex="0"]')].map((b) => b.getAttribute("data-day"))).toEqual(["2026-12-16"]);
    day("2026-12-16").focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(day("2026-12-23"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(day("2026-12-27"));
    fireEvent.keyDown(document.activeElement!, { key: "PageDown" });
    expect(screen.getByText("January 2027")).toBeTruthy();
    expect(document.activeElement).toBe(day("2027-01-27"));
    expect(onPick).not.toHaveBeenCalled();
  });

  it("turns the month by its arrows, and offers no day outside its bounds", () => {
    draw({ min: "2026-12-10", max: "2027-01-05" });
    expect(day("2026-12-09").disabled).toBe(true);
    expect(day("2026-12-10").disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Previous month" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("January 2027")).toBeTruthy();
    expect(day("2027-01-06").disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Next month" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves back by the arrows, to the week's start by Home, a month back by Page Up, and keeps inside its bounds", () => {
    draw({ min: "2026-11-20", max: "2027-01-05" });
    day("2026-12-16").focus();
    const key = (k: string): void => void fireEvent.keyDown(document.activeElement!, { key: k });
    key("ArrowLeft");
    expect(document.activeElement).toBe(day("2026-12-15"));
    key("ArrowUp");
    expect(document.activeElement).toBe(day("2026-12-08"));
    key("Home");
    expect(document.activeElement).toBe(day("2026-12-07"));
    key("PageUp");
    expect(screen.getByText("November 2026")).toBeTruthy();
    expect(document.activeElement).toBe(day("2026-11-20"));
    key("ArrowLeft");
    expect(document.activeElement).toBe(day("2026-11-20"));
  });

  it("puts its tab stop on a day that can be picked, and follows a day picked elsewhere", () => {
    const onPick = vi.fn();
    const at = (value: string): ReactElement => (
      <LazyMotion features={domMax}>
        <MonthPicker value={value} today="2026-12-17" min="2026-12-10" onPick={onPick} />
      </LazyMotion>
    );
    const { rerender } = render(at("2026-11-02"));
    expect(document.querySelector('[data-day][tabindex="0"]')?.getAttribute("data-day")).toBe("2026-12-10");
    rerender(at("2027-02-14"));
    expect(screen.getByText("February 2027")).toBeTruthy();
    expect(document.querySelector('[data-day][tabindex="0"]')?.getAttribute("data-day")).toBe("2027-02-14");
  });
});
