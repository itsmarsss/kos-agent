// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearToasts, ToastHost } from "@kos/kit";

import { api, type AgentInfo, type CronJob } from "./api.js";
import { AgentsPage, blobShown, byState, rowTime, runsWhen, viewOf } from "./AgentsPage.js";
import { blobChip, cronsById, nowLine, tookWords } from "./blobstate.js";

beforeAll(() => {
  // A desk: the pane beside the list.
  window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
  // The blob left open is in the address: not the next test's.
  window.history.replaceState(null, "", "/");
});

const blob = (over: Partial<AgentInfo>): AgentInfo =>
  ({ name: "recap", description: "", brief: "", path: "blobs/recap/blob.md", folder: "blobs/recap", updatedAt: 0, conversationId: "agent:recap", thread: { id: "agent:recap", activity: "idle", unread: false, updatedAt: Date.now(), lastSaid: "Done. The notes folder holds two files." }, ...over }) as AgentInfo;
const job = { id: 1, schedule: "0 17 * * 5", enabled: true, lastRunAt: 1, nextRunAt: null };

const view = (a: AgentInfo, crons: CronJob[] = []) => viewOf(a, cronsById(crons));
const line = (a: AgentInfo, crons: CronJob[] = []): string => {
  const v = view(a, crons);
  return nowLine(a, v.state, v.last);
};
const thread = (activity: "working" | "needs-you" | "error" | "idle", lastSaid: string | null = null) => ({ id: "agent:recap", activity, unread: false, updatedAt: 0, lastSaid });
const failedRun = (id: number) => [{ id, name: "blob.recap", schedule: "0 17 * * 5", type: "self_prompt", enabled: true, lastRuns: [{ id: 3, kind: "agent:recap", status: "error", error: "The model route answered 529, overloaded", startedAt: 1_000, durationMs: 500 }] }] as CronJob[];

describe("a blob's line", () => {
  it("says its last run failed rather than quote a reply over failed steps", () => {
    expect(line(blob({ job: { ...job, lastOutcome: { status: "error", error: "Its one step failed. files.read: ENOENT: no such file or directory, open '/w/notes/todo.md'" } } }))).toBe("Its last run failed: There is no file or folder called “todo.md”.");
  });

  it("marks a reply from a run that finished with errors, and quotes a clean one", () => {
    expect(line(blob({ job: { ...job, lastOutcome: { status: "partial", error: "1 of 2 steps failed." } } }))).toMatch(/^With errors: “Done\. The notes folder holds two files\.” · /);
    expect(line(blob({ job: { ...job, lastOutcome: { status: "ok", error: null } } }))).toMatch(/^“Done\./);
  });

  it("says when it runs, off after its schedule", () => {
    expect(runsWhen(blob({}))).toBe("When asked");
    expect(runsWhen(blob({ job: { ...job, enabled: false } }))).toMatch(/· off$/);
  });

  it("says how long a run took in a few words", () => {
    expect([500, 9_000, 42_000, 64_000, 120_000].map(tookWords)).toEqual(["took under 1 s", "took 9 s", "took 42 s", "took 1 min", "took 2 min"]);
  });
});

describe("a blob's state", () => {
  it("is Working, Needs you, Failed or Off, and nothing for a quiet one", () => {
    const chip = (a: AgentInfo, crons: CronJob[] = []) => blobChip(view(a, crons).state);
    expect(chip(blob({ thread: thread("working") }))?.word).toBe("Working");
    expect(chip(blob({ thread: thread("needs-you") }))?.tone).toBe("needs");
    expect(chip(blob({ thread: thread("idle"), job: { ...job, lastOutcome: { status: "error", error: "x" } } }))?.word).toBe("Failed");
    expect(chip(blob({ thread: thread("idle"), job: { ...job, enabled: false } }))?.word).toBe("Off");
    expect(chip(blob({ thread: thread("idle"), job }))).toBeNull();
  });

  it("reads a failed run from the schedule's runs, though the job's own last-run time is unset", () => {
    const v = view(blob({ thread: thread("idle", "Done."), job: { ...job, id: 4, lastRunAt: null } }), failedRun(4));
    expect(v.state).toBe("failed");
    expect(v.last).toMatchObject({ at: 1_000, failed: true });
    expect(nowLine(v.blob, v.state, v.last)).toBe("Its last run failed: The model was busy. Try again in a minute.");
    expect(rowTime(v)).toBe(1_000);
  });

  it("does not date a failed run by the success before it when there is no record of the failed one", () => {
    const v = view(blob({ job: { ...job, lastRunAt: 5_000, lastOutcome: { status: "error", error: "boom" } } }));
    expect(v.last).toMatchObject({ at: null, failed: true });
    expect(rowTime(v)).toBeNull();
  });

  it("dates a row by its last run, or for a blob with no schedule by when it last spoke, never by a thread touched without a word", () => {
    expect(rowTime(view(blob({ job: { ...job, lastRunAt: 5_000 }, thread: { ...thread("working"), updatedAt: 9_000 } })))).toBe(5_000);
    expect(rowTime(view(blob({ thread: { ...thread("idle", "Sorted."), updatedAt: 7_000 } })))).toBe(7_000);
    expect(rowTime(view(blob({ thread: { ...thread("working"), updatedAt: 7_000 } })))).toBeNull();
  });

  it("filters by state and by the words searched for, Failed under Needs you and paused ones on a schedule", () => {
    const working = view(blob({ name: "price-watch", description: "Flags a price jump", thread: { ...thread("working") } }));
    expect(blobShown(working, "working", "")).toBe(true);
    expect(blobShown(working, "needs", "")).toBe(false);
    expect(blobShown(working, "all", "price jump")).toBe(true);
    expect(blobShown(working, "all", "Price watch")).toBe(true);
    expect(blobShown(working, "all", "recap")).toBe(false);
    expect(blobShown(view(blob({ job })), "scheduled", "")).toBe(true);
    expect(blobShown(view(blob({ job: { ...job, enabled: false } })), "scheduled", "")).toBe(true);
    expect(blobShown(view(blob({ thread: thread("error") })), "needs", "")).toBe(true);
  });

  it("orders working, then waiting, then failed, then the rest by name", () => {
    const v = (name: string, activity: "working" | "needs-you" | "error" | "idle") => view(blob({ name, thread: { ...thread(activity), id: name } }));
    expect([v("zed", "idle"), v("amy", "idle"), v("bob", "error"), v("cat", "needs-you"), v("dan", "working")].sort(byState).map((x) => x.blob.name)).toEqual(["dan", "cat", "bob", "amy", "zed"]);
  });
});

const BLOBS: AgentInfo[] = [
  blob({ name: "recap", description: "Writes a short recap of the day", job: { id: 7, schedule: "0 18 * * *", enabled: true, lastRunAt: Date.now() - 3_600_000, nextRunAt: null }, thread: { id: "agent:recap", activity: "working", unread: false, updatedAt: Date.now(), lastSaid: null } }),
  blob({ name: "price-watch", conversationId: "agent:price-watch", description: "Flags a supplier price jump", job: { id: 8, schedule: "0 9 * * 1", enabled: true, lastRunAt: null, nextRunAt: null }, thread: { id: "agent:price-watch", activity: "needs-you", unread: true, updatedAt: Date.now(), lastSaid: null } }),
  blob({ name: "inbox-sorter", conversationId: "agent:inbox-sorter", description: "Sorts new mail" }),
];
const CRONS = [{ id: 7, name: "blob.recap", schedule: "0 18 * * *", type: "self_prompt", enabled: true, lastRuns: [{ id: 3, kind: "agent:recap", status: "error", error: "The model route answered 529, overloaded", startedAt: Date.now() - 86_400_000, durationMs: 9000 }] }] as CronJob[];

const press = (key: string, init: KeyboardEventInit = {}): void => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
};

async function page(onOpen = vi.fn(), blobs = BLOBS): Promise<{ onOpen: ReturnType<typeof vi.fn> }> {
  vi.spyOn(api, "agents").mockResolvedValue({ agents: blobs, invalid: [{ name: "broken", path: "blobs/broken/blob.md", reason: "no description" }] });
  render(
    <>
      <AgentsPage onOpen={onOpen} onChanged={() => undefined} crons={CRONS} />
      <ToastHost />
    </>,
  );
  await screen.findByRole("list", { name: "Yours" });
  return { onOpen };
}

const names = (): string[] => within(screen.getByRole("list", { name: "Yours" })).getAllByRole("listitem").map((li) => li.getAttribute("data-row-id") ?? "");

describe("the Blobs page", () => {
  it("lists a row per blob with its live state, filters with counts, and the unreadable apart", async () => {
    await page();
    expect(names()).toEqual(["recap", "price-watch", "inbox-sorter"]);
    const recap = screen.getByRole("list", { name: "Yours" }).querySelector('[data-row-id="recap"]')!;
    expect(recap.querySelector(".status-chip")?.textContent).toBe("Working");
    expect(recap.querySelector(".status-chip")?.getAttribute("role")).toBeNull();
    const show = within(screen.getByRole("group", { name: "Show" }));
    fireEvent.click(show.getByRole("button", { name: "Needs you 1" }));
    expect(names()).toEqual(["price-watch"]);
    fireEvent.click(show.getByRole("button", { name: "All 4" }));
    expect(within(screen.getByRole("list", { name: "Can't be read" })).getByText("Does not read as a blob: no description")).toBeTruthy();
  });

  it("searches from the bar, and says nothing matched with Clear filters", async () => {
    await page();
    fireEvent.change(screen.getByPlaceholderText("Search blobs"), { target: { value: "nothing like it" } });
    expect(screen.queryByRole("list", { name: "Yours" })).toBeNull();
    expect(screen.getByText("No blobs match “nothing like it” and these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toHaveLength(3);
  });

  it("counts what the search leaves, hides the unreadable under a filter, and walks to them with j", async () => {
    await page();
    const show = within(screen.getByRole("group", { name: "Show" }));
    fireEvent.change(screen.getByPlaceholderText("Search blobs"), { target: { value: "price" } });
    expect(show.getByRole("button", { name: "All 1" })).toBeTruthy();
    expect(show.getByRole("button", { name: "Working 0" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Can't be read" })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Search blobs"), { target: { value: "" } });
    fireEvent.click(show.getByRole("button", { name: "Working 1" }));
    expect(screen.queryByRole("list", { name: "Can't be read" })).toBeNull();
    fireEvent.click(show.getByRole("button", { name: "All 4" }));
    for (let i = 0; i < 4; i++) press("j");
    expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("blobs/broken/blob.md");
  });

  it("clears the search with Escape and gives the focus back to the list", async () => {
    await page();
    const field = screen.getByPlaceholderText("Search blobs");
    fireEvent.change(field, { target: { value: "price" } });
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect((field as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("price-watch"));
    press("j");
    expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("inbox-sorter");
  });

  it("says how a run went once it has, not that it began", async () => {
    const run = vi.spyOn(api, "runAgent").mockResolvedValue({ ok: false, error: "the model route answered 529" });
    await page();
    fireEvent.click(screen.getByRole("button", { name: "Recap" }));
    const pane = screen.getByRole("complementary", { name: "Recap" });
    await act(async () => {
      fireEvent.click(within(pane).getByRole("button", { name: "Run now" }));
    });
    expect(run).toHaveBeenCalledWith("recap");
    expect(await screen.findByText("Recap failed")).toBeTruthy();
    expect(screen.queryByText(/is running|Recap ran/)).toBeNull();
    run.mockResolvedValue({ ok: true });
    await act(async () => {
      fireEvent.click(within(pane).getByRole("button", { name: "Run now" }));
    });
    expect(await screen.findByText("Recap ran")).toBeTruthy();
  });

  it("says one state in the row, the pane's head, the Now line and the Last run fact", async () => {
    vi.spyOn(api, "agents").mockResolvedValue({ agents: [blob({ name: "recap", job: { ...job, id: 4, lastRunAt: null }, thread: { ...thread("idle", "Done.") } })], invalid: [] });
    render(<AgentsPage onOpen={vi.fn()} onChanged={() => undefined} crons={failedRun(4)} />);
    await screen.findByRole("list", { name: "Yours" });
    const row = screen.getByRole("list", { name: "Yours" }).querySelector('[data-row-id="recap"]')!;
    expect(row.querySelector(".status-chip")?.textContent).toBe("Failed");
    fireEvent.click(screen.getByRole("button", { name: "Recap" }));
    const pane = screen.getByRole("complementary", { name: "Recap" });
    expect(pane.querySelector(".pane-head .status-chip")?.textContent).toBe("Failed");
    expect(within(pane).queryByText("On")).toBeNull();
    expect(pane.querySelector(".blob-now")?.textContent).toBe("Its last run failed: The model was busy. Try again in a minute.");
    expect(pane.querySelector(".list-facts")?.textContent).toMatch(/Last run.*failed/);
  });

  it("says once in a row that a blob is off, and in its pane has nothing next, whatever time its schedule kept", async () => {
    const off = { ...BLOBS[1]!, thread: { ...BLOBS[1]!.thread!, activity: "idle" as const }, job: { ...BLOBS[1]!.job!, enabled: false, nextRunAt: Date.now() + 86_400_000 } };
    await page(vi.fn(), [off]);
    const row = document.querySelector<HTMLElement>('[data-row-id="price-watch"]')!;
    expect(row.textContent!.match(/off\b/gi)).toEqual(["Off"]);
    expect(row.querySelector(".list-row-meta")?.lastElementChild?.textContent).toMatch(/^Every Monday at /);
    fireEvent.click(screen.getByRole("button", { name: "Price watch" }));
    const pane = screen.getByRole("complementary", { name: "Price watch" });
    expect(within(pane).queryByText("Next")).toBeNull();
    expect(within(pane).getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  it("opens a row in the pane: what it is doing, its schedule, its last runs, its verbs and the danger line", async () => {
    const { onOpen } = await page();
    fireEvent.click(screen.getByRole("button", { name: "Recap" }));
    const pane = screen.getByRole("complementary", { name: "Recap" });
    expect(within(pane).getByText("Working now…")).toBeTruthy();
    expect(within(pane).getByText("The model was busy. Try again in a minute.")).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Run now" })).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(within(pane).getByText("Next")).toBeTruthy();
    expect(pane.querySelector(".list-pane-danger")?.textContent).toContain("Delete");
    fireEvent.click(within(pane).getByRole("button", { name: "Open its chat" }));
    expect(onOpen).toHaveBeenCalledWith("recap");
    fireEvent.click(within(pane).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary", { name: "Recap" })).toBeNull();
  });

  it("keeps the pane beside the list through New blob and its Cancel, and shuts it on Back to the list's own address", async () => {
    const go = (hash: string): void => {
      window.history.replaceState(null, "", hash);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    const at = (open?: string): ReactElement => <AgentsPage open={open} onOpen={() => undefined} onChanged={() => undefined} crons={CRONS} />;
    window.history.replaceState(null, "", "#/blobs?open=recap");
    vi.spyOn(api, "agents").mockResolvedValue({ agents: BLOBS, invalid: [] });
    try {
      const view = render(at());
      await screen.findByRole("complementary", { name: "Recap" });
      // New blob has an address of its own, with no `?open=`.
      act(() => {
        go("#/blobs/new");
        view.rerender(at("new"));
      });
      fireEvent.click(within(screen.getByRole("dialog", { name: "New blob" })).getByRole("button", { name: "Cancel" }));
      expect(window.location.hash).toBe("#/blobs");
      act(() => view.rerender(at()));
      expect(screen.getByRole("complementary", { name: "Recap" })).toBeTruthy();
      await waitFor(() => expect(window.location.hash).toBe("#/blobs?open=recap"));
      // Back onto the list's own entry shuts it.
      act(() => go("#/blobs"));
      expect(screen.queryByRole("complementary", { name: "Recap" })).toBeNull();
    } finally {
      window.history.replaceState(null, "", "#");
    }
  });

  it("walks the rows with j and k, opens with Enter, shuts with Escape, and o opens the chat", async () => {
    const { onOpen } = await page();
    press("j");
    press("j");
    press("Enter");
    expect(screen.getByRole("complementary", { name: "Price watch" })).toBeTruthy();
    press("Escape");
    expect(screen.queryByRole("complementary")).toBeNull();
    press("o");
    expect(onOpen).toHaveBeenCalledWith("price-watch");
  });

  it("chooses with x, swaps the filters for the BulkBar, and pauses with an Undo", async () => {
    const enable = vi.spyOn(api, "setCronEnabled").mockResolvedValue({ id: 7, enabled: false });
    await page();
    press("j");
    press("x");
    press("j");
    press("X", { shiftKey: true });
    const bulk = screen.getByRole("toolbar", { name: "2 blobs chosen" });
    expect(screen.queryByRole("group", { name: "Show" })).toBeNull();
    await act(async () => {
      fireEvent.click(within(bulk).getByRole("button", { name: "Pause" }));
    });
    expect(enable.mock.calls.map((c) => c.join(":")).sort()).toEqual(["7:false", "8:false"]);
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(screen.getByText("Paused 2 blobs")).toBeTruthy();
    await act(async () => {
      fireEvent.click(undo);
    });
    await waitFor(() => expect(enable.mock.calls.filter((c) => c[1] === true)).toHaveLength(2));
    press("Escape");
    expect(screen.getByRole("group", { name: "Show" })).toBeTruthy();
  });

  it("says which pauses went through when some fail, and undoes only those", async () => {
    const enable = vi.spyOn(api, "setCronEnabled").mockImplementation(async (id: number, on: boolean) => {
      if (id === 8 && !on) throw new Error("the scheduler is busy");
      return { id, enabled: on };
    });
    await page();
    press("j");
    press("x");
    press("J", { shiftKey: true });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("toolbar", { name: "2 blobs chosen" })).getByRole("button", { name: "Pause" }));
    });
    expect(await screen.findByText("Paused 1 of 2; 1 failed")).toBeTruthy();
    expect(screen.getByText(/scheduler is busy/i)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });
    await waitFor(() => expect(enable.mock.calls.filter((c) => c[1] === true).map((c) => c[0])).toEqual([7]));
  });

  it("says how many it deleted when some fail, drops the deleted from the choice and keeps the failed chosen", async () => {
    const deleted = new Set<string>();
    vi.spyOn(api, "deleteAgent").mockImplementation(async (name: string) => {
      if (name === "price-watch") throw new Error("the file is locked");
      deleted.add(name);
      return { removed: name };
    });
    await page();
    vi.spyOn(api, "agents").mockImplementation(async () => ({ agents: BLOBS.filter((a) => !deleted.has(a.name)), invalid: [] }));
    press("j");
    press("x");
    press("J", { shiftKey: true });
    const bulk = screen.getByRole("toolbar", { name: "2 blobs chosen" });
    fireEvent.click(within(bulk).getByRole("button", { name: "Delete" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete all 2" }));
    });
    expect(await screen.findByText("Deleted 1 of 2; 1 failed")).toBeTruthy();
    expect(deleted).toEqual(new Set(["recap"]));
    const left = await screen.findByRole("toolbar", { name: "1 blob chosen" });
    expect(left).toBeTruthy();
    expect(names()).toEqual(["price-watch", "inbox-sorter"]);
    expect(screen.getByRole("list", { name: "Yours" }).querySelector('[data-row-id="price-watch"]')?.classList.contains("is-chosen")).toBe(true);
  });

  it("runs an Undo pressed while another change is going once that change is done", async () => {
    let release: () => void = () => undefined;
    const enable = vi.spyOn(api, "setCronEnabled").mockImplementation(async (id: number, on: boolean) => ({ id, enabled: on }));
    await page();
    fireEvent.click(screen.getByRole("button", { name: "Recap" }));
    const pane = screen.getByRole("complementary", { name: "Recap" });
    await act(async () => {
      fireEvent.click(within(pane).getByRole("button", { name: "Pause" }));
    });
    const undo = await screen.findByRole("button", { name: "Undo" });
    // Something else is in flight when Undo is pressed.
    enable.mockImplementationOnce(() => new Promise((r) => (release = () => r({ id: 8, enabled: false }))));
    await act(async () => {
      fireEvent.click(screen.getByRole("list", { name: "Yours" }).querySelector('[data-row-id="price-watch"] [data-row-main]')!);
    });
    const other = screen.getByRole("complementary", { name: "Price watch" });
    await act(async () => {
      fireEvent.click(within(other).getByRole("button", { name: "Pause" }));
    });
    await act(async () => {
      fireEvent.click(undo);
    });
    expect(enable.mock.calls.filter((c) => c[1] === true)).toHaveLength(0);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(enable.mock.calls.filter((c) => c[1] === true).map((c) => c[0])).toEqual([7]));
  });

  it("gives the focus to the list after Escape clears a search that matched nothing", async () => {
    await page();
    const field = screen.getByPlaceholderText("Search blobs");
    fireEvent.change(field, { target: { value: "nothing like it" } });
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("recap"));
  });

  it("asks before it deletes, and deletes only on the yes", async () => {
    const del = vi.spyOn(api, "deleteAgent").mockResolvedValue({ removed: "inbox-sorter" });
    await page();
    fireEvent.click(screen.getByRole("button", { name: "Inbox sorter" }));
    const pane = screen.getByRole("complementary", { name: "Inbox sorter" });
    fireEvent.click(within(pane.querySelector(".list-pane-danger") as HTMLElement).getByRole("button", { name: "Delete" }));
    expect(del).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete for good" }));
    });
    expect(del).toHaveBeenCalledWith("inbox-sorter");
  });
});
