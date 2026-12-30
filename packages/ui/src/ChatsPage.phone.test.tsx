// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOX_SETTLE_MS, CHAT_ASKS } from "@kos/shared";
import { clearToasts, EMPTY_DRAFT, LONG_PRESS_MS, ToastHost } from "@kos/kit";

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
  const real = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => real() + ahead);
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

/**
 * The page's clock put forward past the time a control must stand to take a
 * press, not waited out: each wait was real, and a test of several ran past
 * its five seconds beside the whole suite. What a test cut off there had still
 * to do then ran on into the ones after it.
 */
let ahead = 0;
const settle = (): Promise<void> => act(async () => void (ahead += BOX_SETTLE_MS + 50));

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

  it("says a chat it could not look for did not load, and looks again on Retry", async () => {
    vi.mocked(api.conversations).mockRejectedValue(new Error("no"));
    page({ activeId: "old" });
    expect(await screen.findByText("Couldn't load")).toBeTruthy();
    vi.mocked(api.conversations).mockResolvedValue([chat("old", { title: "Old lamp", archived: true })]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("textbox", { name: "Message Old lamp" })).toBeTruthy();
  });

  it("opens an archived chat as itself, never as New chat", async () => {
    page({ activeId: "old" });
    expect(await screen.findByRole("textbox", { name: "Message Old lamp" })).toBeTruthy();
  });
});

describe("New chat", () => {
  /** Send, once it has stood long enough to take a press. */
  const send = async (): Promise<void> => {
    await settle();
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
    await settle();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
  };
  const say = async (words: string): Promise<void> => {
    await settle();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Talk to KOS" })));
    await act(() => Heard.last.say(words));
  };
  /** A mode, from the box's plus, and the sheet shut again. */
  const pickAuto = (): Promise<void> => pick("Auto");
  const pick = async (name: string): Promise<void> => {
    await settle();
    // In Auto the chip in the box opens it, and the plus no longer offers it.
    const chip = screen.queryByRole("button", { name: /^Mode and model: Auto/ });
    if (chip) fireEvent.click(chip);
    else {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /^Mode and model/ }));
    }
    await settle();
    fireEvent.click(screen.getByRole("menuitemradio", { name }));
    // The chip's own goes with it, back in Ask.
    const dim = document.querySelector(".kos-menu-dim");
    if (dim) fireEvent.click(dim);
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

  it("never sets it on KOS's own chat for a command that goes there", async () => {
    make();
    const mode = vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("/status");
    await send();
    await waitFor(() => expect(sent()).toEqual([["/status", "primary:owner", false]]));
    expect(mode).not.toHaveBeenCalled();
  });

  it("sets none picked under Ask KOS", async () => {
    const mode = modes();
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

  it("adds what came meanwhile to what KOS's own chat held, in place of none of it", async () => {
    let answer: (all: Conversation[]) => void = () => undefined;
    chatDrafts.boxes.set("primary:owner", { ...EMPTY_DRAFT, text: "half a thought" });
    page({ composing: true, conversations: CHATS.slice(1) });
    vi.mocked(api.conversations).mockReturnValue(new Promise((done) => (answer = done)));
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    type("plan the trip");
    await send();
    type("plan the trip and the hotel");
    await act(async () => answer(CHATS));
    await waitFor(() => expect(chatDrafts.boxes.get("primary:owner")?.text).toBe("half a thought\nand the hotel"));
  });

  it("keeps its own screen, with nothing loading, until the chat it made is listed", async () => {
    vi.spyOn(api, "createProject").mockResolvedValue({ conversationId: "project:trip" } as never);
    vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);
    vi.mocked(api.conversations).mockReturnValue(new Promise(() => undefined));
    const { again, onOpen } = page({ composing: true });
    onOpen.mockImplementation((id: string) => again({ composing: false, activeId: id }));
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    type("A trip to the coast");
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalled());
    expect(document.querySelector(".chats-loading")).toBeNull();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  /** New chat's Send pressed, its chat not made until `made` is called. */
  const slowly = async (words: () => Promise<void>): Promise<() => Promise<void>> => {
    let answer: (made: Conversation) => void = () => undefined;
    vi.spyOn(api, "newConversation").mockReturnValue(new Promise((done) => (answer = done)));
    await words();
    return () => act(async () => answer({ id: "c-new" } as Conversation));
  };
  const modes = () => vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);

  it("gives the chat the mode the chip shows as it is made: Ask picked meanwhile wins", async () => {
    const mode = modes();
    page({ composing: true });
    await pickAuto();
    const made = await slowly(async () => (type("sort the photos"), send()));
    await pick("Ask");
    await made();
    await waitFor(() => expect(sent()).toEqual([["sort the photos", "c-new", false]]));
    expect(mode).not.toHaveBeenCalled();
  });

  it("puts it back in Ask where that is picked while Auto is being set, before any word goes", async () => {
    make();
    let set: () => void = () => undefined;
    const mode = vi.spyOn(api, "setChatMode").mockReturnValueOnce(new Promise((done) => (set = () => done({} as never)))).mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("sort the photos");
    await send();
    await pick("Ask");
    expect(sent()).toEqual([]);
    await act(async () => set());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(mode.mock.calls.map(([id, to]) => [id, to.mode])).toEqual([["c-new", "auto"], ["c-new", "ask"]]);
  });

  it("gives a change to the chat it made, opened and not listed yet", async () => {
    const mode = modes();
    make();
    vi.mocked(api.conversations).mockReturnValue(new Promise(() => undefined));
    const { again, onOpen } = page({ composing: true });
    onOpen.mockImplementation((id: string) => again({ composing: false, activeId: id }));
    await pickAuto();
    type("sort the photos");
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalled());
    await pick("Ask");
    expect(mode.mock.calls.map(([id, to]) => [id, to.mode])).toEqual([["c-new", "auto"], ["c-new", "ask"]]);
  });

  it("gives none to KOS's own, opened from there and not listed yet", async () => {
    const mode = modes();
    const kos = page({ composing: true, conversations: CHATS.slice(1) });
    kos.onOpen.mockImplementation((id: string) => kos.again({ composing: false, activeId: id }));
    type("/status");
    await send();
    await waitFor(() => expect(kos.onOpen).toHaveBeenCalledWith("primary:owner", expect.anything()));
    await pick("Auto");
    expect(mode).not.toHaveBeenCalled();
  });

  it("keeps the heard mark on words edited while their chat is made, wherever they are", async () => {
    page({ composing: true });
    const made = await slowly(() => say("wipe the test folder"));
    type("please wipe the test folder");
    await made();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(chatDrafts.boxes.get("c-new")).toMatchObject({ text: "please wipe the test folder", mark: expect.anything(), byHand: true });
  });

  it("forgets no phrase heard in another chat", async () => {
    make();
    const mark = { duringSession: false } as never;
    chatDrafts.phrases = [{ words: "water the garden", mark }];
    page({ composing: true });
    type("plan the trip");
    await send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(chatDrafts.phrases.map((p) => p.words)).toEqual(["water the garden"]);
    chatDrafts.phrases = [];
  });

  it("takes /mode as its own chip's, sent nowhere", async () => {
    const mode = modes();
    page({ composing: true });
    type("/mode auto");
    await send();
    expect(screen.getByRole("button", { name: /^Mode and model: Auto/ })).toBeTruthy();
    expect([field().value, sent(), mode.mock.calls.length]).toEqual(["", [], 0]);
  });

  it("refuses a command about a chat there is none of, its words left in the box", async () => {
    const made = make();
    page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    for (const words of ["/clear", "/reset", "/done", "/brief be short", "/trust"]) {
      type(words);
      expect(screen.queryByText("Needs an open chat")).toBeNull();
      await send();
      expect(screen.getByText("Needs an open chat")).toBeTruthy();
      expect(field().value).toBe(words);
    }
    expect([made.mock.calls.length, sent()]).toEqual([0, []]);
  });

  const attach = async (): Promise<void> => {
    await act(async () => void fireEvent.change(document.querySelector('.chats-composer input[type="file"]')!, { target: { files: [new File(["words"], "notes.md", { type: "text/markdown" })] } }));
    await screen.findByRole("button", { name: "Remove notes.md" });
  };

  it("refuses it with a file beside it too, and a command that goes leaves the file with the owner", async () => {
    page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    await attach();
    for (const words of ["/mode auto", "/reset"]) {
      type(words);
      await send();
      expect([field().value, sent()]).toEqual([words, []]);
      expect(screen.getByRole("button", { name: "Remove notes.md" })).toBeTruthy();
    }
    type("/status");
    await send();
    await waitFor(() => expect(sent()).toEqual([["/status", "primary:owner", false]]));
    expect(vi.mocked(api.message).mock.calls[0]![2] ?? []).toEqual([]);
  });

  it("says each message comes from New chat, and gives back what KOS then refuses", async () => {
    vi.mocked(api.message).mockRejectedValue(new Error("Needs an open chat"));
    vi.spyOn(api, "standings").mockResolvedValue({ standings: {} });
    const { again, onOpen } = page({ composing: true });
    onOpen.mockImplementation((id: string) => again({ composing: false, activeId: id }));
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    // As a page from before a name was added would send it.
    type("/status");
    await send();
    expect(await screen.findByText("Needs an open chat")).toBeTruthy();
    expect(vi.mocked(api.message).mock.calls[0]![4]).toMatchObject({ newChat: true });
    expect(chatDrafts.boxes.get("primary:owner")?.text).toBe("/status");
  });

  it("keeps a /mode it cannot read", async () => {
    page({ composing: true });
    type("/mode atuo");
    await send();
    expect([field().value, sent()]).toEqual(["/mode atuo", []]);
    expect(screen.getByText("/mode ask or /mode auto")).toBeTruthy();
  });

  it("lets a picked mode go with the chip that showed it: /new under Ask KOS makes a chat in Ask", async () => {
    const mode = modes();
    make();
    page({ composing: true });
    await pickAuto();
    fireEvent.click(screen.getByRole("button", { name: "Ask KOS" }));
    type("/new Trip");
    await send();
    await waitFor(() => expect(api.newConversation).toHaveBeenCalledWith("Trip"));
    expect([mode.mock.calls.length, sent()]).toEqual([0, []]);
  });

  it("sets Ask where Auto's answer was lost and Ask is picked by then, before any word goes", async () => {
    make();
    let lose: () => void = () => undefined;
    const mode = vi.spyOn(api, "setChatMode").mockReturnValueOnce(new Promise((_, no) => (lose = () => no(new Error("lost"))))).mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("sort the photos");
    await send();
    await pick("Ask");
    await act(async () => lose());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(mode.mock.calls.map(([, to]) => to.mode)).toEqual(["auto", "ask"]);
  });

  it("sets how long Auto lasts where that is picked while Auto is being set, before any word goes", async () => {
    make();
    let set: () => void = () => undefined;
    const mode = vi.spyOn(api, "setChatMode").mockReturnValueOnce(new Promise((done) => (set = () => done({} as never)))).mockResolvedValue({} as never);
    page({ composing: true });
    await pickAuto();
    type("sort the photos");
    await send();
    await pick("For 1 hour");
    expect(sent()).toEqual([]);
    await act(async () => set());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(mode.mock.calls.map(([id, to]) => [id, to.mode, typeof to.until])).toEqual([["c-new", "auto", "undefined"], ["c-new", "auto", "number"]]);
  });

  it("puts the chip back where the chat it made refuses a change", async () => {
    vi.spyOn(api, "createProject").mockResolvedValue({ conversationId: "project:trip" } as never);
    vi.spyOn(api, "setChatMode").mockResolvedValueOnce({} as never).mockRejectedValue(new Error("KOS is away"));
    const { onOpen } = page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    await pickAuto();
    type("A trip to the coast");
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalled());
    await pick("Ask");
    expect(await screen.findByText("KOS is away")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Mode and model: Auto/ })).toBeTruthy();
  });

  it("gives a change to a project's chat made and not opened yet", async () => {
    vi.spyOn(api, "createProject").mockResolvedValue({ conversationId: "project:trip" } as never);
    const mode = modes();
    const { again, onOpen } = page({ composing: true });
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    await pickAuto();
    type("A trip to the coast");
    await send();
    await waitFor(() => expect(onOpen).toHaveBeenCalled());
    await pick("Ask");
    expect(mode.mock.calls.map(([id, to]) => [id, to.mode])).toEqual([["project:trip", "auto"], ["project:trip", "ask"]]);
    // Left, it is no longer New chat's to set.
    again({ composing: false });
    again({ composing: true });
    await pickAuto();
    expect(mode).toHaveBeenCalledTimes(2);
  });

  it("takes only what was typed on after words that ended in a space", async () => {
    page({ composing: true });
    const made = await slowly(async () => (type("plan the trip "), send()));
    type("plan the trip and hotel");
    await made();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(chatDrafts.boxes.get("c-new")?.text).toBe("and hotel");
  });

  it("waits for a file still being read, which goes with the words", async () => {
    make();
    const read = FileReader.prototype.readAsDataURL;
    let start: () => void = () => undefined;
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader, file) {
      start = () => read.call(this, file);
    });
    page({ composing: true });
    fireEvent.change(document.querySelector('.chats-composer input[type="file"]')!, { target: { files: [new File(["words"], "notes.md", { type: "text/markdown" })] } });
    type("read this");
    await send();
    expect(sent()).toEqual([]);
    start();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(JSON.stringify(vi.mocked(api.message).mock.calls[0])).toContain("notes.md");
  });

  it("takes what the box holds along when a thing to ask is pressed", async () => {
    make();
    page({ composing: true });
    type("half a thought");
    fireEvent.click(screen.getByRole("button", { name: CHAT_ASKS.dashboard[2] }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect([chatDrafts.boxes.get("new")?.text ?? "", chatDrafts.boxes.get("c-new")?.text]).toEqual(["", "half a thought"]);
  });

  it("keeps its box and its words when the phone is turned on its side", () => {
    const { again } = page({ composing: true });
    type("half a thought");
    window.matchMedia = wide ?? (((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
    again({ composing: true });
    expect(field().value).toBe("half a thought");
    // Begun anew at that width, after a chat, it is a desk's.
    chatDrafts.boxes.clear();
    again({ composing: false, activeId: "trains" });
    again({ composing: true, activeId: undefined });
    expect(screen.getByPlaceholderText("Start a chat…")).toBeTruthy();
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

describe("what is over the page", () => {
  it("opens Hand off from a row, with no chat open", async () => {
    page();
    hold("Trains");
    fireEvent.click(screen.getByRole("menuitem", { name: "Hand off…" }));
    expect(await screen.findByRole("dialog", { name: "Hand off “Trains”" })).toBeTruthy();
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

describe("a blob's thread", () => {
  it("has Back to Blobs in the menu button's place", () => {
    const recap = chat("agent:recap", { kind: "agent", title: "Recap", role: "recap" });
    const onBack = vi.fn();
    page({ conversations: [...CHATS, recap], activeId: recap.id, agent: { name: "recap", onBack, onError: vi.fn(), onChanged: vi.fn(), onBar: vi.fn() } as unknown as NonNullable<ChatsPageProps["agent"]> });
    fireEvent.click(screen.getByRole("button", { name: "Back to Blobs" }));
    expect(onBack).toHaveBeenCalled();
  });
});
