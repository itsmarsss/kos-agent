// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { useRef, useState, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DetailPane, ListLayout, PaneSection, type PaneMode } from "./DetailPane.js";
import { BulkBar, ChipBar, FilterBar, Row, RowFold, RowGroup, RowsLoading, useChoice } from "./List.js";
import { useListKeys } from "./useListKeys.js";
import { When } from "./When.js";

beforeAll(() => {
  window.matchMedia ??= (() => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

const press = (key: string, init: KeyboardEventInit = {}, target: Element | Document = document.body): void => {
  fireEvent.keyDown(target, { key, ...init });
};

/** At a desk's width: this file's windows are a phone's unless said. */
const atDesk = (): void => {
  beforeEach(() => void vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })));
  afterEach(() => void vi.unstubAllGlobals());
};

describe("Row", () => {
  atDesk();
  it("draws its title over its meta joined by dots, and its status and time at the right", () => {
    const { container } = render(
      <ul>
        <Row id="recap" title="Recap" meta={["Writes a recap", null, "Every day"]} status={<span className="st">Working</span>} time="now" />
      </ul>,
    );
    expect(container.querySelector(".list-row")?.classList.contains("list-row--two")).toBe(true);
    expect([...container.querySelectorAll(".list-row-bit")].map((b) => b.textContent)).toEqual(["Writes a recap", "Every day"]);
    // The time is said once, in the trail, where a reader finds it at any width.
    expect(container.querySelectorAll(".list-row-time")).toHaveLength(1);
    expect(container.querySelector(".list-row-trail .list-row-time")?.textContent).toBe("now");
    expect(container.querySelector(".list-row-trail .st")?.textContent).toBe("Working");
    expect(container.querySelector(".list-row-time")?.textContent).toBe("now");
  });

  it("is one line without meta, and the size it is given otherwise", () => {
    const { container, rerender } = render(<ul><Row id="a" title="A" /></ul>);
    expect(container.querySelector(".list-row--one")).not.toBeNull();
    rerender(<ul><Row id="a" title="A" size="compact" meta={["hidden"]} /></ul>);
    expect(container.querySelector(".list-row--compact")).not.toBeNull();
    expect(container.querySelector(".list-row-meta")).toBeNull();
  });

  it("opens on a press, says it is open, and is the one tab stop when current", () => {
    const onOpen = vi.fn();
    render(<ul><Row id="recap" title="Recap" open current onOpen={onOpen} /></ul>);
    const main = screen.getByRole("button", { name: "Recap" });
    expect(main.getAttribute("aria-current")).toBe("true");
    expect(main.tabIndex).toBe(0);
    fireEvent.click(main);
    expect(onOpen).toHaveBeenCalledWith("recap");
  });

  it("gives its words and trail to a form while edited in place, keeping its lead", () => {
    const { container } = render(
      <ul>
        <Row id="c" title="Open 8 to 2" lead={<i className="lead-mark" />} time="Dec 2" onOpen={() => undefined} edit={<input aria-label="The claim" defaultValue="Open 8 to 2" />} />
      </ul>,
    );
    const row = container.querySelector(".list-row")!;
    expect(row.classList.contains("is-editing")).toBe(true);
    expect(row.querySelector(".lead-mark")).not.toBeNull();
    expect(screen.getByRole("textbox", { name: "The claim" })).toBeTruthy();
    expect(row.querySelector("[data-row-main], .list-row-trail")).toBeNull();
  });

  it("is no button when nothing opens it", () => {
    render(<ul><Row id="r" title="Done" /></ul>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("chooses from its lead, Shift extending, and draws the lead as a ticked box once chosen", () => {
    const onChoose = vi.fn();
    const { container, rerender } = render(<ul><Row id="recap" title="Recap" lead={<i className="face" />} onChoose={onChoose} /></ul>);
    const box = screen.getByRole("checkbox", { name: "Choose Recap" });
    expect(box.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(box, { shiftKey: true });
    expect(onChoose).toHaveBeenCalledWith("recap", true);
    rerender(<ul><Row id="recap" title="Recap" lead={<i className="face" />} chosen onChoose={onChoose} /></ul>);
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector(".list-row-box")).not.toBeNull();
    expect(container.querySelector(".face")).toBeNull();
  });

  it("is a tab stop of its own outside a keyed list, says it is chosen, and tells the list when it takes the focus", () => {
    const onFocus = vi.fn();
    const { rerender } = render(<ul><Row id="own" title="Its own chat" onOpen={() => undefined} onFocus={onFocus} /></ul>);
    const main = screen.getByRole("button", { name: "Its own chat" });
    expect(main.tabIndex).toBe(0);
    fireEvent.focus(main);
    expect(onFocus).toHaveBeenCalledWith("own");
    rerender(<ul><Row id="own" title="Its own chat" current={false} chosen onOpen={() => undefined} onChoose={() => undefined} /></ul>);
    expect(main.tabIndex).toBe(-1);
    expect(main.getAttribute("aria-label")).toBe("Its own chat, chosen");
  });

  it("chooses rather than opens on a Cmd or Ctrl press, and extends on a Shift one", () => {
    const onOpen = vi.fn();
    const onChoose = vi.fn();
    render(<ul><Row id="recap" title="Recap" onOpen={onOpen} onChoose={onChoose} /></ul>);
    const main = screen.getByRole("button", { name: "Recap" });
    fireEvent.click(main, { metaKey: true });
    fireEvent.click(main, { ctrlKey: true });
    fireEvent.click(main, { shiftKey: true });
    expect(onChoose.mock.calls).toEqual([["recap", false], ["recap", false], ["recap", true]]);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(main);
    expect(onOpen).toHaveBeenCalledWith("recap");
  });

  it("keeps its actions in the time's box, so they take its place without moving the row", () => {
    const { container } = render(<ul><Row id="a" title="A" time="2d" actions={<button type="button">Run</button>} /></ul>);
    const end = container.querySelector(".list-row-end")!;
    expect(end.querySelector(".list-row-time")?.textContent).toBe("2d");
    expect(end.querySelector(".list-row-acts button")?.textContent).toBe("Run");
  });
});

describe("a row held by a finger", () => {
  it("opens its menu rather than choosing when it has both, and offers More to a keyboard", () => {
    vi.useFakeTimers();
    try {
      const onHold = vi.fn();
      const onChoose = vi.fn();
      const { container } = render(<ul><Row id="a" title="A" label="Alpha" onOpen={() => undefined} onHold={onHold} onChoose={onChoose} held /></ul>);
      const main = container.querySelector("[data-row-main]")!;
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 5, clientY: 6 });
      act(() => void vi.advanceTimersByTime(600));
      expect(onHold).toHaveBeenCalledWith("a", { x: 5, y: 6 });
      expect(onChoose).not.toHaveBeenCalled();
      expect(container.querySelector(".list-row")?.classList.contains("is-held")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers its menu to a keyboard and a screen reader as More", () => {
    const onHold = vi.fn();
    const { container } = render(<ul><Row id="a" title="A" label="Alpha" onOpen={() => undefined} onHold={onHold} /></ul>);
    const more = container.querySelector<HTMLButtonElement>(".list-row-more")!;
    expect(more.getAttribute("aria-label")).toBe("More for Alpha");
    fireEvent.click(more);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it("tells the list where, for its menu, when it does not choose; a mouse or a finger that moved off does not", () => {
    vi.useFakeTimers();
    try {
      const onHold = vi.fn();
      const onOpen = vi.fn();
      const { container } = render(<ul><Row id="a" title="A" onOpen={onOpen} onHold={onHold} /></ul>);
      const main = container.querySelector("[data-row-main]")!;
      fireEvent.pointerDown(main, { pointerType: "mouse", clientX: 30, clientY: 40 });
      act(() => void vi.advanceTimersByTime(600));
      expect(onHold).not.toHaveBeenCalled();
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 30, clientY: 40 });
      fireEvent.pointerMove(main, { pointerType: "touch", clientX: 30, clientY: 80 });
      act(() => void vi.advanceTimersByTime(600));
      expect(onHold).not.toHaveBeenCalled();
      fireEvent.pointerDown(main, { pointerType: "touch", clientX: 30, clientY: 40 });
      act(() => void vi.advanceTimersByTime(600));
      expect(onHold).toHaveBeenCalledWith("a", { x: 30, y: 40 });
      // The press that held it opens nothing.
      fireEvent.pointerUp(main, { pointerType: "touch" });
      fireEvent.click(main);
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Row's standing action", () => {
  atDesk();
  it("is the trail's last, after the time, and there without a pointer over the row", () => {
    const { container } = render(<ul><Row id="a" title="A" meta={["why"]} time="2d" action={<button type="button">Fix</button>} /></ul>);
    const trail = container.querySelector(".list-row-trail")!;
    expect([...trail.children].map((e) => e.className)).toEqual(["list-row-end", "list-row-action"]);
    expect(trail.querySelector(".list-row-action button")?.textContent).toBe("Fix");
    expect(trail.querySelector(".list-row-acts")).toBeNull();
  });
});

describe("Row on a phone", () => {
  beforeEach(() => void vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })));
  afterEach(() => void vi.unstubAllGlobals());
  const lines = (c: HTMLElement) => [...c.querySelectorAll(".list-row-line")].map((l) => [...l.children].map((e) => e.textContent));

  it("ends the title's line with the time and the line under it with the state, and keeps nothing at its end", () => {
    const { container } = render(<Row id="a" title="Pay on portal.example.com" meta={["Price watch asks"]} status={<span>25m left</span>} time="4m ago" actions={<button type="button">x</button>} onOpen={() => undefined} />);
    expect(lines(container)).toEqual([["Pay on portal.example.com", "4m ago"], ["Price watch asks", "25m left"]]);
    expect(container.querySelector(".list-row-trail")!.childElementCount).toBe(0);
  });

  it("leaves out what a row has not, and keeps a row of one line one whatever it has to say", () => {
    expect(lines(render(<Row id="a" title="A" meta={["b"]} time="" />).container)).toEqual([["A"], ["b"]]);
    const both = render(<Row id="b" title="A" status={<i>On</i>} time="1h" />).container;
    expect([lines(both), both.querySelector(".list-row-trail")!.textContent]).toEqual([[], "On1h"]);
    const one = render(<Row id="c" title="A" time="1h" />).container;
    expect([lines(one), one.querySelector(".list-row-trail")!.textContent]).toEqual([[], "1h"]);
  });

  it("says the time and the state of a row whose name is given it", () => {
    render(<Row id="a" title="A" label="A, Failing" meta={["b"]} status={<i>Failed</i>} time="1h" onOpen={() => undefined} />);
    const row = screen.getByRole("button", { name: "A, Failing" });
    expect(row.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent)).toEqual(["1h", "Failed"]);
    render(<Row id="b" size="one" title="B" label="B, Failing" status={<i>Failed</i>} time="1h" onOpen={() => undefined} />);
    expect(document.getElementById(screen.getByRole("button", { name: "B, Failing" }).getAttribute("aria-describedby")!)?.textContent).toBe("Failed1h");
  });

  it("keeps a row's one action at its end, or in its menu where it has one", () => {
    const fix = <button type="button">Fix</button>;
    expect(render(<Row id="a" title="A" meta={["b"]} action={fix} />).container.querySelector(".list-row-trail")!.textContent).toBe("Fix");
    expect(render(<Row id="b" title="A" meta={["b"]} action={fix} onHold={() => undefined} />).container.querySelector(".list-row-trail")!.textContent).toBe("");
  });
});

describe("RowGroup", () => {
  it("is a named list under its group head, or a bare list in a pane", () => {
    const { container, rerender } = render(
      <RowGroup title="Yours" count={2}>
        <Row id="a" title="A" />
        <Row id="b" title="B" />
      </RowGroup>,
    );
    expect(container.querySelector(".group-head")?.textContent).toBe("Yours2");
    expect(within(screen.getByRole("list", { name: "Yours" })).getAllByRole("listitem")).toHaveLength(2);
    rerender(
      <RowGroup bare label="Last runs">
        <Row id="a" title="A" />
      </RowGroup>,
    );
    expect(container.querySelector(".group-head")).toBeNull();
    expect(screen.getByRole("list", { name: "Last runs" }).classList.contains("list-rows--bare")).toBe(true);
  });

  it("says it holds nothing as a row of its list, at the size its rows have", () => {
    const { rerender } = render(<RowGroup title="Schedules" empty="None yet" />);
    const line = (): Element => within(screen.getByRole("list")).getByText("None yet");
    expect([...line().classList]).toEqual(["list-row", "list-row--one", "list-row--empty"]);
    rerender(<RowGroup bare label="Tables" empty="None yet" />);
    expect(line().classList.contains("list-row--compact")).toBe(true);
    rerender(<RowGroup bare label="Tables" empty={false} />);
    expect(screen.queryByText("None yet")).toBeNull();
  });
});

describe("Row on touch", () => {
  const touchDown = (el: Element): void => void fireEvent.pointerDown(el, { pointerType: "touch", clientX: 10, clientY: 10 });

  it("chooses on a long press, and the press that ends it opens nothing", () => {
    vi.useFakeTimers();
    try {
      const onOpen = vi.fn();
      const onChoose = vi.fn();
      const { container } = render(<ul><Row id="recap" title="Recap" lead={<i />} onOpen={onOpen} onChoose={onChoose} /></ul>);
      const main = container.querySelector("[data-row-main]")!;
      touchDown(main);
      act(() => void vi.advanceTimersByTime(600));
      expect(onChoose).toHaveBeenCalledWith("recap", false);
      fireEvent.pointerUp(main, { pointerType: "touch" });
      fireEvent.click(main);
      expect(onOpen).not.toHaveBeenCalled();
      // A finger that moves off (a scroll) chooses nothing.
      touchDown(main);
      fireEvent.pointerMove(main, { pointerType: "touch", clientX: 10, clientY: 40 });
      act(() => void vi.advanceTimersByTime(600));
      expect(onChoose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the next tap through after a long press whose release brought no click", () => {
    vi.useFakeTimers();
    try {
      const onOpen = vi.fn();
      const onChoose = vi.fn();
      const draw = (choosing: boolean): ReactElement => <ul><Row id="recap" title="Recap" lead={<i />} onOpen={onOpen} onChoose={onChoose} choosing={choosing} /></ul>;
      const { container, rerender } = render(draw(false));
      const main = container.querySelector("[data-row-main]")!;
      touchDown(main);
      act(() => void vi.advanceTimersByTime(600));
      expect(onChoose).toHaveBeenCalledTimes(1);
      // The list is choosing now, and no click came after the long press: the next tap is a tap, and chooses.
      rerender(draw(true));
      fireEvent.pointerUp(main, { pointerType: "touch" });
      touchDown(main);
      fireEvent.pointerUp(main, { pointerType: "touch" });
      fireEvent.click(main);
      expect(onChoose).toHaveBeenCalledTimes(2);
      expect(onOpen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens from a finger's tap on its lead, and chooses from a finger's tap while the list is choosing; a mouse's click still opens", () => {
    const onOpen = vi.fn();
    const onChoose = vi.fn();
    const draw = (choosing: boolean): ReactElement => <ul><Row id="recap" title="Recap" lead={<i />} onOpen={onOpen} onChoose={onChoose} choosing={choosing} /></ul>;
    const { container, rerender } = render(draw(false));
    const lead = container.querySelector(".list-row-lead")!;
    fireEvent.pointerDown(lead, { pointerType: "touch" });
    fireEvent.click(lead);
    expect(onOpen).toHaveBeenCalledWith("recap");
    fireEvent.pointerDown(lead, { pointerType: "mouse" });
    fireEvent.click(lead);
    expect(onChoose).toHaveBeenCalledTimes(1);
    rerender(draw(true));
    const main = container.querySelector("[data-row-main]")!;
    fireEvent.pointerDown(lead, { pointerType: "touch" });
    fireEvent.click(lead);
    fireEvent.pointerDown(main, { pointerType: "touch" });
    fireEvent.click(main);
    expect(onChoose).toHaveBeenCalledTimes(3);
    expect(onOpen).toHaveBeenCalledOnce();
    fireEvent.pointerDown(main, { pointerType: "mouse" });
    fireEvent.click(main);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});

describe("RowFold", () => {
  it("holds the room of the rows being read, so nothing moves when they come", () => {
    const { container, rerender } = render(<ul><RowFold id="r1-steps" label="Reading the steps" reading={3} /></ul>);
    const list = screen.getByRole("list", { name: "Reading the steps" });
    expect(list.getAttribute("aria-busy")).toBe("true");
    expect(list.querySelectorAll(".list-row--compact[aria-hidden='true']").length).toBe(3);
    const fold = container.querySelector("#r1-steps");
    rerender(<ul><RowFold id="r1-steps" label="Steps"><Row id="s1" title="Read a file" size="compact" /></RowFold></ul>);
    expect(container.querySelector("#r1-steps")).toBe(fold);
    expect(screen.getByRole("list", { name: "Steps" }).getAttribute("aria-busy")).toBeNull();
  });

  it("opens what a row holds from its chevron, which says whether it is open and what it shows", () => {
    const onToggle = vi.fn();
    const draw = (open: boolean): ReactElement => (
      <RowGroup title="Today">
        <Row id="r1" title="Weekend menu" onOpen={() => undefined} fold={{ open, controls: "r1-steps", label: "Show the 2 steps", onToggle }} />
        {open && (
          <RowFold id="r1-steps" label="Weekend menu's steps">
            <Row id="s1" title="Read a file" size="compact" />
            <Row id="s2" title="Wrote a file" size="compact" />
          </RowFold>
        )}
        <Row id="r2" title="Invoice check" />
      </RowGroup>
    );
    const { rerender } = render(draw(false));
    const chevron = screen.getByRole("button", { name: "Show the 2 steps" });
    expect(chevron.getAttribute("aria-expanded")).toBe("false");
    expect(chevron.getAttribute("aria-controls")).toBe("r1-steps");
    fireEvent.click(chevron);
    expect(onToggle).toHaveBeenCalledWith("r1");
    rerender(draw(true));
    expect(screen.getByRole("button", { name: "Show the 2 steps" }).getAttribute("aria-expanded")).toBe("true");
    const steps = screen.getByRole("list", { name: "Weekend menu's steps" });
    expect(steps.closest("li")?.id).toBe("r1-steps");
    expect(within(steps).getAllByRole("listitem")).toHaveLength(2);
    // The runs stay the group's own rows; the steps are a list inside it.
    expect(within(screen.getByRole("list", { name: "Today" })).getAllByRole("listitem").filter((li) => li.dataset.rowId?.startsWith("r"))).toHaveLength(2);
  });
});

describe("RowsLoading", () => {
  it("is the group's frame with its rows' shapes, busy and hidden from a screen reader row by row", () => {
    const { container } = render(<RowsLoading rows={2} label="Blobs" />);
    const group = screen.getByRole("list", { name: "Blobs" });
    expect(group.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelectorAll(".list-row.list-row--two[aria-hidden='true']")).toHaveLength(2);
  });
});

describe("FilterBar and BulkBar", () => {
  it("holds the chips with their counts and the tail", () => {
    const onChip = vi.fn();
    render(<FilterBar chips={{ options: [["all", "All 4"], ["working", "Working 1"]], value: "all", onChange: onChip, label: "Show" }} tail="4 blobs" />);
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Working 1" }));
    expect(onChip).toHaveBeenCalledWith("working");
    expect(screen.getByText("4 blobs").className).toBe("list-filter-tail");
  });

  it("leads with the sub-pages as links, the one shown marked, a plain press going the app's way and a new tab the browser's", () => {
    const onGo = vi.fn();
    render(
      <FilterBar
        pages={{ label: "Runs", current: "history", onGo, pages: [{ id: "history", label: "History", href: "#/history" }, { id: "crons", label: "Schedules", href: "#/crons" }] }}
        select={<button type="button">Any project</button>}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Runs" });
    expect(within(nav).getByRole("link", { name: "History" }).getAttribute("aria-current")).toBe("page");
    const other = within(nav).getByRole("link", { name: "Schedules" });
    expect(other.getAttribute("aria-current")).toBeNull();
    fireEvent.click(other, { metaKey: true });
    expect(onGo).not.toHaveBeenCalled();
    fireEvent.click(other);
    expect(onGo).toHaveBeenCalledWith("#/crons");
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Any project" })).toBeTruthy();
  });

  it("holds layers each shown or hidden on its own, pressed while shown", () => {
    const onToggle = vi.fn();
    render(
      <FilterBar
        toggles={{
          label: "What is shown",
          onToggle,
          options: [
            { id: "local", label: "KOS", on: true },
            { id: "cron", label: "Runs", on: false, title: "Schedules' runs" },
            { id: "done", label: "Done runs", on: false, disabled: true },
          ],
        }}
      />,
    );
    const group = screen.getByRole("group", { name: "What is shown" });
    const [kos, runs, done] = within(group).getAllByRole("button");
    expect([kos!.getAttribute("aria-pressed"), runs!.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
    expect(runs!.title).toBe("Schedules' runs");
    expect((done as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(runs!);
    fireEvent.click(kos!);
    expect(onToggle.mock.calls).toEqual([["cron"], ["local"]]);
  });

  it("says how many are chosen, holds the verbs and clears", () => {
    const onClear = vi.fn();
    render(
      <BulkBar count={2} noun={{ one: "blob", many: "blobs" }} onClear={onClear}>
        <button type="button">Pause</button>
      </BulkBar>,
    );
    const bar = screen.getByRole("toolbar", { name: "2 blobs chosen" });
    expect(within(bar).getByRole("button", { name: "Pause" })).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Clear the choice" }));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

describe("useChoice", () => {
  it("toggles, extends from the last chosen, chooses all and clears", () => {
    const { result } = renderHook(({ ids }) => useChoice(ids), { initialProps: { ids: ["a", "b", "c", "d"] } });
    act(() => result.current.toggle("b"));
    expect([...result.current.chosen]).toEqual(["b"]);
    act(() => result.current.toggle("d", true));
    expect([...result.current.chosen].sort()).toEqual(["b", "c", "d"]);
    act(() => result.current.toggle("c"));
    expect([...result.current.chosen].sort()).toEqual(["b", "d"]);
    act(() => result.current.all());
    expect(result.current.chosen.size).toBe(4);
    act(() => result.current.clear());
    expect(result.current.chosen.size).toBe(0);
  });

  it("extends from the last chosen, or from where the move began, letting none go", () => {
    const { result } = renderHook(({ ids }) => useChoice(ids), { initialProps: { ids: ["a", "b", "c", "d"] } });
    act(() => result.current.extend("b", "a"));
    expect([...result.current.chosen].sort()).toEqual(["a", "b"]);
    act(() => result.current.extend("d", "c"));
    expect([...result.current.chosen].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("lets go of rows no longer shown for good, not until they show again", () => {
    const { result, rerender } = renderHook(({ ids }) => useChoice(ids), { initialProps: { ids: ["a", "b"] } });
    act(() => result.current.all());
    rerender({ ids: ["a"] });
    rerender({ ids: ["a", "b"] });
    expect([...result.current.chosen]).toEqual(["a"]);
  });

  it("lets go of rows no longer shown", () => {
    const { result, rerender } = renderHook(({ ids }) => useChoice(ids), { initialProps: { ids: ["a", "b"] } });
    act(() => result.current.toggle("a"));
    act(() => result.current.toggle("b"));
    rerender({ ids: ["b"] });
    expect([...result.current.chosen]).toEqual(["b"]);
  });
});

/** A list with the keys wired as a page wires them. */
function Keyed({ onOpen, onPreview, onEdit, verb, extra, letters }: { onOpen?: (id: string) => void; onPreview?: (id: string) => void; onEdit?: (id: string) => void; verb?: (id: string) => void; extra?: ReactElement; letters?: boolean }): ReactElement {
  const ids = ["a", "b", "c"];
  const [current, setCurrent] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const choice = useChoice(ids);
  const list = useRef<HTMLUListElement>(null);
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    onOpen: (id) => {
      setOpen(id);
      onOpen?.(id);
    },
    ...(onPreview ? { onPreview } : {}),
    ...(onEdit ? { onEdit } : {}),
    onChoose: choice.toggle,
    onExtend: choice.extend,
    onChooseAll: choice.all,
    onEscape: () => {
      if (open) {
        setOpen(null);
        return true;
      }
      if (choice.chosen.size) {
        choice.clear();
        return true;
      }
      return false;
    },
    ...(verb ? { verbs: { o: verb, Delete: verb } } : {}),
    ...(letters !== undefined ? { letters } : {}),
  });
  return (
    <>
      <ul ref={list}>
        {ids.map((id) => (
          <Row key={id} id={id} title={id.toUpperCase()} current={id === (current ?? "a")} open={id === open} chosen={choice.chosen.has(id)} onOpen={setOpen} onChoose={choice.toggle} />
        ))}
      </ul>
      <output data-testid="state">{`${current ?? "-"}|${open ?? "-"}|${[...choice.chosen].sort().join(",")}`}</output>
      {extra}
    </>
  );
}

const state = (): string => screen.getByTestId("state").textContent ?? "";

describe("useListKeys", () => {
  it("leaves every letter to a page that takes typing, and keeps the arrows, Enter, Escape and named keys", () => {
    const onEdit = vi.fn();
    const verb = vi.fn();
    render(<Keyed letters={false} onEdit={onEdit} verb={verb} />);
    for (const k of ["j", "k", "x", "e", "o"]) press(k);
    expect(state()).toBe("-|-|");
    expect(onEdit).not.toHaveBeenCalled();
    expect(verb).not.toHaveBeenCalled();
    press("ArrowDown");
    press("ArrowDown");
    expect(state()).toBe("b|-|");
    press("Enter");
    expect(state()).toBe("b|b|");
    press("Delete");
    expect(verb).toHaveBeenCalledWith("b");
    press("Escape");
    expect(state()).toBe("b|-|");
  });

  it("moves with j and k and the arrows, focusing the row, and stops at the ends", () => {
    render(<Keyed />);
    press("j");
    expect(state()).toBe("a|-|");
    expect(document.activeElement?.textContent).toBe("A");
    press("ArrowDown");
    press("j");
    press("j");
    expect(state()).toBe("c|-|");
    press("k");
    press("ArrowUp");
    press("k");
    expect(state()).toBe("a|-|");
  });

  it("marks the row a key moved to, for its ring after a press, and lets the mark go with the focus", () => {
    render(<Keyed />);
    for (const _ of [1, 2, 3]) press("j");
    const added = vi.spyOn(HTMLElement.prototype, "addEventListener");
    press("j");
    press("j");
    // The keys stayed on the last row: its mark has its listener already, not one more a press.
    expect(added.mock.calls.filter(([type]) => type === "blur")).toHaveLength(0);
    added.mockRestore();
    const row = document.activeElement as HTMLElement;
    expect(row.hasAttribute("data-keyed")).toBe(true);
    row.blur();
    expect(row.hasAttribute("data-keyed")).toBe(false);
  });

  it("opens with Enter, previews with Space, and Escape shuts the pane before it clears the choice", () => {
    const onPreview = vi.fn();
    render(<Keyed onPreview={onPreview} />);
    press("j");
    press("j");
    press("Enter", {}, document.activeElement!);
    expect(state()).toBe("b|b|");
    press(" ", {}, document.activeElement!);
    expect(onPreview).toHaveBeenCalledWith("b");
    press("x");
    expect(state()).toBe("b|b|b");
    press("Escape");
    expect(state()).toBe("b|-|b");
    press("Escape");
    expect(state()).toBe("b|-|");
  });

  it("chooses with x, extends with Shift+X, and every row with Cmd+A", () => {
    render(<Keyed />);
    press("j");
    press("x");
    press("j");
    press("j");
    press("X", { shiftKey: true });
    expect(state()).toBe("c|-|a,b,c");
    press("Escape");
    press("a", { metaKey: true });
    expect(state()).toBe("c|-|a,b,c");
  });

  it("takes Cmd+A only from the list or the page's body, never from another control", () => {
    render(<Keyed extra={<button type="button">Elsewhere</button>} />);
    press("a", { metaKey: true }, screen.getByRole("button", { name: "Elsewhere" }));
    expect(state()).toBe("-|-|");
    press("a", { metaKey: true }, screen.getByRole("button", { name: "B" }));
    expect(state()).toBe("-|-|a,b,c");
  });

  it("never fires inside plain-text editable content", () => {
    render(<Keyed extra={<div contentEditable="plaintext-only" data-testid="ed" />} />);
    press("j", {}, screen.getByTestId("ed"));
    expect(state()).toBe("-|-|");
  });

  it("chooses as it moves with Shift+j and Shift+k", () => {
    render(<Keyed />);
    press("j");
    press("J", { shiftKey: true });
    expect(state()).toBe("b|-|a,b");
    press("J", { shiftKey: true });
    expect(state()).toBe("c|-|a,b,c");
  });

  it("edits with e and runs a page's own verb by its letter, or by a named key", () => {
    const onEdit = vi.fn();
    const verb = vi.fn();
    render(<Keyed onEdit={onEdit} verb={verb} />);
    press("j");
    press("e");
    press("o");
    expect(onEdit).toHaveBeenCalledWith("a");
    expect(verb).toHaveBeenCalledWith("a");
    press("Delete");
    expect(verb).toHaveBeenCalledTimes(2);
  });

  it("runs a page's verb once per press, never again for a key held down", () => {
    const verb = vi.fn();
    render(<Keyed verb={verb} />);
    press("j");
    press("o");
    press("o", { repeat: true });
    press("o", { repeat: true });
    expect(verb).toHaveBeenCalledOnce();
  });

  it("never fires while typing, with a modifier held, or for a focused button's own Enter", () => {
    const onOpen = vi.fn();
    render(<Keyed onOpen={onOpen} extra={<><input aria-label="Search" /><button type="button">Run now</button></>} />);
    const field = screen.getByRole("textbox", { name: "Search" });
    press("j", {}, field);
    press("x", {}, field);
    expect(state()).toBe("-|-|");
    press("j", { ctrlKey: true });
    press("j", { altKey: true });
    expect(state()).toBe("-|-|");
    press("j");
    press("Enter", {}, screen.getByRole("button", { name: "Run now" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("leaves a key already taken alone, and does not take one it has no use for", () => {
    render(<Keyed />);
    const taken = new KeyboardEvent("keydown", { key: "j", cancelable: true });
    taken.preventDefault();
    act(() => void window.dispatchEvent(taken));
    expect(state()).toBe("-|-|");
    const unused = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    act(() => void window.dispatchEvent(unused));
    expect(unused.defaultPrevented).toBe(false);
  });
});

function Pane({ mode, onClose = () => undefined }: { mode: PaneMode; onClose?: () => void }): ReactElement {
  return (
    <ListLayout mode={mode} bar={<header className="the-bar">Blobs</header>} filter={<div className="the-filter" />} pane={<DetailPane title="Recap" mark={<i />} sub="Writes a recap" backLabel="Blobs" onClose={onClose} primary={<button type="button">Open its chat</button>} actions={<button type="button">Pause</button>} danger={<button type="button">Delete</button>}><PaneSection label="Now"><p>Working</p></PaneSection></DetailPane>}>
      <ul className="the-list" />
    </ListLayout>
  );
}

describe("a row that is a link, or unread", () => {
  it("opens in the app on a plain press, and leaves any other to the browser", () => {
    const onOpen = vi.fn();
    render(<ul><Row id="c1" title="Weekend menu" href="#/chats/c1" onOpen={onOpen} /></ul>);
    const link = screen.getByRole("link", { name: "Weekend menu" });
    expect(link.getAttribute("href")).toBe("#/chats/c1");
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(onOpen).toHaveBeenCalledWith("c1");
  });

  it("says unread with its name, and draws it before the time on a phone", () => {
    render(<ul><Row id="c1" title="Weekend menu" unread time="6h" onOpen={vi.fn()} /></ul>);
    expect(screen.getByRole("button", { name: "Weekend menu, unread" })).not.toBeNull();
    const time = document.querySelector(".list-row-time")!;
    expect(time.firstElementChild?.className).toBe("unread-dot");
    expect(time.textContent).toBe("6h");
  });
});

describe("ChipBar", () => {
  it("is one choice in one row that scrolls, the chosen chip brought into sight", () => {
    // A row 100 wide with 300 of chips, Late past its end.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(50);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "Late" ? 250 : 0;
    });
    const onChange = vi.fn();
    const bar = (value: "all" | "late"): ReactElement => <ChipBar options={[["all", "All"], ["late", "Late"]]} value={value} onChange={onChange} label="Kind" />;
    const { container, rerender } = render(bar("all"));
    const row = container.querySelector<HTMLElement>(".list-filter-bar--strip > .chips--scroll")!;
    expect(row.scrollLeft).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Late" }));
    expect(onChange).toHaveBeenCalledWith("late");
    rerender(bar("late"));
    expect(screen.getByRole("button", { name: "Late" }).getAttribute("aria-pressed")).toBe("true");
    expect(row.scrollLeft).toBe(225);
    vi.restoreAllMocks();
  });
});

describe("DetailPane", () => {

  it("beside, sits after the list under the bar and the filters, with its actions and danger line", () => {
    const onClose = vi.fn();
    const { container } = render(<Pane mode="beside" onClose={onClose} />);
    const split = container.querySelector(".list-split")!;
    expect(split.querySelector(".the-list")).not.toBeNull();
    const pane = split.querySelector(".list-pane--beside")!;
    expect(pane.getAttribute("role")).toBeNull();
    expect(container.querySelector(".the-bar")).not.toBeNull();
    expect(container.querySelector(".the-filter")).not.toBeNull();
    expect([...pane.querySelectorAll(".list-pane-acts button")].map((b) => b.textContent)).toEqual(["Open its chat", "Pause"]);
    expect(pane.querySelector(".list-pane-danger button")?.textContent).toBe("Delete");
    expect(within(pane as HTMLElement).getByRole("region", { name: "Now" })).toBeTruthy();
    fireEvent.click(within(pane as HTMLElement).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("as a sheet, is a modal dialog over the list that Escape and the backdrop shut", () => {
    const onClose = vi.fn();
    const { container } = render(<Pane mode="sheet" onClose={onClose} />);
    expect(container.querySelector(".the-list")).not.toBeNull();
    const dialog = screen.getByRole("dialog", { name: "Recap" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(container.contains(dialog)).toBe(false);
    press("Escape", {}, dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector(".list-pane-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("as a sheet, stays while it leaves and takes nothing by then", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      const onClose = vi.fn();
      const at = (open: boolean): ReactElement => (
        <ListLayout bar={null} mode="sheet" pane={open && <DetailPane title="Recap" onClose={onClose} backLabel="Blobs" />}>
          <p>The list</p>
        </ListLayout>
      );
      const { rerender } = render(at(true));
      rerender(at(false));
      const sheet = document.querySelector(".list-pane--sheet")!;
      expect(sheet.closest("[inert][data-leaving]")).not.toBeNull();
      fireEvent.click(document.querySelector(".list-pane-backdrop")!);
      fireEvent.click(within(sheet as HTMLElement).getByRole("button", { name: "Close", hidden: true }));
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(onClose).not.toHaveBeenCalled();
      // Opened again before it had gone: the same one, taking presses again.
      rerender(at(true));
      expect(document.querySelector(".list-pane--sheet")).toBe(sheet);
      expect(sheet.closest("[inert]")).toBeNull();
      rerender(at(false));
      act(() => void vi.advanceTimersByTime(2000));
      expect(document.querySelector(".list-pane")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("on a phone, is the page: its own bar with back, the primary pair at the thumb, the list gone", () => {
    const onClose = vi.fn();
    const { container } = render(<Pane mode="page" onClose={onClose} />);
    expect(container.querySelector(".the-list")).toBeNull();
    expect(container.querySelector(".the-bar")).toBeNull();
    const page = screen.getByRole("region", { name: "Recap" });
    expect(page.querySelector(".page-bar")).not.toBeNull();
    expect(page.querySelector(".list-pane-bottom button")?.textContent).toBe("Open its chat");
    expect(page.querySelector(".list-pane-acts")).toBeNull();
    expect(within(page).queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.click(within(page).getByRole("button", { name: "Back to Blobs" }));
    expect(onClose).toHaveBeenCalledOnce();
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(page.querySelector(".pane-head h2")).toBeNull();
  });

  it("on a phone with no mark or line of its own, draws no head under the bar, not an empty strip", () => {
    render(
      <DetailPane mode="page" title="Rates" mark={null} backLabel="Usage" onClose={() => undefined}>
        <p>Fields</p>
      </DetailPane>,
    );
    const page = screen.getByRole("region", { name: "Rates" });
    expect(page.querySelector(".pane-head")).toBeNull();
    expect(page.textContent).toContain("Fields");
  });

  it("leaves the list whole when nothing is open", () => {
    const { container } = render(
      <ListLayout mode="page" bar={<header className="the-bar" />}>
        <ul className="the-list" />
      </ListLayout>,
    );
    expect(container.querySelector(".the-list")).not.toBeNull();
    expect(container.querySelector(".list-pane")).toBeNull();
  });
});

describe("a row's time on a phone", () => {
  const at = (phone: boolean): void => void vi.stubGlobal("matchMedia", (media: string) => ({ matches: phone, media, addEventListener: () => undefined, removeEventListener: () => undefined }));
  afterEach(() => void vi.unstubAllGlobals());
  const now = Date.now();
  const drawn = (when: ReactElement): Element => render(<Row id="a" title="Alpha" meta={["b"]} time={when} />).container.querySelector(".list-row-time time")!;
  const seen = (el: Element): string => [...el.childNodes].filter((n) => !(n instanceof Element && n.className === "sr-only")).map((n) => n.textContent).join("");

  it("is an age alone to the eye and 5h ago to a screen reader; a desk says the whole of it", () => {
    at(true);
    const el = drawn(<When at={now - 5 * 3_600_000} />);
    expect([seen(el), el.textContent]).toEqual(["5h", "5h ago"]);
    cleanup();
    expect(drawn(<When at={now} />).textContent).toBe("just now");
    cleanup();
    at(false);
    expect(seen(drawn(<When at={now - 5 * 3_600_000} />))).toBe("5h ago");
  });

  it("leaves what is still to come, and a clock time, as they are", () => {
    at(true);
    expect(seen(drawn(<When at={now + 3 * 3_600_000 + 1000} />))).toBe("in 3h");
  });
});
