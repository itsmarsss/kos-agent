// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startHistory } from "./navhistory.js";
import { goTo } from "./onehistory.js";
import { useListPane, useOpenRow, type ListPane, type OpenRow } from "./useListPane.js";

let stop = (): void => {};
let width = 1280;
beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => {
    const min = /min-width: (\d+)/.exec(q), max = /max-width: (\d+)/.exec(q);
    return { matches: (!min || width >= Number(min[1])) && (!max || width <= Number(max[1])), addEventListener: () => undefined, removeEventListener: () => undefined };
  });
  stop = startHistory();
});
afterEach(() => {
  cleanup();
  stop();
  vi.unstubAllGlobals();
});

let pane: ListPane & OpenRow;
function List({ rows }: { rows: string[] }): ReactElement {
  const list = useRef<HTMLDivElement>(null);
  const row = useOpenRow();
  pane = { ...row, ...useListPane(list, row, row.shown !== null && rows.includes(row.shown)) };
  return (
    <div ref={list} tabIndex={-1}>
      {rows.map((r) => (
        <div key={r} data-row-id={r}>
          <button data-row-main="" tabIndex={-1}>{r}</button>
        </div>
      ))}
    </div>
  );
}
const beat = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 60))));

describe("a list and its pane", () => {
  it.each([
    [1280, "beside", true, "b"],
    [800, "sheet", true, "b"],
    [390, "page", false, null],
  ] as const)("at %i px is %s: its list's keys heard %s, the focus given back to %s", async (at, mode, listens, focused) => {
    width = at;
    render(<List rows={["a", "b"]} />);
    act(() => pane.open("b"));
    expect(pane).toMatchObject({ mode, shown: "b", current: "b", listens });
    act(() => pane.close());
    await beat();
    expect(pane).toMatchObject({ shown: null, current: "b", listens: true });
    expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id") ?? null).toBe(focused);
  });

  it.each([
    [1280, "b"],
    [800, null],
    [390, null],
  ] as const)("at %i px Back leaves %s shown", async (at, left) => {
    width = at;
    // A page of its own, arrived at before anything is pressed.
    goTo(`#/${at}`);
    await beat();
    render(<List rows={["a", "b"]} />);
    act(() => pane.open("b"));
    await beat();
    act(() => history.back());
    await beat();
    expect(pane.shown).toBe(left);
  });

  it("covers nothing once its row has gone", () => {
    width = 390;
    const { rerender } = render(<List rows={["a", "b"]} />);
    act(() => pane.open("b"));
    rerender(<List rows={["a"]} />);
    expect(pane.listens).toBe(true);
  });
});
