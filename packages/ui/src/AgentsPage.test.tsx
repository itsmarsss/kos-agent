// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearToasts, ToastHost } from "@kos/kit";

import { api, type AgentInfo, type CronJob } from "./api.js";
import { AgentsPage, blobShown, liveState, runsWhen, upTo } from "./AgentsPage.js";

beforeAll(() => {
  // A desk: the pane beside the list.
  window.matchMedia = ((q: string) => ({ matches: /min-width/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

const blob = (over: Partial<AgentInfo>): AgentInfo =>
  ({ name: "recap", description: "", brief: "", path: "blobs/recap/blob.md", folder: "blobs/recap", updatedAt: 0, conversationId: "agent:recap", thread: { id: "agent:recap", activity: "idle", unread: false, updatedAt: Date.now(), lastSaid: "Done. The notes folder holds two files." }, ...over }) as AgentInfo;
const job = { id: 1, schedule: "0 17 * * 5", enabled: true, lastRunAt: 1, nextRunAt: null };

describe("a blob's line", () => {
  it("says its last run failed rather than quote a reply over failed steps", () => {
    expect(upTo(blob({ job: { ...job, lastOutcome: { status: "error", error: "Its one step failed. files.read: ENOENT: no such file or directory, open '/w/notes/todo.md'" } } }))).toBe("Its last run failed: There is no file or folder called “todo.md”.");
  });

  it("marks a reply from a run that finished with errors, and quotes a clean one", () => {
    expect(upTo(blob({ job: { ...job, lastOutcome: { status: "partial", error: "1 of 2 steps failed." } } }))).toMatch(/^With errors: “Done\. The notes folder holds two files\.” · /);
    expect(upTo(blob({ job: { ...job, lastOutcome: { status: "ok", error: null } } }))).toMatch(/^“Done\./);
  });

  it("says when it runs, paused after its schedule", () => {
    expect(runsWhen(blob({}))).toBe("When asked");
    expect(runsWhen(blob({ job: { ...job, enabled: false } }))).toMatch(/· paused$/);
  });
});

describe("a blob's live state", () => {
  it("is Working, Needs you, Failed or Off, and nothing for a quiet one", () => {
    const thread = (activity: "working" | "needs-you" | "error" | "idle") => ({ id: "agent:recap", activity, unread: false, updatedAt: 0, lastSaid: null });
    expect(liveState(blob({ thread: thread("working") }))?.word).toBe("Working");
    expect(liveState(blob({ thread: thread("needs-you") }))?.tone).toBe("needs");
    expect(liveState(blob({ thread: thread("idle"), job: { ...job, lastOutcome: { status: "error", error: "x" } } }))?.word).toBe("Failed");
    expect(liveState(blob({ thread: thread("idle"), job: { ...job, enabled: false } }))?.tone).toBe("off");
    expect(liveState(blob({ thread: thread("idle"), job }))).toBeNull();
  });

  it("filters by state and by the words searched for", () => {
    const working = blob({ name: "price-watch", description: "Flags a price jump", thread: { id: "x", activity: "working", unread: false, updatedAt: 0, lastSaid: null } });
    expect(blobShown(working, "working", "")).toBe(true);
    expect(blobShown(working, "needs", "")).toBe(false);
    expect(blobShown(working, "all", "price jump")).toBe(true);
    expect(blobShown(working, "all", "Price watch")).toBe(true);
    expect(blobShown(working, "all", "recap")).toBe(false);
    expect(blobShown(blob({ job }), "scheduled", "")).toBe(true);
    expect(blobShown(blob({ job: { ...job, enabled: false } }), "scheduled", "")).toBe(false);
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

async function page(onOpen = vi.fn()): Promise<{ onOpen: ReturnType<typeof vi.fn> }> {
  vi.spyOn(api, "agents").mockResolvedValue({ agents: BLOBS, invalid: [{ name: "broken", path: "blobs/broken/blob.md", reason: "no description" }] });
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
    fireEvent.click(show.getByRole("button", { name: "All 3" }));
    expect(within(screen.getByRole("list", { name: "Can't be read" })).getByText("Does not read as a blob: no description")).toBeTruthy();
  });

  it("searches from the bar, and says nothing matched with Clear filters", async () => {
    await page();
    fireEvent.change(screen.getByPlaceholderText("Search blobs"), { target: { value: "nothing like it" } });
    expect(screen.queryByRole("list", { name: "Yours" })).toBeNull();
    expect(screen.getByText("No blobs match these words and filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toHaveLength(3);
  });

  it("opens a row in the pane: what it is doing, its schedule, its last runs, its verbs and the danger line", async () => {
    const { onOpen } = await page();
    fireEvent.click(screen.getByRole("button", { name: "Recap" }));
    const pane = screen.getByRole("complementary", { name: "Recap" });
    expect(within(pane).getByText("Working now…")).toBeTruthy();
    expect(within(pane).getByText("The model route answered 529, overloaded")).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Run now" })).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(pane.querySelector(".detail-danger")?.textContent).toContain("Delete");
    fireEvent.click(within(pane).getByRole("button", { name: "Open its chat" }));
    expect(onOpen).toHaveBeenCalledWith("recap");
    fireEvent.click(within(pane).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary", { name: "Recap" })).toBeNull();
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

  it("asks before it deletes, and deletes only on the yes", async () => {
    const del = vi.spyOn(api, "deleteAgent").mockResolvedValue({ removed: "inbox-sorter" });
    await page();
    fireEvent.click(screen.getByRole("button", { name: "Inbox sorter" }));
    const pane = screen.getByRole("complementary", { name: "Inbox sorter" });
    fireEvent.click(within(pane.querySelector(".detail-danger") as HTMLElement).getByRole("button", { name: "Delete" }));
    expect(del).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete for good" }));
    });
    expect(del).toHaveBeenCalledWith("inbox-sorter");
  });
});
