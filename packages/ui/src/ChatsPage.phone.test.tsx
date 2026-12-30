// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOX_SETTLE_MS } from "@kos/shared";
import { clearToasts, LONG_PRESS_MS, ToastHost } from "@kos/kit";

import { api, type Conversation, type CronJob, type Project } from "./api.js";
import { resetReach } from "./reach.js";
import { chatDrafts, ChatsPage, chatUnsent, type ChatsPageProps } from "./ChatsPage.js";

/** The chats on a phone (docs/design.md, Chat): one list, its chips and ⋯, Archived as a page, one long press, and New chat as a chat. */

const wide = window.matchMedia;
vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
Element.prototype.animate ??= (() => ({ finished: Promise.resolve(), cancel() {}, addEventListener() {} })) as never;
beforeEach(() => {
  window.location.hash = "#/chats";
  // Every read not answered below is answered with nothing: refused, KOS would be out of reach.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  resetReach();
  window.matchMedia = ((q: string) => ({ matches: /max-width: (640|860)px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  vi.spyOn(api, "conversation").mockImplementation(async (id: string) => ({ id, messages: [], pending: [], events: [] }) as never);
  vi.spyOn(api, "message").mockResolvedValue({} as Awaited<ReturnType<typeof api.message>>);
  vi.spyOn(api, "conversations").mockResolvedValue([...CHATS, chat("old", { title: "Old lamp", archived: true })]);
});
afterEach(() => {
  cleanup();
  clearToasts();
  chatDrafts.boxes.clear();
  chatUnsent.clear();
  vi.restoreAllMocks();
  window.matchMedia = wide;
});

const chat = (id: string, over: Partial<Conversation> = {}): Conversation => ({ id, userId: "owner", title: id, channel: null, createdAt: 1, updatedAt: 1, archived: false, brief: null, toolAllow: null, projectSlug: null, kind: "chat", activity: "idle", ...over });
const KOS = chat("primary:owner", { kind: "orchestrator", title: "KOS" });
const CHATS = [
  KOS,
  chat("surface:discord", { kind: "surface", title: "discord", channel: "discord", updatedAt: 40 }),
  chat("trains", { title: "Trains", updatedAt: 50 }),
  chat("project:garden", { kind: "project", title: "Garden", projectSlug: "garden", updatedAt: 60 }),
  chat("cron:4", { kind: "schedule", title: "Morning brief", updatedAt: 90, unread: true }),
];
const GARDEN = { slug: "garden", name: "Garden", type: "tracker", status: "active", description: null, colour: null, lastTouchedAt: 1 } as unknown as Project;
const MAINTENANCE = { ...GARDEN, slug: "maintenance", name: "Maintenance", type: "system" };
const JOB = { id: 4, name: "Morning brief", enabled: true } as unknown as CronJob;

function page(over: Partial<ChatsPageProps> = {}): Record<"onOpen" | "onOpenProject" | "onEditCron" | "onDeleteProject", ReturnType<typeof vi.fn>> & { again: (more: Partial<ChatsPageProps>) => void } {
  const did = { onOpen: vi.fn(), onOpenProject: vi.fn(), onEditCron: vi.fn(), onDeleteProject: vi.fn(async () => undefined) };
  const draw = (more: Partial<ChatsPageProps>) => (
    <>
      <ChatsPage conversations={CHATS} projects={[GARDEN, MAINTENANCE]} approvals={[]} deciding={new Set()} agents={[]} crons={[JOB]} onOpenAgent={vi.fn()} onCreateProject={vi.fn()} onAside={vi.fn()} onNotice={vi.fn()} onChanged={vi.fn()} onDecide={vi.fn()} {...did} {...over} {...more} />
      <ToastHost />
    </>
  );
  const { rerender } = render(draw({}));
  return { ...did, again: (more) => rerender(draw(more)) };
}
const list = (): HTMLElement => screen.getByRole("complementary", { name: "Chats" });
const rows = (within_: HTMLElement = list()): string[] => [...within_.querySelectorAll(".list-row-title-text")].map((e) => e.textContent ?? "");
const rowOf = (name: string): HTMLElement => [...document.querySelectorAll<HTMLElement>(".list-row")].find((r) => r.querySelector(".list-row-title-text")?.textContent === name)!;
/** A finger held on a row until its menu opens, then lifted, with the click a browser sends after it. */
function hold(name: string): string[] {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const row = rowOf(name);
  fireEvent.pointerDown(row, { pointerType: "touch", clientX: 9, clientY: 9 });
  act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
  fireEvent.pointerUp(row, { pointerType: "touch" });
  fireEvent.click(row.querySelector("a")!);
  vi.useRealTimers();
  return screen.getAllByRole("menuitem").map((i) => i.querySelector(".kos-menu-label")?.textContent ?? i.textContent ?? "");
}

describe("the list", () => {
  it("is one, the projects among the chats and the schedules out of it, with a dot on their chip", () => {
    page();
    expect(rows()).toEqual(["KOS", "Garden", "Trains", "Discord"]);
    expect(list().querySelector(".rail-group, .chats-foot")).toBeNull();
    const chips = within(screen.getByRole("group", { name: "Kind" })).getAllByRole("button");
    expect(chips.map((c) => [c.textContent?.trim(), c.getAttribute("aria-pressed"), Boolean(c.querySelector(".status-dot--unread"))])).toEqual([["All", "true", false], ["Projects", "false", false], ["Chats", "false", false], ["Schedules", "false", true]]);
  });

  it("keeps the kind in the address, in the entry's place, and under a chat opened from it", () => {
    const { again } = page();
    const entries = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: /^Schedules/ }));
    expect(window.location.hash).toBe("#/chats?show=schedules");
    expect(window.history.length).toBe(entries);
    again({ show: "schedules" });
    expect(rows()).toEqual(["Morning brief"]);
    again({ activeId: "cron:4" });
    expect(rows()).toEqual(["Morning brief"]);
    expect(list().hasAttribute("inert")).toBe(true);
  });

  it("has New project, Maintenance and Archived in its ⋯, and New chat last in the bar", () => {
    const { onOpenProject } = page();
    const bar = list().querySelector<HTMLElement>(".page-bar")!;
    expect(within(bar).getAllByRole("button").at(-1)!.getAttribute("aria-label")).toBe("New chat");
    fireEvent.click(within(bar).getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["New project", "Maintenance", "Archived"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Maintenance" }));
    expect(onOpenProject).toHaveBeenCalledWith("maintenance");
    fireEvent.click(within(bar).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archived" }));
    expect(window.location.hash).toBe("#/chats?view=archived");
  });
});

describe("a long press", () => {
  it("is each row's own menu, only what that row can do, and letting go opens nothing", () => {
    const { onOpen, onOpenProject } = page();
    expect(hold("KOS")).toEqual(["Open", "Configure…"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(hold("Garden")).toEqual(["Open", "Details", "Edit", "New schedule", "Open in Files", "Archive", "Delete project"]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Details" }));
    expect(window.location.hash).toBe("#/projects?details=garden");
  });

  it("has a surface's and a chat's", () => {
    page();
    expect(hold("Discord")).toEqual(["Open", "Configure…"]);
    cleanup();
    page();
    expect(hold("Trains")).toEqual(["Open", "Rename", "Duplicate", "Hand off…", "Archive", "Delete"]);
  });

  it("edits a schedule from its thread", () => {
    const { onEditCron } = page({ show: "schedules" });
    expect(hold("Morning brief").slice(0, 2)).toEqual(["Open", "Edit schedule"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit schedule" }));
    expect(onEditCron).toHaveBeenCalledWith(JOB);
  });
});

describe("Archived", () => {
  it("is a page of its own over the list, whose rows open and come back", async () => {
    const { onOpen } = page({ inArchive: true });
    const archive = screen.getByRole("region", { name: "Archived chats" });
    await waitFor(() => expect(rows(archive)).toEqual(["Old lamp"]));
    expect(list().hasAttribute("inert")).toBe(true);
    expect(within(archive).queryByRole("group", { name: "Kind" })).toBeNull();
    fireEvent.click(within(archive).getByRole("link", { name: /Old lamp/ }));
    expect(onOpen).toHaveBeenCalledWith("old", expect.objectContaining({ id: "old" }));
    const put = vi.spyOn(api, "archiveConversation").mockResolvedValue({} as never);
    expect(hold("Old lamp")).toContain("Unarchive");
    fireEvent.click(screen.getByRole("menuitem", { name: "Unarchive" }));
    expect(put).toHaveBeenCalledWith("old", false);
  });

  it("opens an archived chat as itself, never as New chat", async () => {
    page({ activeId: "old" });
    expect(await screen.findByRole("textbox", { name: "Message Old lamp" })).toBeTruthy();
  });
});

describe("New chat", () => {
  /** Send, once it has stood long enough to take a press. */
  const send = async (): Promise<void> => {
    await act(() => new Promise((done) => setTimeout(done, BOX_SETTLE_MS + 50)));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  };
  const field = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "New chat" });

  it("is a chat with nothing in it: the message box, and on it where the words go", async () => {
    const made = vi.spyOn(api, "newConversation").mockResolvedValue({ id: "c-new" } as Conversation);
    const { onOpen } = page({ composing: true });
    expect(document.querySelector(".chats-welcome")).toBeNull();
    expect(within(screen.getByRole("group", { name: "What to create" })).getAllByRole("button").map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    fireEvent.change(field(), { target: { value: "never message me after 10pm" } });
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("c-new", expect.anything()));
    expect(made).toHaveBeenCalledOnce();
    expect(vi.mocked(api.message).mock.calls.map(([words, to]) => [words, to])).toEqual([["never message me after 10pm", "c-new"]]);
  });

  it("keeps what was typed there, and takes it to no chat opened after it", () => {
    const { again } = page({ composing: true });
    fireEvent.change(field(), { target: { value: "half a thought" } });
    again({ composing: false, activeId: "trains" });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Trains" }).value).toBe("");
    again({ composing: true });
    expect(field().value).toBe("half a thought");
  });

  it("asks KOS in its own thread", async () => {
    const { onOpen } = page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    fireEvent.change(field(), { target: { value: "what is on today" } });
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("primary:owner", expect.anything()));
  });
});

describe("a chat's header", () => {
  it("names the project over its own chat", () => {
    page({ activeId: "project:garden", project: { slug: "garden", onOpenPage: vi.fn(), onOpenFile: vi.fn(), onError: vi.fn() } });
    expect(document.querySelector(".chat-head-name")?.textContent).toBe("Garden");
    expect(screen.queryByText("Orchestrator")).toBeNull();
  });

  it("has no strip of artifacts under the box; KOS's own are in the menu a hold on the name opens", async () => {
    vi.spyOn(api, "artifacts").mockResolvedValue([]);
    page({ activeId: "trains" });
    expect(document.querySelector(".artifact-strip")).toBeNull();
    fireEvent.contextMenu(document.querySelector(".chat-head-open")!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Artifacts" }));
    expect(await screen.findByText("None yet")).toBeTruthy();
  });
});
