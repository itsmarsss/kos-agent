// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarItem } from "@kos/shared/calendar";

import { MoveDialog, type PendingMove } from "./MoveDialog.js";

const standup: CalendarItem = { id: "local:evt_000000000002@2026-12-03", source: "local", kind: "event", title: "Standup", start: "2026-12-03T14:30:00Z", end: "2026-12-03T14:45:00Z", allDay: false, trust: "owner", editable: true, eventId: "evt_000000000002", occurrence: "2026-12-03", recurrence: "FREQ=DAILY" };
const pending: PendingMove = { item: standup, mode: "move", was: { allDay: false, startDay: "2026-12-03", startMin: 570, endDay: "2026-12-03", endMin: 585 }, now: { allDay: false, startDay: "2026-12-04", startMin: 600, endDay: "2026-12-04", endMin: 615 } };

afterEach(cleanup);

describe("a drag's confirmation", () => {
  it("moves this one on Enter from the dialog, but leaves Enter on a focused button to that button", () => {
    const onMove = vi.fn();
    const onCancel = vi.fn();
    render(
      <LazyMotion features={domMax}>
        <MoveDialog pending={pending} zone="America/Toronto" onMove={onMove} onCancel={onCancel} />
      </LazyMotion>,
    );
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const all = screen.getByRole("button", { name: "All of them" });
    // Enter on Cancel is Cancel's, not Move: nothing moved, and the button's own press not taken from it.
    expect(fireEvent.keyDown(cancel, { key: "Enter" })).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(all, { key: "Enter" })).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(all);
    expect(onMove).toHaveBeenLastCalledWith("all");
    // From the dialog itself, Enter is This one.
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onMove).toHaveBeenLastCalledWith("this");
  });
});
