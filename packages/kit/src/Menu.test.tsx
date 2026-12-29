// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { domMax, LazyMotion } from "motion/react";
import { useRef, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeskMenus, Menu, menuPlace, type MenuProps } from "./Menu.js";

afterEach(cleanup);

function Opener({ onRename }: { onRename: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" ref={button} data-open={open} onClick={() => setOpen((v) => !v)}>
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

  it("stays while something it does not hang by scrolls, and shuts when what it hangs by moves", () => {
    render(
      <>
        <div data-testid="list">
          <Opener onRename={vi.fn()} />
        </div>
        <div data-testid="thread" />
      </>,
    );
    const opener = screen.getByRole("button", { name: "More" });
    fireEvent.click(opener);
    fireEvent.scroll(screen.getByTestId("thread"));
    expect(opener.dataset["open"]).toBe("true");
    fireEvent.scroll(screen.getByTestId("list"));
    expect(opener.dataset["open"]).toBe("false");
    fireEvent.click(opener);
    fireEvent.scroll(document);
    expect(opener.dataset["open"]).toBe("false");
  });

  it("shuts at a point on any scroll: what was under it is not known", () => {
    const onClose = vi.fn();
    render(
      <>
        <div data-testid="thread" />
        <Menu open onClose={onClose} at={{ x: 5, y: 5 }} label="Chat" items={[{ label: "Rename", act: () => undefined }]} />
      </>,
    );
    fireEvent.scroll(screen.getByTestId("thread"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shuts as a row is chosen, then does what the row says", () => {
    const onRename = vi.fn();
    render(<Opener onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledOnce();
  });

  it("takes the second click of two on what opened it, however slow, for no choice, and the first of its own for one", () => {
    const onRename = vi.fn();
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    render(<Opener onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }), { detail: 1 });
    const row = screen.getByRole("menuitem", { name: "Rename" });
    const press = (detail: number): void => {
      fireEvent.pointerDown(row, { pointerType: "mouse", isPrimary: true });
      fireEvent.pointerUp(row, { pointerType: "mouse", isPrimary: true });
      fireEvent.click(row, { detail });
    };
    clock.mockReturnValue(1_800);
    press(2);
    expect(onRename).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    press(1);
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

  /** A pointer event as a browser sends it, to the window or on a row (from where it reaches the window too). */
  const press = (type: "pointerdown" | "pointerup", pointerId: number, on: EventTarget = window, isPrimary = false): void => {
    on.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId, isPrimary, pointerType: "touch" }));
  };
  /** A whole tap on a row: down, up, and the click that follows. */
  const tap = (row: HTMLElement, pointerId: number, isPrimary = false): void => {
    press("pointerdown", pointerId, row, isPrimary);
    press("pointerup", pointerId, row);
    fireEvent.click(row, { detail: 1 });
  };

  it("opened under a finger, takes no choice until every finger that was down has lifted", () => {
    const picked = vi.fn();
    press("pointerdown", 1);
    press("pointerdown", 2);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    const row = screen.getByRole("menuitem", { name: "Open" });
    // Another finger's tap on a row while the first holds is not a choice, and is not let through to what is under the menu.
    const under = vi.fn();
    document.body.addEventListener("click", under);
    tap(row, 5);
    expect(picked).not.toHaveBeenCalled();
    expect(under).not.toHaveBeenCalled();
    // A second finger's lift is not the first's.
    press("pointerup", 2);
    tap(row, 6);
    expect(picked).not.toHaveBeenCalled();
    press("pointerup", 1);
    tap(row, 7);
    expect(picked).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("click", under);
  });

  it("takes the opening press's own click for no choice, however late it comes, and a tap at once after the lift for one", () => {
    const picked = vi.fn();
    press("pointerdown", 3);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    press("pointerup", 3);
    const row = screen.getByRole("menuitem", { name: "Open" });
    fireEvent.click(row, { detail: 1 });
    expect(picked).not.toHaveBeenCalled();
    // No wait after the lift: the very next press begun on the menu chooses, and its click goes nowhere else.
    tap(row, 4);
    expect(picked).toHaveBeenCalledTimes(1);
    // One press, one choice: a click with no press of its own after it is not another.
    fireEvent.click(row, { detail: 1 });
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a lift it never heard: the same pointer pressing the menu, or a first finger coming down, ends it", () => {
    const picked = vi.fn();
    // A mouse's right button opens it and its lift is lost (a native menu took it): its next press, on a row, chooses.
    press("pointerdown", 1);
    const { unmount } = render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    tap(screen.getByRole("menuitem", { name: "Open" }), 1);
    expect(picked).toHaveBeenCalledTimes(1);
    unmount();
    // A finger whose lift was lost is forgotten when a first finger comes down again.
    press("pointerdown", 8);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    tap(screen.getByRole("menuitem", { name: "Open" }), 9, true);
    expect(picked).toHaveBeenCalledTimes(2);
    press("pointerup", 9);
  });

  it("has the focus again once the opening finger lifts, for a keyboard's arrows and Escape", () => {
    vi.useFakeTimers();
    press("pointerdown", 11);
    render(
      <>
        <button type="button">A row</button>
        <Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: () => undefined }]} />
      </>,
    );
    // The lift moves the focus to the row that was under the finger.
    screen.getByRole("button", { name: "A row" }).focus();
    act(() => {
      press("pointerup", 11);
      vi.runAllTimers();
    });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
    vi.useRealTimers();
  });

  it("forgets a lift lost by another kind of pointer when a first pointer presses a row", () => {
    const picked = vi.fn();
    // A mouse's lift is lost, the menu is opened at a point, and a finger taps a row: the mouse is not waited for.
    window.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1, isPrimary: true, pointerType: "mouse" }));
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: picked }]} />);
    tap(screen.getByRole("menuitem", { name: "Open" }), 31, true);
    expect(picked).toHaveBeenCalledTimes(1);
    window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
  });

  it("takes a click no pointer made, and on a menu hung from a button a pointer's only after its press on the menu", () => {
    const picked = vi.fn();
    render(<Opener onRename={picked} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    // Assistive tech clicks with a detail and no pointer events: nothing pressed or lifted since the menu opened.
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }), { detail: 1 });
    expect(picked).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const row = screen.getByRole("menuitem", { name: "Rename" });
    // A pointer is about: its click with no press on the menu is some other press's, and one after its own press is a choice.
    press("pointerdown", 41);
    press("pointerup", 41);
    fireEvent.click(row, { detail: 1 });
    expect(picked).toHaveBeenCalledTimes(1);
    tap(row, 42, true);
    expect(picked).toHaveBeenCalledTimes(2);
  });

  it("swallows the click of a finger that lifted before the menu it held open was drawn", () => {
    const picked = vi.fn();
    press("pointerdown", 51, window, true);
    press("pointerup", 51);
    render(<Menu open onClose={() => undefined} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Dismiss", act: picked }]} />);
    const row = screen.getByRole("menuitem", { name: "Dismiss" });
    row.dispatchEvent(Object.assign(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }), { pointerType: "touch" }));
    expect(picked).not.toHaveBeenCalled();
    tap(row, 52, true);
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("leaves the focus where a choice put it: the lift of the tap that chooses does not pull it back into the closing menu", () => {
    vi.useFakeTimers();
    /** A menu held open at a point as a long press holds it, one verb of which focuses a field (an inline Rename). */
    function Held(): ReactElement {
      const [open, setOpen] = useState(true);
      const field = useRef<HTMLInputElement>(null);
      return (
        <LazyMotion features={domMax}>
          <input ref={field} aria-label="Name" defaultValue="notes.md" />
          <Menu open={open} onClose={() => setOpen(false)} label="More" at={{ x: 10, y: 10 }} items={[{ label: "Open", act: () => undefined }, { label: "Rename", act: () => field.current?.focus() }]} />
        </LazyMotion>
      );
    }
    press("pointerdown", 21);
    render(<Held />);
    act(() => {
      press("pointerup", 21);
      vi.advanceTimersByTime(200);
    });
    const field = screen.getByRole("textbox", { name: "Name" });
    act(() => tap(screen.getByRole("menuitem", { name: "Rename" }), 22, true));
    expect(document.activeElement).toBe(field);
    // The menu's leaving takes longer than the wait after a lift: while it is still drawn, and once it is gone, the field keeps the focus.
    act(() => void vi.advanceTimersByTime(160));
    expect(document.activeElement).toBe(field);
    act(() => void vi.advanceTimersByTime(1000));
    expect(document.activeElement).toBe(field);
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

describe("the menu on a phone", () => {
  const phone = (): void => void vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  afterEach(() => vi.unstubAllGlobals());
  const draw = (props: Partial<MenuProps> = {}, desk = false): ReturnType<typeof vi.fn> => {
    phone();
    const onClose = vi.fn();
    render(
      <LazyMotion features={domMax}>
        <DeskMenus.Provider value={desk}>
          <Menu open onClose={onClose} label="Actions for Bread" items={[{ label: "Open", act: () => undefined }]} {...props} />
        </DeskMenus.Provider>
      </LazyMotion>,
    );
    return onClose;
  };

  it("is a sheet headed by what it is for, and a press on the dimmed page shuts it", () => {
    const onClose = draw({ about: { name: "Bread", note: "12:38" } });
    const menu = screen.getByRole("menu", { name: "Actions for Bread" });
    expect(menu.classList.contains("kos-menu--sheet")).toBe(true);
    expect(menu.querySelector(".kos-menu-about")!.textContent).toBe("Bread12:38");
    fireEvent.click(document.querySelector(".kos-menu-dim")!);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("lights no row as a finger opens it, and the arrows go in from there", () => {
    fireEvent.pointerDown(document.body);
    draw();
    const menu = screen.getByRole("menu");
    expect(document.activeElement).toBe(menu);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
  });

  it("goes back by Escape where it took another's place, and does not shut", () => {
    const onBack = vi.fn();
    const onClose = draw({ about: { name: "Mode and model", onBack } });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(onBack).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays a card where it is asked to, and on a desk's surface as narrow as a phone", () => {
    draw({ card: true });
    expect(screen.getByRole("menu").classList.contains("kos-menu--sheet")).toBe(false);
    cleanup();
    draw({}, true);
    expect(screen.getByRole("menu").classList.contains("kos-menu--sheet")).toBe(false);
  });
});
