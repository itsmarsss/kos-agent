// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Menu, menuPlace } from "./Menu.js";

afterEach(cleanup);

function Opener({ onRename }: { onRename: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" ref={button} onClick={() => setOpen((v) => !v)}>
        More
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={button}
        label="More"
        items={[
          { label: "Rename", act: onRename },
          { label: "Off", act: () => undefined, disabled: true },
          { label: "Delete", act: () => undefined, danger: true, divided: true },
        ]}
      />
    </>
  );
}

describe("the one menu", () => {
  it("takes the focus as it opens, walks its rows by the arrows, and gives the focus back on Escape", () => {
    render(<Opener onRename={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "More" });
    fireEvent.click(opener);
    const rename = screen.getByRole("menuitem", { name: "Rename" });
    expect(document.activeElement).toBe(rename);
    fireEvent.keyDown(rename, { key: "ArrowDown" });
    // A row that cannot be chosen is passed over.
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Delete" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rename);
    fireEvent.keyDown(rename, { key: "Escape" });
    expect(document.activeElement).toBe(opener);
  });

  it("shuts as a row is chosen, then does what the row says", () => {
    const onRename = vi.fn();
    render(<Opener onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledOnce();
  });

  it("says a choice of a set as a radio and a layer on or off on its own as a checkbox, each ticked while on", () => {
    render(
      <Menu
        open
        onClose={() => undefined}
        label="More"
        items={[
          { label: "Week", act: () => undefined, checked: true },
          { label: "School", act: () => undefined, checked: false, toggle: true, divided: true },
        ]}
      />,
    );
    expect(screen.getByRole("menuitemradio", { name: "Week" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemcheckbox", { name: "School" }).getAttribute("aria-checked")).toBe("false");
  });

  it("stays open as a layer is ticked, so the next can be, and shuts on a choice of a set", () => {
    const onClose = vi.fn();
    const school = vi.fn();
    render(
      <Menu
        open
        onClose={onClose}
        label="More"
        items={[
          { label: "Week", act: () => undefined, checked: true },
          { label: "School", act: school, checked: true, toggle: true },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "School" }));
    expect(school).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Week" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps rows that share a label apart by their ids", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const picked = vi.fn();
    render(
      <Menu
        open
        onClose={() => undefined}
        label="More"
        items={[
          { id: "acc_1", label: "Google", act: () => picked("acc_1"), checked: true, toggle: true },
          { id: "acc_2", label: "Google", act: () => picked("acc_2"), checked: false, toggle: true },
          { label: "Tasks", act: () => picked("task") },
          { label: "Tasks", act: () => picked("other") },
        ]}
      />,
    );
    const rows = [...document.querySelectorAll<HTMLElement>(".kos-menu-row")];
    expect(rows).toHaveLength(4);
    fireEvent.click(rows[1]!);
    expect(picked).toHaveBeenCalledWith("acc_2");
    expect(errors.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  const press = (type: "pointerdown" | "pointerup", pointerId: number): void => {
    window.dispatchEvent(Object.assign(new Event(type), { pointerId }));
  };
  const waits = (): boolean => document.querySelector(".kos-menu")!.classList.contains("is-waiting");

  it("opened under a finger, takes no press until every finger has lifted", () => {
    vi.useFakeTimers();
    press("pointerdown", 1);
    press("pointerdown", 2);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: () => undefined }]} />);
    expect(waits()).toBe(true);
    // A second finger's lift is not the first's.
    act(() => {
      press("pointerup", 2);
      vi.runAllTimers();
    });
    expect(waits()).toBe(true);
    act(() => {
      press("pointerup", 1);
      vi.runAllTimers();
    });
    expect(waits()).toBe(false);
    vi.useRealTimers();
  });

  it("takes the opening press's own click for no choice, however late it comes, and the next press's for one", () => {
    const picked = vi.fn();
    press("pointerdown", 3);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    press("pointerup", 3);
    const row = screen.getByRole("menuitem", { name: "Open" });
    fireEvent.click(row, { detail: 1 });
    expect(picked).not.toHaveBeenCalled();
    press("pointerdown", 4);
    press("pointerup", 4);
    fireEvent.click(row, { detail: 1 });
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a lift that came before it could listen", () => {
    vi.useFakeTimers();
    /** Lifts the finger after the menu's first draw and before its listener is on. */
    function Lifter(): null {
      useLayoutEffect(() => press("pointerup", 7), []);
      return null;
    }
    press("pointerdown", 7);
    render(
      <>
        <Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: () => undefined }]} />
        <Lifter />
      </>,
    );
    act(() => void vi.runAllTimers());
    expect(waits()).toBe(false);
    vi.useRealTimers();
  });

  it("hangs under what opened it, and above it when there is no room below", () => {
    Object.assign(window, { innerWidth: 1000, innerHeight: 800 });
    const anchor = { top: 100, bottom: 130, left: 600, right: 640, width: 40, height: 30 } as DOMRect;
    expect(menuPlace({ width: 200, height: 150 }, anchor, undefined, "below", "end")).toEqual({ left: 440, top: 136, origin: "top right" });
    const low = { ...anchor, top: 700, bottom: 730 } as DOMRect;
    expect(menuPlace({ width: 200, height: 150 }, low, undefined, "below", "end").top).toBe(544);
    // At a point near the right edge, kept inside the window.
    expect(menuPlace({ width: 200, height: 150 }, null, { x: 950, y: 50 }, "below", "start").left).toBe(792);
  });
});
