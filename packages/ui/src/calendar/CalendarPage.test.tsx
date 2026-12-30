// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, HttpError } from "../api.js";
import { CalendarPage } from "./CalendarPage.js";
import { resetCalendarOn } from "./enabled.js";
import { HomeStrip } from "./HomeStrip.js";
import { MentionNames, toast } from "@kos/kit";
import type { CalendarAccountStatus, CalendarFeed, CalendarItem } from "@kos/shared/calendar";
import { DashboardRefs } from "../refs.js";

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

  it("says no account's calendar is connected as a warn chip, with where to connect one", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], {}));
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText("No account calendar")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Connect one" }).getAttribute("href")).toBe("#/settings/connections/accounts");
  });

  it("goes to a day picked in the title's month, shutting it and giving the focus back to the title", async () => {
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(feed([]));
    window.location.hash = "#/calendar?view=week&date=2026-12-03";
    render(<CalendarPage onOpenRun={() => undefined} />);
    const title = await screen.findByRole("button", { name: /Nov 30\s*–\s*Dec 6, 2026/ });
    fireEvent.click(title, { detail: 1 });
    const card = screen.getByRole("dialog", { name: /^About/ });
    expect(within(card).getByText("December 2026")).toBeTruthy();
    expect(card.querySelector("input")).toBeNull();
    // The focus opens on the day the span is on, so the arrows work at once.
    expect(document.activeElement?.getAttribute("data-day")).toBe("2026-12-03");
    fireEvent.click(within(card).getByRole("button", { name: /December 16, 2026/ }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-14", to: "2026-12-21" }), expect.anything()));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement?.textContent).toMatch(/Dec 14\s*–\s*20, 2026/);
  });

  it("leaves its keys to the title's month while it is open, and to an input method composing", async () => {
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(feed([]));
    window.location.hash = "#/calendar?view=week&date=2026-12-03";
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: /Nov 30\s*–\s*Dec 6, 2026/ }), { detail: 1 });
    const card = screen.getByRole("dialog");
    fireEvent.keyDown(card, { key: "m" });
    fireEvent.keyDown(document.body, { key: "j", isComposing: true });
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
    expect(calendar).not.toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-07" }), expect.anything());
    fireEvent.keyDown(document.body, { key: "m" });
    expect(screen.getByRole("button", { name: "Month" }).getAttribute("aria-pressed")).toBe("true");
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
    expect(row(/^Lecture/).closest("li")?.className).toContain("cal-tone--green");
    fireEvent.click(school);
    expect(school.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("Lecture")).toBeNull();
    expect(screen.getByText("Lunch")).toBeTruthy();
  });

  it("names the one account that may be out of date in a warn chip, whose card says why, the rest read, and Read again", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], { [PERSONAL]: fresh("Personal", "blue"), [SCHOOL]: { ...fresh("School", "green", "microsoft"), stale: true, error: "Microsoft \"School\"'s server is not running" } }));
    const refresh = vi.spyOn(api, "calendarRefresh").mockResolvedValue({ accounts: {} });
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "School may be out of date" }));
    const card = screen.getByRole("dialog", { name: "About Your accounts' calendars" });
    const line = within(card).getByText(/School may be out of date: Microsoft "School"'s server is not running/);
    expect(line.closest(".cal-account")?.className).toContain("cal-account--stale");
    expect(within(card).getByText(/^Personal read/)).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Read your accounts again" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("hands the focus from the card's Read again to the row's once the accounts read fine", async () => {
    const stale = feed([], { [PERSONAL]: fresh("Personal", "blue"), [SCHOOL]: { ...fresh("School", "green", "microsoft"), stale: true } });
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(stale);
    let settle: (v: { accounts: Record<string, CalendarAccountStatus> }) => void = () => undefined;
    vi.spyOn(api, "calendarRefresh").mockReturnValue(new Promise((r) => (settle = r)));
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "School may be out of date" }));
    const inCard = within(screen.getByRole("dialog")).getByRole("button", { name: "Read your accounts again" });
    inCard.focus();
    fireEvent.click(inCard);
    calendar.mockResolvedValue(feed([]));
    settle({ accounts: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Read your accounts again"));
    expect(document.activeElement?.closest(".cal-accounts")).not.toBeNull();
  });

  it("says how many accounts need a look, each one's sign-in lapsed said once, with where to sign in", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(
      feed([], { [PERSONAL]: { ...fresh("Google", "blue"), stale: true, signIn: true, error: "Google needs you to sign in again" }, [SCHOOL]: { ...fresh("School", "green", "microsoft"), stale: true, signIn: true } }),
    );
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "2 accounts need a look" }));
    const card = screen.getByRole("dialog");
    const google = within(card).getByText(/^Google needs you to sign in again\. Last read/);
    expect(google.closest(".cal-account")?.textContent).not.toMatch(/Google "Google"|out of date|answered with an error/);
    expect(within(card).getByText(/^Microsoft \(School\) needs you to sign in again/)).toBeTruthy();
    const links = within(card).getAllByRole("link", { name: "Sign in again" });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["#/settings/connections/accounts", "#/settings/connections/accounts"]);
  });

  it("says an account that could not be read, cutting a long label and error as text", async () => {
    const long = "Personal calendar of a very long label indeed, longer than a chip";
    vi.spyOn(api, "calendar").mockResolvedValue(feed([], { [PERSONAL]: { ...fresh(long, "blue"), ok: false, fetchedAt: null, error: `<b>${"x".repeat(400)}</b>` }, [SCHOOL]: fresh("School", "green", "microsoft") }));
    render(<CalendarPage onOpenRun={() => undefined} />);
    const chip = await screen.findByRole("button", { name: /could not be read$/ });
    expect(chip.textContent).toMatch(/^Personal calendar of a very lon…/);
    fireEvent.click(chip);
    const card = screen.getByRole("dialog");
    expect(card.querySelector("b")).toBeNull();
    const line = within(card).getByText(/could not be read: <b>x+…/);
    expect(line.textContent!.length).toBeLessThan(260);
    expect(within(card).getByText(/^School read/)).toBeTruthy();
  });

  it("says when the accounts were read, all fine, with Read again at the row's end, which rests a moment after a read", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([]));
    const refresh = vi.spyOn(api, "calendarRefresh").mockResolvedValue({ accounts: {} });
    render(<CalendarPage onOpenRun={() => undefined} />);
    expect(await screen.findByText(/^Read/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /need a look|out of date/ })).toBeNull();
    const again = screen.getByRole("button", { name: "Read your accounts again" }) as HTMLButtonElement;
    fireEvent.click(again);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: "Read your accounts again" }).getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByRole("button", { name: "Read your accounts again" }).title).toBe("Read just now");
    fireEvent.click(screen.getByRole("button", { name: "Read your accounts again" }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("leads a later day of an event past midnight with when it ends there", async () => {
    const late: CalendarItem = { ...standup, id: "local:evt_000000000007", title: "Night bake", recurrence: undefined, occurrence: undefined, start: at("2026-12-03T22:00"), end: at("2026-12-04T01:00") };
    vi.spyOn(api, "calendar").mockResolvedValue(feed([late]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Night bake/ })).toHaveLength(2));
    const leads = [...document.querySelectorAll(".cal-agenda-when")].map((n) => n.textContent);
    expect(leads).toHaveLength(2);
    expect(leads[0]).toMatch(/^10:00\b/);
    expect(leads[1]).toMatch(/^Until 1:00\b/);
  });
});

describe("the calendar on a phone", () => {
  let was: typeof window.matchMedia;
  beforeEach(() => {
    was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("max-width"), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    window.location.hash = "#/calendar";
  });
  afterEach(() => {
    window.matchMedia = was;
  });

  it("opens as the list under a week strip, a day pressed starting the list there and the arrows stepping a week", async () => {
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(feed([standup]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-03", to: "2027-01-02" }), expect.anything()));
    const strip = screen.getByRole("group", { name: /^Week of Monday, November 30, 2026/ });
    const days = within(strip).getAllByRole("button");
    expect(days).toHaveLength(7);
    const today = within(strip).getByRole("button", { name: /December 3, 2026, today/ });
    expect([today.getAttribute("aria-pressed"), today.getAttribute("aria-current")]).toEqual(["true", "date"]);
    fireEvent.click(within(strip).getByRole("button", { name: /December 5, 2026/ }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-05", to: "2027-01-04" }), expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-12" }), expect.anything()));
    expect(screen.getByRole("group", { name: /^Week of Monday, December 7, 2026/ })).toBeTruthy();
  });

  it("swaps the list for three days in one tap, and keeps the layers behind the bar's menu", async () => {
    const calendar = vi.spyOn(api, "calendar").mockResolvedValue(feed([standup, lecture]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(row(/^Standup/)).toBeTruthy());
    expect(screen.queryByRole("group", { name: "What is shown" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 3 days" }));
    await waitFor(() => expect(calendar).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-12-03", to: "2026-12-06" }), expect.anything()));
    expect(screen.queryByRole("group", { name: /^Week of/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Show list" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Show the layers" }));
    const school = within(screen.getByRole("group", { name: "What is shown" })).getByRole("button", { name: "School" });
    fireEvent.click(school);
    await waitFor(() => expect(document.querySelector('[aria-label^="Lecture"]')).toBeNull());
  });

  it("says why a long press's Delete was refused, with no sheet open to say it in", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...standup, id: "local:evt_000000000009", title: "Dentist", recurrence: undefined, occurrence: undefined, eventId: "evt_000000000009", start: at("2026-12-03T15:00"), end: at("2026-12-03T16:00") }]));
    vi.spyOn(api, "calendarRemove").mockRejectedValue(new Error("the calendar is read only"));
    const said = vi.spyOn(toast, "error");
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: /^More for .*Dentist/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByText("Delete “Dentist” from the calendar?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringMatching(/the calendar is read only/i)));
  });

  it("calls a blob's schedule by one name, in the list and in the hours", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...run, id: "cron:17@x", title: "blob.price-watch", jobId: 17, blob: "price-watch", start: at("2026-12-03T17:00") }]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(document.querySelector(".cal-agenda-title")?.textContent).toBe("Price watch"));
    fireEvent.click(screen.getByRole("button", { name: "Show 3 days" }));
    await waitFor(() => expect(document.querySelector(".cal-block .chip-ref--blob")?.textContent).toBe("Price watch"));
  });

  it("opens Home's strip on the list, a phone's calendar", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([standup]));
    render(<HomeStrip />);
    expect((await screen.findByRole("link", { name: "Calendar" })).getAttribute("href")).toBe("#/calendar?view=agenda&date=2026-12-03");
  });
});

describe("a Microsoft account's event", () => {
  it("names its account, says it may be someone else's invite, and opens in Outlook by its own link only", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([lecture]));
    render(<CalendarPage onOpenRun={() => undefined} />);
    fireEvent.click(await waitFor(() => row(/^Lecture/)));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Event · School, Outlook calendar")).toBeTruthy();
    expect(within(sheet).getByText(/^From Outlook calendar\. Text here may come from whoever sent an invite/)).toBeTruthy();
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

describe("whose work an item is", () => {
  const watch: CalendarItem = { ...run, id: "cron:17@x", title: "blob.watch", jobId: 17, blob: "watch", start: at("2026-12-03T17:00") };
  const digest: CalendarItem = { ...run, id: "cron:8@x", title: "School digest", jobId: 8, project: "school", start: at("2026-12-03T19:00") };
  const made: CalendarItem = { ...standup, id: "local:evt_000000000009", title: "Dentist", recurrence: undefined, occurrence: undefined, eventId: "evt_000000000009", start: at("2026-12-03T15:00"), end: at("2026-12-03T16:00"), chat: "chat_abc" };
  const names = (kind: string, id: string): string | undefined => (kind === "project" && id === "school" ? "School" : kind === "chat" && id === "chat_abc" ? "Dentist plans" : undefined);
  const page = (): ReturnType<typeof render> =>
    render(
      <DashboardRefs>
        <MentionNames resolve={names}>
          <CalendarPage onOpenRun={() => undefined} />
        </MentionNames>
      </DashboardRefs>,
    );

  it("draws a blob's own schedule as the blob's mention, never 'blob.watch', and no link inside the row", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([watch, digest]));
    const { container } = page();
    const watchRow = await waitFor(() => row(/^watch's schedule, /));
    const chip = watchRow.querySelector(".chip-ref--blob");
    expect(chip?.textContent).toBe("watch");
    expect(chip?.querySelector(".blob")).toBeTruthy();
    expect(watchRow.textContent).not.toContain("blob.watch");
    expect(container.querySelector("button a, a button")).toBeNull();
    // A project's run keeps its title; its project is said in its sheet.
    expect(row(/^School digest/).querySelector(".chip-ref")).toBeNull();
  });

  it("names the blob, project and chat in the sheet as mentions that lead to them", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([watch, digest, made]));
    vi.spyOn(api, "calendarDetail").mockRejectedValue(new Error("none"));
    vi.spyOn(api, "calendarEvent").mockRejectedValue(new Error("none"));
    page();
    fireEvent.click(await waitFor(() => row(/^watch's schedule/)));
    let sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("heading", { name: "watch's schedule" })).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: /watch/ }).getAttribute("href")).toBe("#/blobs/watch");
    cleanup();
    page();
    fireEvent.click(await waitFor(() => row(/^School digest/)));
    sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("link", { name: "School" }).getAttribute("href")).toBe("#/project/school");
    cleanup();
    page();
    fireEvent.click(await waitFor(() => row(/^Dentist/)));
    sheet = await screen.findByRole("dialog");
    const chat = within(sheet).getByRole("link", { name: "Dentist plans" });
    expect(chat.getAttribute("href")).toBe("#/chats/chat_abc");
    expect(chat.closest("p")?.textContent).toBe("Last changed by KOS, inDentist plans");
  });

  it("shows the blob's mention on Home's band", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed([{ ...made, chat: undefined, blob: "watch", title: "Check the feeds" }]));
    render(<HomeStrip />);
    const item = await screen.findByRole("link", { name: /^Check the feeds/ });
    expect(item.querySelector(".chip-ref--blob")?.textContent).toBe("watch");
    expect(item.querySelector("a")).toBeNull();
  });
});

describe("a calendar with many schedules", () => {
  const runs = (jobs: number, perDay: number): CalendarItem[] =>
    Array.from({ length: 30 }, (_, d) => {
      const day = new Date(Date.UTC(2026, 11, 3 + d)).toISOString().slice(0, 10);
      return Array.from({ length: jobs }, (_, j) =>
        Array.from({ length: perDay }, (_, k): CalendarItem => ({ id: `cron:${j}@${day}T${k}`, source: "cron", kind: "run", title: `Schedule ${j}`, start: at(`${day}T${String(6 + k).padStart(2, "0")}:00`), end: null, allDay: false, trust: "owner", editable: false, jobId: j, state: "scheduled" })),
      ).flat();
    }).flat();

  it("draws a month of seventy schedules in a few hundred nodes, a day at a time, the rest on Later days", async () => {
    vi.spyOn(api, "calendar").mockResolvedValue(feed(runs(70, 3)));
    const { container } = render(<CalendarPage onOpenRun={() => undefined} />);
    await waitFor(() => expect(container.querySelector(".cal-agenda")).not.toBeNull());
    const nodes = container.querySelectorAll(".cal-agenda *").length;
    expect(nodes).toBeLessThan(1000);
    const groups = (): number => container.querySelectorAll(".cal-agenda .list-rows-section").length;
    const first = groups();
    expect(first).toBeLessThan(30);
    expect(screen.getAllByRole("button", { name: /^Schedule 0, .*3 runs that day/ }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Later days" }));
    expect(groups()).toBeGreaterThan(first);
    // The focus goes to the first row drawn, in the first new day.
    const firstNew = container.querySelectorAll(".cal-agenda .list-rows-section")[first]!;
    await waitFor(() => expect(firstNew.contains(document.activeElement)).toBe(true));
    // A day's other schedules open from their fold.
    fireEvent.click(screen.getAllByRole("button", { name: /^195 more runs of 65 schedules/ })[0]!);
    expect(screen.getAllByRole("button", { name: /^Schedule 69, / }).length).toBeGreaterThan(0);
  }, 20_000);

  it("keeps the feed as it was when a read again brings the same, and each unchanged item when one changes", async () => {
    const { steady } = await import("./CalendarPage.js");
    const one = feed([standup, run]);
    const again = JSON.parse(JSON.stringify(one)) as CalendarFeed;
    expect(steady(one, again)).toBe(one);
    const moved = JSON.parse(JSON.stringify(one)) as CalendarFeed;
    moved.items[1] = { ...moved.items[1]!, start: at("2026-12-03T19:00") };
    const next = steady(one, moved);
    expect(next).not.toBe(one);
    expect(next.items[0]).toBe(one.items[0]);
    expect(next.items[1]).not.toBe(one.items[1]);
  });
});
