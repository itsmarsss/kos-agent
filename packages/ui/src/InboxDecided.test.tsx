// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type DecidedAction, type DecidedQuery } from "./api.js";
import { DECIDED_FIRST, DECIDED_PAGE } from "./inbox/decided.js";
import { InboxDecided, type InboxDecidedProps } from "./InboxDecided.js";

/**
 * What was decided is the Inbox's second sub-page, on the same rows as what
 * waits: a few rows by day, older ones a page at a time from the server,
 * filtered by outcome, searched by the bar's words, read again only when
 * something new is decided, and a row's facts in the pane.
 */

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
// Midday by the local clock, so what was decided a while ago is today's whenever and wherever the tests run.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 3, 12) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const STATUSES: DecidedAction["status"][] = ["approved", "approved", "denied", "expired"];

function decidedRows(n: number): DecidedAction[] {
  return Array.from({ length: n }, (_, i) => ({
    id: 1000 - i,
    tool: "shell.run",
    reason: null,
    summary: `Action number ${i}`,
    conversationId: "c1",
    requestedAt: Date.now() - i * 60_000,
    status: STATUSES[i % STATUSES.length]!,
    decidedAt: Date.now() - i * 60_000,
    decidedBy: "owner",
    decidedVia: "dashboard",
    asker: "KOS",
  }));
}

/** The server's decided history, over a list: pages after a row, by outcome, by words. */
function serve(all: DecidedAction[]) {
  const history = vi.spyOn(api, "approvalHistory").mockImplementation(async ({ limit, before, status, q }: DecidedQuery) => {
    const from = before ? all.findIndex((r) => r.id === before.id) + 1 : 0;
    return all
      .slice(from)
      .filter((r) => (!status || r.status === status) && (!q || r.summary.includes(q)))
      .slice(0, limit);
  });
  const counts = vi.spyOn(api, "approvalCounts").mockImplementation(async () => {
    const c = { approved: 0, denied: 0, expired: 0 };
    for (const r of all) c[r.status] += 1;
    return c;
  });
  const one = vi.spyOn(api, "approval").mockImplementation(async (id: number) => {
    const row = all.find((r) => r.id === id);
    if (!row) throw new Error("no such approval");
    return row;
  });
  return { history, counts, one };
}

const rowsShown = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".list-row")].filter((r) => !r.closest(".list-pane"));
const mark = (n: number, latest: number | null = 1000): { total: number; latest: number | null } => ({ total: n, latest });
const outcome = (): HTMLElement => screen.getByRole("group", { name: "Outcome" });
const pane = (): HTMLElement | null => document.querySelector(".list-pane");

function decided(over: Partial<InboxDecidedProps> = {}): ReactElement {
  return (
    <InboxDecided
      bar={<div />}
      pages={{ label: "Inbox", current: "decided", pages: [{ id: "waiting", label: "Waiting", href: "#/inbox" }, { id: "decided", label: "Decided", href: "#/inbox/decided" }] }}
      query=""
      onOpenChat={() => {}}
      {...over}
    />
  );
}

describe("the decided list", () => {
  it("says a call a chat's Auto mode let through, apart from the owner's yes", async () => {
    const rows = decidedRows(2).map((r, i) => ({ ...r, status: "approved" as const, decidedBy: i === 0 ? "auto mode" : "owner" }));
    serve(rows);
    render(decided({ mark: mark(rows.length) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(2));
    expect(rowsShown()[0]!.textContent).toContain("by Auto mode");
    expect(rowsShown()[1]!.textContent).not.toContain("Auto mode");
  });

  it("shows the latest five under their day, then older ones a page at a time", async () => {
    const all = decidedRows(DECIDED_FIRST + DECIDED_PAGE + 3);
    const { history } = serve(all);
    render(decided({ mark: mark(all.length) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(DECIDED_FIRST));
    expect(screen.getByRole("heading", { name: /^Today/ })).toBeTruthy();
    // One more than shown is asked for, so it knows there are older ones.
    expect(history).toHaveBeenLastCalledWith({ limit: DECIDED_FIRST + 1 });
    fireEvent.click(screen.getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(rowsShown()).toHaveLength(DECIDED_FIRST + DECIDED_PAGE));
    const last = all[DECIDED_FIRST - 1]!;
    expect(history).toHaveBeenLastCalledWith({ limit: DECIDED_PAGE + 1, before: { decidedAt: last.decidedAt, id: last.id } });
    fireEvent.click(screen.getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(rowsShown()).toHaveLength(all.length));
    expect(screen.queryByRole("button", { name: "Load older" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(rowsShown()).toHaveLength(DECIDED_FIRST);
  });

  it("loads one older page however fast it is pressed, and drops a page the filter has moved past", async () => {
    const all = decidedRows(DECIDED_FIRST + DECIDED_PAGE + 10);
    const { history } = serve(all);
    render(decided({ mark: mark(all.length) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(DECIDED_FIRST));
    const answer = history.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    history.mockImplementation(async (query: DecidedQuery) => {
      if (query.before) await gate;
      return answer(query);
    });
    const older = screen.getByRole("button", { name: "Load older" });
    fireEvent.click(older);
    fireEvent.click(older);
    fireEvent.click(screen.getByRole("button", { name: "Loading…" }));
    await act(async () => release());
    await waitFor(() => expect(rowsShown()).toHaveLength(DECIDED_FIRST + DECIDED_PAGE));
    expect(history.mock.calls.filter(([q]) => (q as DecidedQuery).before)).toHaveLength(1);

    let release2!: () => void;
    const gate2 = new Promise<void>((r) => (release2 = r));
    history.mockImplementation(async (query: DecidedQuery) => {
      if (query.before) await gate2;
      return answer(query);
    });
    fireEvent.click(screen.getByRole("button", { name: "Load older" }));
    fireEvent.click(within(outcome()).getByRole("button", { name: /Denied/ }));
    await waitFor(() => expect(rowsShown().every((l) => l.textContent?.includes("Denied"))).toBe(true));
    await act(async () => release2());
    expect(rowsShown()).toHaveLength(DECIDED_FIRST);
  });

  it("does not take a row without a decision time as a cursor", async () => {
    const all = decidedRows(DECIDED_FIRST + 3).map((r, i) => (i === DECIDED_FIRST - 1 ? { ...r, decidedAt: null } : r));
    const { history } = serve(all);
    render(decided({ mark: mark(all.length) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(DECIDED_FIRST));
    fireEvent.click(screen.getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(history.mock.calls.some(([q]) => (q as DecidedQuery).before)).toBe(true));
    const cursor = history.mock.calls.map(([q]) => (q as DecidedQuery).before).find(Boolean)!;
    expect(cursor.id).toBe(all[DECIDED_FIRST - 2]!.id);
    await waitFor(() => expect(rowsShown()).toHaveLength(all.length));
  });

  it("counts each outcome from the server, and filters by one", async () => {
    const { history } = serve(decidedRows(8));
    render(decided({ mark: mark(8) }));
    await waitFor(() => expect(within(outcome()).getAllByRole("button").map((b) => b.textContent)).toEqual(["All 8", "Approved 4", "Denied 2", "Lapsed 2"]));
    fireEvent.click(within(outcome()).getByRole("button", { name: /Denied/ }));
    await waitFor(() => expect(rowsShown()).toHaveLength(2));
    expect(history).toHaveBeenLastCalledWith({ limit: DECIDED_FIRST + 1, status: "denied" });
  });

  it("searches by the bar's words on the server, counting what it found", async () => {
    const { history } = serve(decidedRows(30));
    const { rerender } = render(decided({ mark: mark(30) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(5));
    rerender(decided({ mark: mark(30), query: "number 2" }));
    await waitFor(() => expect(history).toHaveBeenLastCalledWith({ limit: DECIDED_FIRST + 1, q: "number 2" }));
    // "number 2" and 20 to 29 are eleven: five shown, and the count says there are more.
    await waitFor(() => expect(within(outcome()).getByRole("button", { name: /^All/ }).textContent).toBe("All 5+"));
    expect(rowsShown()[0]!.textContent).toContain("Action number 2");
  });

  it("names the filters when nothing matches, and offers to clear them", async () => {
    serve(decidedRows(8));
    render(decided({ mark: mark(8), query: "nothing like it" }));
    await screen.findByText(/No decisions match/);
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });

  it("reads the history again only when something new was decided", async () => {
    const { history, counts } = serve(decidedRows(8));
    const { rerender } = render(decided({ mark: mark(8) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(5));
    const [h, c] = [history.mock.calls.length, counts.mock.calls.length];
    rerender(decided({ mark: mark(8) }));
    await act(async () => {});
    expect(history.mock.calls.length).toBe(h);
    expect(counts.mock.calls.length).toBe(c);
    rerender(decided({ mark: mark(9, 1001) }));
    await waitFor(() => expect(history.mock.calls.length).toBe(h + 1));
    expect(counts.mock.calls.length).toBe(c + 1);
  });

  it("opens a row's facts in the pane, the step in words, its chat a press or o away, and gives the focus back", async () => {
    serve(decidedRows(3));
    const open = vi.fn();
    render(decided({ mark: mark(3), onOpenChat: open }));
    await waitFor(() => expect(rowsShown()).toHaveLength(3));
    fireEvent.click(rowsShown()[0]!.querySelector<HTMLElement>("[data-row-main]")!);
    expect(within(pane()!).getByText("Run a command")).toBeTruthy();
    expect(screen.queryByText("shell.run")).toBeNull();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Open the chat" }));
    expect(open).toHaveBeenCalledWith("c1");
    fireEvent.keyDown(document.body, { key: "o" });
    expect(open).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(pane()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(rowsShown()[0]!.querySelector("[data-row-main]")));
  });

  it("reads an old ask a link points at on its own, opens it and scrolls to it once", async () => {
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    const all = decidedRows(40);
    const { one } = serve(all);
    const { rerender } = render(decided({ mark: mark(40), highlight: all[30]!.id }));
    await waitFor(() => expect(within(pane()!).getByRole("heading", { name: "Action number 30" })).toBeTruthy());
    expect(one).toHaveBeenCalledWith(all[30]!.id);
    const row = document.querySelector<HTMLElement>(`[data-row-id="decided:${all[30]!.id}"]`)!;
    expect(row.classList.contains("is-open")).toBe(true);
    expect(row.textContent).toContain("Linked");
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    rerender(decided({ mark: mark(41, 1001), highlight: all[30]!.id }));
    await act(async () => {});
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("says when there is no such ask", async () => {
    serve(decidedRows(3));
    render(decided({ mark: mark(3), highlight: 77 }));
    expect(await screen.findByText("No ask #77.")).toBeTruthy();
  });

  it("says in a row's facts where it was decided, why it lapsed, and unknown for a row from before", async () => {
    const at = Date.now() - 60_000;
    const base = decidedRows(1)[0]!;
    const rows: DecidedAction[] = [
      { ...base, id: 4, status: "denied", decidedAt: at, decidedVia: "cli", decidedDevice: null },
      { ...base, id: 3, status: "approved", decidedAt: at, decidedVia: "discord", decidedDevice: null },
      { ...base, id: 2, status: "expired", requestedAt: at - 30 * 60_000, decidedAt: at, decidedVia: "timeout" },
      { ...base, id: 1, status: "approved", decidedAt: at, decidedVia: null },
    ];
    serve(rows);
    render(decided({ mark: mark(4, 4) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(4));
    const said: (string | null | undefined)[] = [];
    for (const row of rowsShown()) {
      fireEvent.click(row.querySelector("[data-row-main]")!);
      const dt = [...pane()!.querySelectorAll("dt")].find((d) => d.textContent === "Decided");
      said.push(dt?.nextElementSibling?.textContent);
    }
    expect(said[0]).toMatch(/^Denied on the command line, /);
    expect(said[1]).toMatch(/^Approved on Discord, /);
    expect(said[2]).toBe("Lapsed: nobody decided in 30 minutes");
    expect(said[3]).toMatch(/; where is unknown$/);
  });

  it("cuts a long summary to a line's worth and draws it as text", async () => {
    const long = `<img src=x onerror=alert(1)> ${"word ".repeat(200)}`;
    serve([{ ...decidedRows(1)[0]!, summary: long }]);
    render(decided({ mark: mark(1) }));
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
    expect(document.querySelector("img")).toBeNull();
    expect(rowsShown()[0]!.querySelector(".list-row-title")!.textContent!.length).toBeLessThanOrEqual(200);
  });

  it("says when nothing was decided yet", async () => {
    serve([]);
    render(decided({ mark: mark(0, null) }));
    expect(await screen.findByText("Nothing decided yet.")).toBeTruthy();
  });
});
