// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { CronJob, Project } from "./api.js";
import { momentInLine } from "./runview.js";
import { outcomeWords, SchedulesPage, type SchedulesPageProps } from "./SchedulesPage.js";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});

/** Midday on a fixed day, by the local clock: a day earlier is yesterday whenever the tests run, the day after the clocks change too. */
const now = new Date(2026, 11, 3, 12).getTime();
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DAY = 86_400_000;
const run = (status: string, ago: number, error: string | null = null) => ({ id: ago, kind: "cron", status, error, startedAt: now - ago * DAY });
const crons = [
  { id: 8, name: "Weekend menu post", schedule: "0 16 * * 5", type: "self_prompt", enabled: true, projectSlug: "bakery", nextRunAt: now + 2 * DAY, lastRuns: [run("ok", 5)], spend: { runs: 4, calls: 9, inputTokens: 1, outputTokens: 1, cost: 0.4 } },
  { id: 9, name: "Invoice check", schedule: "0 8 * * 2", type: "self_prompt", enabled: true, projectSlug: "bakery", conversationId: "cron:9", lastRuns: [run("error", 0, "The portal asked for a sign-in."), run("error", 7, "x"), run("ok", 14)] },
  { id: 2, name: "kos.memory", schedule: "0 */6 * * *", type: "self_prompt", enabled: false },
  { id: 6, name: "blob.recap", schedule: "0 18 * * *", type: "self_prompt", enabled: true },
  { id: 11, name: "Water the plants", schedule: "0 9 * * *", type: "actions", enabled: true },
] as CronJob[];
const projects = [{ slug: "bakery", name: "Bakery", colour: null }] as unknown as Project[];

function setup(over: Partial<SchedulesPageProps> = {}): SchedulesPageProps {
  const props: SchedulesPageProps = { crons, projects, conversations: [], loading: false, editing: null, firing: null, calendarOn: false, onOpen: vi.fn(), onNew: vi.fn(), onRunNow: vi.fn(), onOpenChat: vi.fn(), onFix: vi.fn(async () => undefined), ...over };
  render(<SchedulesPage {...props} />);
  return props;
}

describe("Schedules", () => {
  it("groups the schedules: yours, each project's, the blobs', then KOS's upkeep", () => {
    setup();
    expect([...document.querySelectorAll(".list-rows-section .group-head")].map((h) => h.textContent)).toEqual(["Yours1", "Bakery2", "Blobs1", "KOS's upkeep1"]);
    const post = screen.getByRole("button", { name: "Weekend menu post, On" }).closest("li")!;
    expect(post.textContent).toMatch(/Every Friday at 4:00/);
    expect(post.textContent).toContain("$0.40 so far");
  });

  it("says why a failing one fails and offers Fix in a chat in its state's place", () => {
    const props = setup();
    const row = screen.getByRole("button", { name: "Invoice check, Failing" }).closest("li")!;
    expect(row.textContent).toContain("2nd failure in a row");
    expect(row.textContent).toContain("The portal asked for a sign-in.");
    expect(within(row).queryByText("On")).toBeNull();
    const fix = within(row).getByRole("button", { name: "Fix in a chat" });
    // Words, not a box.
    expect(fix.className).toContain("btn--ghost");
    fireEvent.click(fix);
    expect(props.onFix).toHaveBeenCalledWith({ label: "Invoice check", error: "The portal asked for a sign-in.", what: "scheduled job", ref: "cron #9" });
  });

  it("filters to those on or failing, with counts, and opens the editor from a row", () => {
    const props = setup();
    const show = screen.getByRole("group", { name: "Show" });
    expect(within(show).getAllByRole("button").map((b) => b.textContent)).toEqual(["All 5", "On 4", "Failing 1"]);
    fireEvent.click(within(show).getByRole("button", { name: "Failing 1" }));
    expect(document.querySelectorAll(".list-row")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Invoice check, Failing" }));
    expect(props.onOpen).toHaveBeenCalledWith(crons[1]);
  });

  it("lists projects by name, and No project for those in none", () => {
    setup({ projects: [{ slug: "school", name: "School", colour: null }, { slug: "bakery", name: "Bakery", colour: null }] as unknown as Project[] });
    fireEvent.click(screen.getByRole("button", { name: /Project/ }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Any project", "No project", "BBakery", "SSchool"]);
    fireEvent.click(screen.getByRole("option", { name: "No project" }));
    expect([...document.querySelectorAll(".list-rows-section .group-head")].map((h) => h.textContent)).toEqual(["Yours1", "Blobs1", "KOS's upkeep1"]);
  });

  it("says how its check has gone in place of its last run", () => {
    const checked = { ...crons[0]!, check: "stock", checked: { lookedAt: now - 60_000, foundAt: null, inARow: 0 } } as CronJob;
    setup({ crons: [checked] });
    expect(document.querySelector(".list-row")!.textContent).toMatch(/Checked .*, no news yet/);
    expect(document.querySelector(".list-row")!.textContent).not.toContain("last ran");
  });

  it("says how the last run went in a few words, its time as History says one", () => {
    expect(outcomeWords(crons[0]!, now)).toBe(`last ran ${momentInLine(now - 5 * DAY, now)}`);
    expect(outcomeWords({ ...crons[0]!, lastRuns: [run("partial", 1)] } as CronJob, now)).toMatch(/^last ran yesterday .*, with errors$/);
    expect(outcomeWords(crons[1]!, now)).toBe("2nd failure in a row (different errors)");
    expect(outcomeWords(crons[2]!, now)).toBe("Never run");
  });
});
