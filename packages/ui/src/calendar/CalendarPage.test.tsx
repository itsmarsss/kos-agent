// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, HttpError, type CalendarAccountStatus, type CalendarFeed, type CalendarItem } from "../api.js";
import { CalendarPage } from "./CalendarPage.js";
import { resetCalendarOn } from "./enabled.js";
import { HomeStrip } from "./HomeStrip.js";

const ZONE = "America/Toronto";
const at = (wall: string): string => new Date(Date.parse(`${wall}:00-05:00`)).toISOString().replace(".000Z", "Z");
const NOW = Date.parse(at("2026-12-03T08:00"));

const standup: CalendarItem = { id: "local:evt_000000000002@2026-12-03", source: "local", kind: "event", title: "Standup", start: at("2026-12-03T09:30"), end: at("2026-12-03T09:45"), allDay: false, trust: "owner", editable: true, eventId: "evt_000000000002", reminders: [10], recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", occurrence: "2026-12-03" };
const PERSONAL = "acc_3f9a0c12de";
const SCHOOL = "acc_77b2e04a91";
const invite: CalendarItem = {
  id: `google:${PERSONAL}/primary/x`,
  source: "google",
  account: PERSONAL,
  accountLabel: "Personal",
  color: "blue",
  kind: "event",
  title: '<img src=x onerror="window.pwned=1"> [click](javascript:alert(1)) **bold**',
  start: at("2026-12-03T11:00"),
  end: at("2026-12-03T12:00"),
  allDay: false,
  trust: "external",
  editable: false,
  calendarId: "primary",
  location: "<script>window.pwned=2</script>",
  notes: "[docs](https://evil.example) <b>now</b>",
  meeting: "https://evil.example/join",
  link: "javascript:alert(3)",
};
const run: CalendarItem = { id: "cron:3@x", source: "cron", kind: "run", title: "Daily digest", start: at("2026-12-03T18:00"), end: null, allDay: false, trust: "owner", editable: false, jobId: 3, state: "scheduled" };

const lecture: CalendarItem = {
  id: `microsoft:${SCHOOL}/default/AAMk`,
  source: "microsoft",
  account: SCHOOL,
  accountLabel: "School",
  color: "green",
  kind: "event",
  title: "Lecture",
  start: at("2026-12-03T14:00"),
  end: at("2026-12-03T15:30"),
  allDay: false,
  trust: "external",
  editable: false,
  calendarId: "default",
  link: "https://outlook.office.com/calendar/item/AAMk",
};

const fresh = (label: string, color: string, provider: CalendarAccountStatus["provider"] = "google"): CalendarAccountStatus => ({ ok: true, stale: false, fetchedAt: at("2026-12-03T07:57"), provider, label, color });
const ACCOUNTS: Record<string, CalendarAccountStatus> = { [PERSONAL]: fresh("Personal", "blue"), [SCHOOL]: fresh("School", "green", "microsoft") };

const feed = (items: CalendarItem[], accounts: Record<string, CalendarAccountStatus> = ACCOUNTS): CalendarFeed => ({
  from: at("2026-12-03T00:00"),
  to: at("2027-01-02T00:00"),
  timezone: ZONE,
  items,
  sources: {
    local: { ok: true },
    google: Object.keys(accounts).length ? { ok: true } : { ok: false, error: "Google is not connected" },
    microsoft: Object.keys(accounts).length ? { ok: true } : { ok: false, error: "Microsoft is not connected" },
    cron: { ok: true },
    task: { ok: true },
  },
  accounts,
});

beforeAll(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetCalendarOn();
  localStorage.clear();
  window.location.hash = "#/calendar?view=agenda&date=2026-12-03";
  vi.spyOn(api, "calendarSettings").mockResolvedValue({ google: { calendars: ["primary"], refreshMinutes: 15, pastDays: 7, futureDays: 60, reminders: [] }, accounts: {}, defaultReminders: [10], note: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const row = (name: RegExp): HTMLElement => {
  const found = screen.getAllByRole("button").find((b) => name.test(b.getAttribute("aria-label") ?? ""));
  if (!found) throw new Error(`no row ${name}`);
  return found;
};

describe("the calendar page", () => {
  it("draws outside text as plain text only, and makes no link of anything but Google's own", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([invite]));
    const { container } = render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(row(/^<img/)).toBeTruthy());
    expect(container.querySelector("img, script, b, strong")).toBeNull();
    expect(row(/^<img/).textContent).toContain('<img src=x onerror="window.pwned=1"> [click](javascript:alert(1)) **bold**');

    fireEvent.click(row(/^<img/));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("<script>window.pwned=2</script>")).toBeTruthy();
    expect(within(sheet).getByText("[docs](https://evil.example) <b>now</b>")).toBeTruthy();
    // The meeting address is text to copy, and the javascript: link is no link at all.
    expect(within(sheet).getByText("https://evil.example/join").closest("a")).toBeNull();
    expect(within(sheet).queryByRole("link", { name: /^Open in/ })).toBeNull();
    expect([...document.querySelectorAll("a")].some((a) => a.href.startsWith("javascript:") || a.href.includes("evil.example"))).toBe(false);
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it("opens a Google event in Google only by its own validated link", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...invite, title: "Lunch", link: "https://www.google.com/calendar/event?eid=abc" }]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Lunch/)));
    const open = await screen.findByRole("link", { name: "Open in Google Calendar" });
    expect(open.getAttribute("href")).toBe("https://www.google.com/calendar/event?eid=abc");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("asks which occurrences a change to a repeating event touches, and sends this one by its date", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([standup]));
    const update = vi.spyOn(api, "calendarUpdate").mockResolvedValue({ item: standup, event: {} as never });
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Standup/)));
    fireEvent.change(await screen.findByDisplayValue("Standup"), { target: { value: "Sync" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Nothing is sent before the answer.
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "This one" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith("evt_000000000002", { title: "Sync" }, { scope: "this", occurrence: "2026-12-03" }));
  });

  it("sends a change of time to the whole series as its first date moved and the new clock time", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([standup]));
    vi.spyOn(api, "calendarEvent").mockResolvedValue({ event: { start: "2026-11-30T09:30", end: "2026-11-30T09:45", tz: ZONE } as never });
    const update = vi.spyOn(api, "calendarUpdate").mockResolvedValue({ item: standup, event: {} as never });
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Standup/)));
    fireEvent.change(await screen.findByLabelText("Start time"), { target: { value: "10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "All of them" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith("evt_000000000002", { start: "2026-11-30T10:00", end: "2026-11-30T10:15" }, { scope: "all" }));
  });

  it("deletes one occurrence of a repeating event only once asked which", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([standup]));
    const remove = vi.spyOn(api, "calendarRemove").mockResolvedValue({ removed: "evt_000000000002", scope: "this", occurrence: "2026-12-03" });
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Standup/)));
    fireEvent.click(await screen.findByRole("button", { name: "Delete…" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Delete this one" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("evt_000000000002", { scope: "this", occurrence: "2026-12-03" }));
  });

  it("steps the range and comes back to today", async () => {
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(feed([]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-03", to: "2027-01-02" }), expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-07", to: "2026-12-14" }), expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-11-30", to: "2026-12-07" }), expect.anything()));
  });

  it("says no account's calendar is connected, with where to add one", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], {}));
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText(/No account's calendar is connected/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add one in Settings" }).getAttribute("href")).toBe("#/settings/connections");
  });

  it("says when the calendar is switched off", async () => {
    vi.spyOn(api, "calendar").mockRejectedValue(new HttpError(409, "the calendar is switched off"));
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText("The calendar is switched off")).toBeTruthy();
  });
});

describe("Home's strip", () => {
  it("shows the rest of today and what is next, without schedules' runs", async () => {
    const lunch: CalendarItem = { ...invite, id: `google:${PERSONAL}/primary/l`, title: "Lunch with Sam", start: at("2026-12-04T12:00"), end: at("2026-12-04T13:00") };
    vi.spyOn(api, "calendar").mockResolvedValue(feed([standup, run, lunch]));
    render(<HomeStrip />);
    expect(await screen.findByText("Standup")).toBeTruthy();
    expect(screen.queryByText("Daily digest")).toBeNull();
    expect(screen.getByRole("link", { name: /^Next: Lunch with Sam/ }).getAttribute("href")).toBe("#/calendar?view=day&date=2026-12-04");
  });

  it("is not drawn while the calendar is off", async () => {
    const calendar = vi.spyOn(api, "calendar").mockRejectedValue(new HttpError(409, "off"));
    const { container } = render(<HomeStrip />);
    await waitFor(() => expect(calendar).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});

describe("schedules' runs counted only so far", () => {
  it("puts up no banner for a cap KOS reads to: the day itself says it", async () => {
    const busy = { id: "cron:day/5@2026-12-03", source: "cron" as const, kind: "run" as const, title: "Every minute", start: "2026-12-03T05:00:00Z", end: "2026-12-04T05:00:00Z", allDay: true, date: "2026-12-03", endDate: "2026-12-04", trust: "owner" as const, editable: false, jobId: 5, state: "scheduled" as const, tally: { total: 520, states: { scheduled: 520 }, more: true as const } };
    vi.spyOn(api, "calendar").mockResolvedValue({ ...feed([busy]), sources: { ...feed([]).sources, cron: { ok: true, truncated: [5], pastTruncated: true } } });
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText("520+ runs, all to come")).toBeTruthy();
    expect(document.querySelector(".cal-trouble")).toBeNull();
  });
});

describe("each account's calendar", () => {
  it("is a toggle of its own in the legend, in its colour, between KOS and Runs", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...invite, title: "Lunch" }, lecture]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(row(/^Lecture/)).toBeTruthy());
    const legend = screen.getByRole("group", { name: "What is shown" });
    expect([...legend.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["KOS", "Personal", "School", "Runs", "Tasks", "Done runs"]);
    const school = within(legend).getByRole("button", { name: "School" });
    expect(school.querySelector(".cal-dot")?.className).toContain("cal-tone--green");
    expect(row(/^Lecture/).className).toContain("cal-tone--green");
    fireEvent.click(school);
    expect(school.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("Lecture")).toBeNull();
    expect(screen.getByText("Lunch")).toBeTruthy();
  });

  it("says each account that may be out of date on its own, and the rest together, with Read again", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], { [PERSONAL]: fresh("Personal", "blue"), [SCHOOL]: { ...fresh("School", "green", "microsoft"), stale: true, error: "Microsoft \"School\"'s server is not running" } }));
    const refresh = vi.spyOn(api, "calendarRefresh").mockResolvedValue({ accounts: {} });
    render(<CalendarPage onOpenRun={() => undefined} />);
    const line = await screen.findByText(/School may be out of date: Microsoft "School"'s server is not running/);
    expect(line.closest(".cal-account")?.className).toContain("cal-account--stale");
    expect(screen.getByText(/^Personal read/)).toBeTruthy();
    expect(screen.queryByText(/^Personal and School/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read your accounts again" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("says an account that could not be read, the others read fine", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], { [PERSONAL]: { ...fresh("Personal", "blue"), ok: false, fetchedAt: null, error: "Google \"Personal\" needs reconnecting" }, [SCHOOL]: fresh("School", "green", "microsoft") }));
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText(/Personal could not be read: Google "Personal" needs reconnecting/)).toBeTruthy();
    expect(screen.getByText(/^School read/)).toBeTruthy();
  });
});

describe("a Microsoft account's event", () => {
  it("names its account, says it may be someone else's invite, and opens in Outlook by its own link only", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([lecture]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Lecture/)));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Event · School, Outlook calendar")).toBeTruthy();
    expect(within(sheet).getByText(/^From Outlook calendar, may be someone else's invite/)).toBeTruthy();
    expect(within(sheet).getByText("Read only here: change it in Outlook.")).toBeTruthy();
    const open = within(sheet).getByRole("link", { name: "Open in Outlook" });
    expect(open.getAttribute("href")).toBe("https://outlook.office.com/calendar/item/AAMk");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("makes no link of an address that only looks like Outlook's", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...lecture, link: "https://outlook.office.com.evil.example/calendar" }]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Lecture/)));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByRole("link", { name: /^Open in/ })).toBeNull();
    expect([...document.querySelectorAll("a")].some((a) => a.href.includes("evil.example"))).toBe(false);
  });
});
