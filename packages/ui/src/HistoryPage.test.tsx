// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type Conversation, type CronJob, type Project, type TimelinePage, type TimelineRun, type TimelineStep } from "./api.js";
import { HistoryPage, type HistoryPageProps } from "./HistoryPage.js";

beforeAll(() => {
  // A desk: the pane beside the list.
  window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const now = Date.now();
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

function setup(over: Partial<HistoryPageProps> = {}, timeline: (before?: number) => Promise<TimelinePage> = async () => page) {
  const props: HistoryPageProps = {
    crons,
    conversations,
    projects,
    onOpenStep: vi.fn(),
    onOpenChat: vi.fn(),
    onOpenSchedule: vi.fn(),
    onFix: vi.fn(async () => undefined),
    onRunAgain: vi.fn(async () => undefined),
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

beforeEach(() => vi.useRealTimers());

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
    await waitFor(() => expect((buttons[1] as HTMLButtonElement).disabled).toBe(false));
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
    const { pages } = setup({}, async (before) => (before === undefined ? { ...page, before: 1 } : older));
    await screen.findByRole("list", { name: "Today" });
    const show = screen.getByRole("group", { name: "Show" });
    fireEvent.click(within(show).getByRole("button", { name: /^Failed/ }));
    expect(within(show).getByRole("button", { name: /^Failed/ }).textContent).toBe("Failed 1");
    expect(screen.getAllByRole("button", { name: /, Failed/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Weekend menu, / })).toBeNull();
    fireEvent.click(within(show).getByRole("button", { name: /^All/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show older runs" }));
    await waitFor(() => expect(pages).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Weekend menu, / })).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Show older runs" })).toBeNull();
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const going = run({ id: -1, status: "running", startedAt: now - 9 * 86_400_000, steps: 1 });
      const older: TimelinePage = { runs: [going], before: null, loose: [], looseFrom: 0 };
      const { pages } = setup({}, async (before) => (before === undefined ? { ...page, before: 1 } : older));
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

  it("shows where the rows will be while they are read, never an empty page", async () => {
    setup({}, () => new Promise(() => undefined));
    expect(screen.getByRole("list", { name: "Runs" }).getAttribute("aria-busy")).toBe("true");
    expect(document.body.textContent).not.toContain("Nothing has run yet");
  });
});
