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

  it("never draws New chat under a chat's address, whatever archive was read before", async () => {
    const { again } = page({ inArchive: true });
    await waitFor(() => expect(rows(screen.getByRole("region", { name: "Archived chats" }))).toEqual(["Old lamp"]));
    vi.mocked(api.conversations).mockReturnValue(new Promise(() => undefined));
    again({ activeId: "trains", conversations: CHATS.filter((c) => c.id !== "trains") });
    expect(screen.queryByRole("textbox", { name: "New chat" })).toBeNull();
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

describe("what New chat sends", () => {
  /** The browser's recognizer, played by the test. */
  class Heard {
    static last: Heard;
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    constructor() {
      Heard.last = this;
    }
    start(): void {}
    stop(): void {
      this.onend?.();
    }
    abort(): void {}
    /** A whole thing said, and the pause after it, which is not waited out. */
    async say(words: string): Promise<void> {
      const timeout = globalThis.setTimeout;
      const quick = vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => timeout(run, ms === 1_600 ? 0 : ms)) as typeof setTimeout);
      this.onresult?.({ results: [[{ transcript: words }]] });
      quick.mockRestore();
      await new Promise((done) => timeout(done, 5));
    }
  }
  beforeEach(() => {
    localStorage.setItem("kos.voice.leaves", "yes");
    vi.stubGlobal("webkitSpeechRecognition", Heard);
    vi.spyOn(api, "status").mockResolvedValue({ overWork: false } as never);
  });
  afterEach(() => (localStorage.removeItem("kos.voice.leaves"), void vi.stubGlobal("webkitSpeechRecognition", undefined)));

  const field = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "New chat" });
  const type = (words: string): void => void fireEvent.change(field(), { target: { value: words } });
  /** Enter does not send on a phone; Send does, once it has stood long enough to take a press. */
  const send = async (): Promise<void> => {
    await act(() => new Promise((done) => setTimeout(done, BOX_SETTLE_MS + 50)));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
  };
  const say = async (words: string): Promise<void> => {
    await act(() => new Promise((done) => setTimeout(done, BOX_SETTLE_MS + 50)));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Talk to KOS" })));
    await act(() => Heard.last.say(words));
  };
  /** Auto, from the box's plus, and the sheet shut again. */
  const pickAuto = async (): Promise<void> => {
    const settle = () => act(() => new Promise((done) => setTimeout(done, BOX_SETTLE_MS + 50)));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Mode and model/ }));
    await settle();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Auto" }));
    fireEvent.click(document.querySelector(".kos-menu-dim")!);
    await waitFor(() => expect(document.querySelector(".kos-menu")).toBeNull());
  };
  const sent = (): unknown[] => vi.mocked(api.message).mock.calls.map(([words, to, , heard]) => [words, to, heard !== undefined]);
  const make = () => vi.spyOn(api, "newConversation").mockResolvedValue({ id: "c-new" } as Conversation);

  it("sets a mode picked there on the chat it made, once, before the words go", async () => {
    make();
    const mode = vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("sort the photos");
    await send();
    await waitFor(() => expect(sent()).toEqual([["sort the photos", "c-new", false]]));
    expect(mode.mock.calls.map(([id, to]) => [id, to.mode])).toEqual([["c-new", "auto"]]);
  });

  it("never sets it on KOS's own chat: not for a command that goes there, nor picked under Ask KOS", async () => {
    make();
    const mode = vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("/status");
    await send();
    await waitFor(() => expect(sent()).toEqual([["/status", "primary:owner", false]]));
    cleanup();
    page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    await pickAuto();
    expect(mode).not.toHaveBeenCalled();
  });

  it("forgets it as New chat is left", async () => {
    const { again } = page({ composing: true });
    await pickAuto();
    expect(screen.queryByRole("button", { name: /^Mode and model: Auto/ })).not.toBeNull();
    again({ composing: false });
    again({ composing: true });
    expect(screen.queryByRole("button", { name: /^Mode and model: Auto/ })).toBeNull();
  });

  it("sends words heard, marked so, and leaves its box empty", async () => {
    make();
    page({ composing: true });
    await say("water the garden");
    await waitFor(() => expect(sent()).toEqual([["water the garden", "c-new", true]]));
    expect(chatDrafts.boxes.get("new")?.text ?? "").toBe("");
  });

  it("holds a secret heard there in its box, under the offer to keep it", async () => {
    const made = make();
    page({ composing: true });
    await say("pay with 4242 4242 4242 4242");
    expect(field().value).toBe("pay with 4242 4242 4242 4242");
    expect(screen.getByText("Not sent. This looks like a card number.")).toBeTruthy();
    expect([made.mock.calls.length, sent()]).toEqual([0, []]);
  });

  it("keeps the words heard where no chat could be made, still marked", async () => {
    vi.spyOn(api, "newConversation").mockRejectedValue(new Error("The disk is full"));
    page({ composing: true });
    await say("book the lab");
    expect(await screen.findByText("The disk is full")).toBeTruthy();
    expect(field().value).toBe("book the lab");
    expect(screen.getByRole("button", { name: "Heard, not typed" })).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it("holds what is put in the box until the chat is there, and takes what came meanwhile to that chat", async () => {
    let answer: (made: Conversation) => void = () => undefined;
    vi.spyOn(api, "newConversation").mockReturnValue(new Promise((done) => (answer = done)));
    page({ composing: true });
    type("plan the trip");
    await send();
    expect(field().value).toBe("plan the trip");
    type("plan the trip and the hotel");
    await act(async () => answer({ id: "c-new" } as Conversation));
    await waitFor(() => expect(sent()).toEqual([["plan the trip", "c-new", false]]));
    expect([chatDrafts.boxes.get("new")?.text ?? "", chatDrafts.boxes.get("c-new")?.text]).toEqual(["", "and the hotel"]);
  });

  it("leaves the files where a command this page runs is sent", async () => {
    const onAside = vi.fn();
    page({ composing: true, onAside });
    await act(async () => void fireEvent.change(document.querySelector('.chats-composer input[type="file"]')!, { target: { files: [new File(["words"], "notes.md", { type: "text/markdown" })] } }));
    await screen.findByRole("button", { name: "Remove notes.md" });
    type("/btw what is on today");
    await send();
    expect(onAside).toHaveBeenCalledWith("what is on today");
    expect(field().value).toBe("");
    expect(screen.getByRole("button", { name: "Remove notes.md" })).toBeTruthy();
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
