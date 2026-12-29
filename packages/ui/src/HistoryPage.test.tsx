// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Conversation, type CronJob, type Project, type TimelinePage, type TimelineRun, type TimelineStep } from "./api.js";
import { HistoryPage, type HistoryPageProps } from "./HistoryPage.js";
import { replaceHash } from "./navhistory.js";
import { parseRoute } from "./routes.js";

beforeAll(() => {
  // A desk: the pane beside the list.
  window.matchMedia = ((q: string) => ({ matches: /min-width|reduced-motion/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Midday on a fixed day, by the local clock: a run a minute old is today's whenever and wherever the tests run. */
const now = new Date(2026, 11, 3, 12).getTime();
const run = (over: Partial<TimelineRun>): TimelineRun => ({ id: 1, kind: "chat", ref: "c1", status: "ok", error: null, startedAt: now - 60_000, finishedAt: now - 18_000, durationMs: 42_000, inner: [], steps: 0, failedSteps: 0, ...over });
const step = (id: number, over: Partial<TimelineStep> = {}): TimelineStep => ({ id, runId: 2, title: "Read a file", detail: `notes/${id}.md`, isError: false, createdAt: now - 50_000, ...over });

const crons = [{ id: 9, name: "Invoice check", schedule: "0 8 * * 2", type: "self_prompt", enabled: true, projectSlug: "bakery", conversationId: "cron:9", nextRunAt: now + 86_400_000 }] as CronJob[];
const conversations = [
  { id: "c1", title: "Weekend menu", projectSlug: "bakery", kind: "chat" },
  { id: "cron:9", title: "Invoice check", projectSlug: "bakery", kind: "schedule" },
] as Conversation[];
const projects = [{ slug: "bakery", name: "Bakery", colour: null }] as unknown as Project[];

const ERROR = "The portal asked for a sign-in at https://portal.example.com/login <b>now</b>";
const page: TimelinePage = {
  runs: [
    run({ id: 5, kind: "cron", ref: "9", status: "error", error: ERROR, steps: 3, failedSteps: 1, inner: [{ id: 6, kind: "chat", ref: "cron:9", status: "error", error: null, startedAt: now - 60_000, parentId: 5 }] }),
    run({ id: 3, steps: 7 }),
    run({ id: 1, kind: "cron", ref: "9", status: "skipped", error: "missed by 14h; next run at Wed, 9:00 AM", startedAt: now - 3 * 86_400_000, durationMs: null }),
  ],
  before: null,
  loose: [],
  looseFrom: 0,
};

type Ask = Parameters<typeof api.timeline>[0];

function setup(over: Partial<HistoryPageProps> = {}, timeline: (ask?: Ask) => Promise<TimelinePage> = async () => page) {
  const props: HistoryPageProps = {
    crons,
    conversations,
    projects,
    onOpenStep: vi.fn(),
    onOpenChat: vi.fn(),
    onOpenSchedule: vi.fn(),
    onFix: vi.fn(async () => undefined),
    onRunAgain: vi.fn(async () => undefined),
    onAskAgain: vi.fn(async () => undefined),
    ...over,
  };
  const pages = vi.spyOn(api, "timeline").mockImplementation(timeline);
  const steps = vi.spyOn(api, "runSteps").mockImplementation(async (id) => ({
    run: page.runs.find((r) => r.id === id)!,
    steps: id === 5 ? [step(10, { title: "Open a page", detail: "portal.example.com/invoices" }), step(11), step(12, { isError: true, error: "Page asked for a sign-in <script>x</script>" })] : Array.from({ length: 7 }, (_, i) => step(20 + i)),
    total: id === 5 ? 3 : 7,
  }));
  render(<HistoryPage {...props} />);
  return { props, pages, steps };
}

const rowOf = (name: string): HTMLElement => screen.getByRole("button", { name: new RegExp(`^${name}`) }).closest("li")!;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now }));
/** The timers faked too, from the same midday: faking again over a faked clock changes nothing. */
const allTimers = (): void => {
  vi.useRealTimers();
  vi.useFakeTimers({ shouldAdvanceTime: true, now });
};

/** The page as the app draws it: the address's run is its openRun. */
function Routed(props: HistoryPageProps): ReactElement {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = (): void => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const route = parseRoute(hash);
  return <HistoryPage {...props} {...(route.name === "history" && route.run !== undefined ? { openRun: route.run } : {})} />;
}

describe("History", () => {
  it("lists one row a run, by day, its name in words with its project, kind, steps and time taken", async () => {
    setup();
    await screen.findByRole("list", { name: "Today" });
    const sched = rowOf("Invoice check, Failed");
    expect(sched.textContent).toContain("Bakery");
    expect(sched.textContent).toContain("Schedule");
    expect(sched.textContent).toContain("3 steps");
    expect(sched.textContent).toContain("took 42 s");
    expect(within(sched).getByText("Failed")).toBeTruthy();
    expect(rowOf("Weekend menu").textContent).toContain("Chat reply");
    // A skipped run reads as not run, never as failed.
    const skipped = screen.getAllByRole("button", { name: /^Invoice check, Not run/ });
    expect(skipped).toHaveLength(1);
    // Steps are not read until a run is unfolded or opened.
    expect(api.runSteps).not.toHaveBeenCalled();
  });

  it("folds a run's steps under it from the chevron or Space, its first few and the rest in its pane", async () => {
    const { steps } = setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: "7 steps of Weekend menu" }));
    const fold = await screen.findByRole("list", { name: "Steps of Weekend menu" });
    await within(fold).findByText("notes/20.md");
    expect(within(fold).getAllByRole("listitem")).toHaveLength(6);
    expect(within(fold).getByRole("button", { name: "2 more steps" })).toBeTruthy();
    expect(steps).toHaveBeenCalledTimes(1);
    // Space on the row folds it again.
    act(() => rowOf("Weekend menu").querySelector<HTMLElement>("[data-row-main]")!.focus());
    fireEvent.keyDown(document.activeElement!, { key: " " });
    expect(screen.queryByRole("list", { name: "Steps of Weekend menu" })).toBeNull();
  });

  it("opens a failed run with its error quoted as words, Fix in a chat first and Run again for its schedule", async () => {
    const { props } = setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^Invoice check, Failed/ }));
    const quote = document.querySelector(".runs-error")!;
    expect(quote.textContent).toContain("<b>now</b>");
    expect(quote.querySelector("a, b")).toBeNull();
    const step = await screen.findByText("Page asked for a sign-in <script>x</script>");
    expect(step.closest("li")?.querySelector("script")).toBeNull();
    const acts = document.querySelector(".list-pane-acts")!;
    const buttons = within(acts as HTMLElement).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Fix in a chat", "Run again", "Open its chat", "Open the schedule"]);
    expect(buttons[0]!.className).toContain("btn--primary");
    fireEvent.click(buttons[0]!);
    expect(props.onFix).toHaveBeenCalledWith({ label: "Invoice check", error: ERROR, what: "scheduled job", ref: "run #5" });
    // One at a time: the pane waits for the fix to start before it runs anything again.
    await waitFor(() => expect(buttons[1]!.getAttribute("aria-disabled")).toBe("false"));
    fireEvent.click(buttons[1]!);
    expect(props.onRunAgain).toHaveBeenCalledWith(crons[0]);
  });

  it("gives the focus back to the row when the pane shuts, and keeps its keys out of the search box", async () => {
    setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^Weekend menu, / }));
    expect(document.querySelector(".list-pane")).not.toBeNull();
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(document.querySelector(".list-pane")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Weekend menu, /);
    const search = screen.getByRole("searchbox");
    search.focus();
    fireEvent.keyDown(search, { key: "j" });
    fireEvent.keyDown(search, { key: " " });
    expect(screen.queryByRole("list", { name: /^Steps of / })).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("filters by kind and failure with counts, and reads older runs a page at a time", async () => {
    const older: TimelinePage = { runs: [run({ id: 0, ref: "c1", startedAt: now - 9 * 86_400_000 })], before: null, loose: [], looseFrom: 0 };
    const { pages } = setup({}, async (ask) => (ask?.before === undefined ? { ...page, before: 1 } : older));
    await screen.findByRole("list", { name: "Today" });
    const show = screen.getByRole("group", { name: "Show" });
    fireEvent.click(within(show).getByRole("button", { name: /^Failed/ }));
    await waitFor(() => expect(within(show).getByRole("button", { name: /^Failed/ }).textContent).toBe("Failed 1"));
    expect(screen.getAllByRole("button", { name: /, Failed/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Weekend menu, / })).toBeNull();
    fireEvent.click(within(show).getByRole("button", { name: /^All/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Show older runs" }));
    await waitFor(() => expect(pages).toHaveBeenCalledWith({ before: 1 }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Weekend menu, / })).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Show older runs" })).toBeNull();
    expect(screen.getByText("That's all")).toBeTruthy();
  });

  it("lists what ran outside any run as a row a day and origin, folded open and opened like a run, and only where it belongs", async () => {
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    const withLoose = async (): Promise<TimelinePage> => ({ ...page, loose: [{ at: dayStart, origin: "you", n: 2, failed: 0, last: now - 30_000 }, { at: dayStart + 900_000, origin: "you", n: 201, failed: 1, last: now - 20_000 }] });
    setup({}, withLoose);
    const loose = vi.spyOn(api, "looseSteps").mockResolvedValue({ steps: [step(90, { title: "Reveal in Finder", detail: "menus/weekend.md" })], total: 203 });
    await screen.findByRole("list", { name: "Today" });
    const row = rowOf("You, from the dashboard");
    expect(row.textContent).toContain("Outside a run");
    expect(row.textContent).toContain("203 steps, 1 failed");
    fireEvent.click(screen.getByRole("button", { name: "203 steps of You, from the dashboard" }));
    await screen.findByText("menus/weekend.md");
    expect(loose).toHaveBeenCalledWith(dayStart, expect.any(Number), "you");
    // Opened, it says how many more past those read, with no chat to point at.
    fireEvent.click(screen.getByRole("button", { name: /^You, from the dashboard, outside a run/ }));
    expect(await screen.findByText("And 202 more.")).toBeTruthy();
    // It is no chat's, and no project's.
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Chats" }));
    expect(screen.queryByRole("button", { name: /^You, from the dashboard/ })).toBeNull();
  });

  it("says a run's steps past those read are in its chat only when it has one", async () => {
    setup({ conversations: [] });
    vi.spyOn(api, "runSteps").mockResolvedValue({ run: page.runs[1]!, steps: [step(1)], total: 250 });
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^An archived or deleted chat, Done/ }));
    expect(await screen.findByText("And 249 more.")).toBeTruthy();
  });

  it("keeps the folds, the open pane and the focus as it polls, and reads again a run still going on an older page", async () => {
    allTimers();
    try {
      const going = run({ id: -1, status: "running", startedAt: now - 9 * 86_400_000, steps: 1 });
      const older: TimelinePage = { runs: [going], before: null, loose: [], looseFrom: 0 };
      const { pages } = setup({}, async (ask) => (ask?.before === undefined ? { ...page, before: 1 } : older));
      const again = vi.spyOn(api, "timelineRuns").mockResolvedValue([{ ...going, status: "ok" }]);
      await screen.findByRole("list", { name: "Today" });
      fireEvent.click(screen.getByRole("button", { name: "7 steps of Weekend menu" }));
      await screen.findByRole("list", { name: "Steps of Weekend menu" });
      fireEvent.click(screen.getByRole("button", { name: /^Invoice check, Failed/ }));
      act(() => screen.getByRole("button", { name: /^Invoice check, Failed/ }).focus());
      fireEvent.click(screen.getByRole("button", { name: "Show older runs" }));
      await waitFor(() => expect(screen.getAllByRole("button", { name: /^Weekend menu, Running/ })).toHaveLength(1));
      const before = pages.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(pages.mock.calls.length).toBeGreaterThan(before);
      await waitFor(() => expect(again).toHaveBeenCalledWith([-1]));
      await waitFor(() => expect(screen.queryByRole("button", { name: /^Weekend menu, Running/ })).toBeNull());
      expect(screen.getByRole("list", { name: "Steps of Weekend menu" })).toBeTruthy();
      expect(document.querySelector(".list-pane .runs-error")).not.toBeNull();
      expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Invoice check, Failed/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the host for the filter, the project and the words, so each older page adds matches", async () => {
    const { pages } = setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Chats" }));
    await waitFor(() => expect(pages).toHaveBeenLastCalledWith({ filter: "chats" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "portal" } });
    await waitFor(() => expect(pages).toHaveBeenLastCalledWith({ filter: "chats", q: "portal" }));
  });

  it("says how far a search read when it stopped short, offers older, and does not search again as it polls", async () => {
    allTimers();
    try {
      const { pages } = setup({}, async (ask) => (ask?.q ? { runs: [], before: 7, loose: [], looseFrom: 0, scanned: 2000, stopped: true } : page));
      await screen.findByRole("list", { name: "Today" });
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "rye" } });
      expect(await screen.findByText(/Searched the newest 2,000 runs/)).toBeTruthy();
      const asked = pages.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      expect(pages.mock.calls.length).toBe(asked);
      fireEvent.click(screen.getByRole("button", { name: "Search older" }));
      await waitFor(() => expect(pages).toHaveBeenLastCalledWith({ q: "rye", before: 7 }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts today's runs in the bar and each day's head alike, the rows outside a run beside them", async () => {
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    setup({}, async () => ({ ...page, loose: [{ at: dayStart, origin: "kos", n: 1, failed: 0, last: now - 1000 }] }));
    const today = await screen.findByRole("list", { name: "Today" });
    const head = today.closest("section")!.querySelector(".group-head")!;
    expect(head.textContent).toContain("2");
    expect(head.textContent).toContain("1 outside a run");
    expect(screen.getByText("2 runs today")).toBeTruthy();
  });

  it("shows an approval carried out that failed as Failed, and asks it again or opens its chat", async () => {
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    const { props } = setup({}, async () => ({ ...page, loose: [{ at: dayStart, origin: "approval", n: 1, failed: 1, last: now - 1000 }] }));
    vi.spyOn(api, "looseSteps").mockResolvedValue({ steps: [step(91, { title: "Run a command", detail: "rm -rf build", isError: true, error: "No such file", approvalId: 31, conversationId: "c1" })], total: 1 });
    await screen.findByRole("list", { name: "Today" });
    expect(within(rowOf("An approval, carried out")).getByText("Failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^An approval, carried out, outside a run/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(props.onAskAgain).toHaveBeenCalledWith(31);
    fireEvent.click(screen.getByRole("button", { name: "Open the chat it came from" }));
    expect(props.onOpenChat).toHaveBeenCalledWith("c1");
  });

  it("offers no second Try again once an ask was asked again: it points to the copy", async () => {
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    setup({}, async () => ({ ...page, loose: [{ at: dayStart, origin: "approval", n: 1, failed: 1, last: now - 1000 }] }));
    vi.spyOn(api, "looseSteps").mockResolvedValue({ steps: [step(92, { title: "Run a command", isError: true, error: "No such file", approvalId: 31, askedAgain: 77 })], total: 1 });
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^An approval, carried out, outside a run/ }));
    expect((await screen.findByRole("link", { name: "Asked again; see the copy" })).getAttribute("href")).toBe("#/inbox/77");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says an ask no longer on record is gone, with no Try again", async () => {
    const dayStart = new Date(now).setHours(0, 0, 0, 0);
    setup({}, async () => ({ ...page, loose: [{ at: dayStart, origin: "approval", n: 1, failed: 1, last: now - 1000 }] }));
    vi.spyOn(api, "looseSteps").mockResolvedValue({ steps: [step(93, { title: "Run a command", isError: true, error: "No such file", approvalId: 32, askGone: true })], total: 1 });
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^An approval, carried out, outside a run/ }));
    expect(await screen.findByText("That ask is gone; nothing to ask again.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shuts the pane when a filter takes its row away", async () => {
    setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^Weekend menu, / }));
    expect(document.querySelector(".list-pane")).not.toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: /^Failed/ }));
    await waitFor(() => expect(document.querySelector(".list-pane")).toBeNull());
  });

  it("shuts a pressed run's pane for good when a filter takes it away, though the address names it", async () => {
    const props: HistoryPageProps = { crons, conversations, projects, onOpenStep: vi.fn(), onOpenChat: vi.fn(), onOpenSchedule: vi.fn(), onFix: vi.fn(async () => undefined), onRunAgain: vi.fn(async () => undefined), onAskAgain: vi.fn(async () => undefined) };
    vi.spyOn(api, "timeline").mockImplementation(async () => page);
    vi.spyOn(api, "runSteps").mockResolvedValue({ run: page.runs[1]!, steps: [], total: 0 });
    vi.spyOn(api, "timelineRuns").mockResolvedValue([page.runs[1]!]);
    window.history.replaceState(null, "", "#/history");
    render(<Routed {...props} />);
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^Weekend menu, / }));
    await waitFor(() => expect(window.location.hash).toBe("#/history?run=3"));
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: /^Failed/ }));
    await waitFor(() => expect(document.querySelector(".list-pane")).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector(".list-pane")).toBeNull();
    expect(window.location.hash).toBe("#/history");
  });

  it("settles on one run when a link and a press come in the same moment, the address naming the one shown", async () => {
    vi.spyOn(api, "timeline").mockImplementation(async () => page);
    vi.spyOn(api, "runSteps").mockResolvedValue({ run: page.runs[1]!, steps: [], total: 0 });
    vi.spyOn(api, "timelineRuns").mockResolvedValue([page.runs[1]!]);
    const props: HistoryPageProps = { crons, conversations, projects, onOpenStep: vi.fn(), onOpenChat: vi.fn(), onOpenSchedule: vi.fn(), onFix: vi.fn(async () => undefined), onRunAgain: vi.fn(async () => undefined), onAskAgain: vi.fn(async () => undefined) };
    window.history.replaceState(null, "", "#/history");
    render(<Routed {...props} />);
    await screen.findByRole("list", { name: "Today" });
    let writes = 0;
    // Past any that settles: an endless swing ends here as a throw, not as a test that never does.
    const count = (): void => {
      if (++writes > 40) throw new Error("the address swings");
    };
    window.addEventListener("hashchange", count);
    act(() => {
      replaceHash("#/history?run=4");
      screen.getByRole("button", { name: /^Weekend menu, / }).click();
    });
    await new Promise((r) => setTimeout(r, 50));
    window.removeEventListener("hashchange", count);
    expect(writes).toBeLessThanOrEqual(3);
    expect(window.location.hash).toBe("#/history?run=3");
    expect(document.querySelector(".list-row.is-open")?.getAttribute("data-row-id")).toBe("3");
  });

  it("tries a run the model's route failed again, and opens a fix chat's own failure in its chat rather than fixing a fix", async () => {
    const busy = run({ id: 7, kind: "cron", ref: "9", status: "error", error: "Error: 529 overloaded_error" });
    const fixRun = run({ id: 8, ref: "fix1", status: "error", error: "boom" });
    const fixChat = { id: "fix1", title: "Fix: Invoice check", projectSlug: "maintenance", kind: "chat" } as Conversation;
    const { props } = setup({ conversations: [...conversations, fixChat] }, async () => ({ ...page, runs: [fixRun, busy] }));
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getAllByRole("button", { name: /^Invoice check, Failed/ })[0]!);
    let acts = within(document.querySelector(".list-pane-acts") as HTMLElement).getAllByRole("button").map((b) => b.textContent);
    expect(acts[0]).toBe("Try again");
    expect(acts).not.toContain("Fix in a chat");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onRunAgain).toHaveBeenCalledWith(crons[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Fix: Invoice check, Failed/ }));
    acts = within(document.querySelector(".list-pane-acts") as HTMLElement).getAllByRole("button").map((b) => b.textContent);
    expect(acts).toEqual(["Open its chat"]);
  });

  it("says Nothing new of a check that found none, and blames no model for a check that failed", async () => {
    const none = run({ id: 10, kind: "cron", ref: "9", status: "skipped", error: "nothing new" });
    const failed = run({ id: 11, kind: "cron", ref: "9", status: "error", error: "Its check failed, saying: the page answered 503" });
    setup({}, async () => ({ ...page, runs: [none, failed] }));
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: "Invoice check, Nothing new" }));
    const pane = (): string => document.querySelector(".list-pane")!.textContent!;
    expect(pane().match(/nothing new/gi)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Invoice check, Failed" }));
    expect(pane()).toContain("the page answered 503");
    expect(pane()).not.toContain("The model was busy");
  });

  it("puts the open run in the address, and takes it off when the pane shuts, its time on one line", async () => {
    setup();
    await screen.findByRole("list", { name: "Today" });
    fireEvent.click(screen.getByRole("button", { name: /^Weekend menu, / }));
    await waitFor(() => expect(window.location.hash).toBe("#/history?run=3"));
    expect(document.querySelector(".list-pane .pane-head-sub")?.textContent).toMatch(/\d:\d\d\u00a0\S+$/);
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    await waitFor(() => expect(window.location.hash).toBe("#/history"));
  });

  it("opens a run linked to, reading it on its own when no page holds it", async () => {
    vi.spyOn(api, "timelineRuns").mockResolvedValue([run({ id: 99, ref: "c1", startedAt: now - 40 * 86_400_000 })]);
    setup({ openRun: 99 });
    await waitFor(() => expect(document.querySelector(".list-pane .pane-head")?.textContent).toContain("Weekend menu"));
    expect(api.timelineRuns).toHaveBeenCalledWith([99]);
  });

  it("drops a poll answered after an older page was read, so the older page stays and its rows are counted once", async () => {
    allTimers();
    try {
      const dayAgo = new Date(now - 9 * 86_400_000).setHours(0, 0, 0, 0);
      const older: TimelinePage = { runs: [run({ id: 0, ref: "c1", startedAt: now - 9 * 86_400_000 })], before: null, loose: [{ at: dayAgo, origin: "you", n: 3, failed: 0, last: dayAgo + 1000 }], looseFrom: 0 };
      let held: ((p: TimelinePage) => void) | undefined;
      let calls = 0;
      setup({}, (ask) => {
        calls += 1;
        if (ask?.before !== undefined) return Promise.resolve(older);
        // The second first page is slow: it is answered only after the older page was read.
        if (calls === 2) return new Promise((resolve) => (held = resolve));
        return Promise.resolve({ ...page, before: 1 });
      });
      await screen.findByRole("list", { name: "Today" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      fireEvent.click(screen.getByRole("button", { name: "Show older runs" }));
      await waitFor(() => expect(screen.getAllByRole("button", { name: /^Weekend menu, / })).toHaveLength(2));
      await act(async () => {
        held?.({ ...page, before: 1 });
        await Promise.resolve();
      });
      expect(screen.getAllByRole("button", { name: /^Weekend menu, / })).toHaveLength(2);
      expect(screen.getByText("That's all")).toBeTruthy();
      expect(rowOf("You, from the dashboard").textContent).toContain("3 steps");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows where the rows will be while they are read, never an empty page", async () => {
    setup({}, () => new Promise(() => undefined));
    expect(screen.getByRole("list", { name: "Runs" }).getAttribute("aria-busy")).toBe("true");
    expect(document.body.textContent).not.toContain("Nothing has run yet");
  });
});
