// @vitest-environment jsdom
import { CHAT_ASKS } from "@kos/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, HttpError, UnreadError, type AgentInfo, type ChatEvent, type Conversation } from "./api.js";
import { chatHand, chatKept } from "./chatkept.js";
import { chatDrafts, chatFiles, lapse, chatLapsed, chatEdits, chatPage, chatRowWords, chatSecrets, ChatsPage, chatUnsent } from "./ChatsPage.js";
import { clearToasts, ToastHost } from "@kos/kit";
import { DASHBOARD_SENDER, type HadMessage, MESSAGE_WORDS, messageKey } from "@kos/shared";
import { clearProgress, seedProgress, type ProgressEvent } from "./progress.js";
import { missed, reached, resetReach, Unreached } from "./reach.js";
import { secretsApi } from "./secrets.js";
import { socket } from "./socket.js";

/**
 * The chat as a screen reader and a keyboard meet it: a log of who said
 * what, buttons named for the message they act on, a long chat read from
 * its end with the rest a press away, and no key in the box that switches
 * the chat to Auto.
 */

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
});

const chat: Conversation = { id: "c1", userId: "owner", title: "Garden", channel: "dashboard", createdAt: 1, updatedAt: 2, archived: false, brief: null, toolAllow: null, projectSlug: null, kind: "chat" };
const at = (min: number): number => Date.UTC(2026, 10, 22, 18, min);
const you = (text: string, m: number): ChatEvent => ({ kind: "message", role: "you", text, at: at(m) });
const kos = (text: string, m: number): ChatEvent => ({ kind: "message", role: "kos", text, at: at(m) });

let reads: (number | undefined)[];
function serve(pages: (last: number | undefined) => { events: ChatEvent[]; earlier?: number; ownerAbove?: number }): void {
  reads = [];
  vi.spyOn(api, "conversation").mockImplementation(async (_id: string, last?: number) => {
    reads.push(last);
    return { id: "c1", messages: [], pending: [], ...pages(last) };
  });
}

beforeEach(() => {
  // KOS is there, with nothing for the reads no test is about: unanswered for 1.5 s it would count as gone, which ends a listening and holds a send.
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response('{"error":"not found"}', { status: 404 }));
  vi.spyOn(api, "status").mockResolvedValue({ id: "kos-1" } as never);
  // Whatever else the page asks for on its way up answers empty.
  for (const key of ["tools", "chatMode", "channels", "discordInfo", "artifacts", "models"] as const) {
    if (key in api) vi.spyOn(api as never, key as never).mockResolvedValue([] as never);
  }
});
afterEach(() => {
  clearToasts();
  cleanup();
  chatDrafts.boxes.clear();
  chatDrafts.phrases = [];
  chatFiles.clear();
  chatSecrets.clear();
  chatUnsent.clear();
  chatLapsed.clear();
  chatEdits.clear();
  chatKept.clear();
  resetReach();
  vi.restoreAllMocks();
});

function pageOf(activeId: string | null = "c1", conversations: Conversation[] = [chat]): React.ReactElement {
  return (
    <ChatsPage
      conversations={conversations}
      projects={[]}
      {...(activeId ? { activeId } : {})}
      approvals={[]}
      deciding={new Set()}
      agents={[]}
      onOpenAgent={() => undefined}
      crons={[]}
      onEditCron={() => undefined}
      onOpen={() => undefined}
      onOpenProject={() => undefined}
      onAside={() => undefined}
      onNotice={() => undefined}
      onChanged={() => undefined}
      onDecide={() => undefined}
    />
  );
}

/** A message's menu, opened from the mark beside it, and one of its entries pressed. */
async function menuOf(words: string): Promise<HTMLElement> {
  fireEvent.click((await screen.findAllByRole("button", { name: new RegExp(`^More for your message “${words}`) }))[0]!);
  return screen.findByRole("menu", { name: /^More for / });
}
async function press(words: string, entry: string): Promise<void> {
  fireEvent.click(within(await menuOf(words)).getByRole("menuitem", { name: entry }));
}
const theBox = (chat = "Garden"): HTMLTextAreaElement => screen.getByRole("textbox", { name: `Message ${chat}` }) as HTMLTextAreaElement;
const typeOver = (words: string): boolean => fireEvent.change(theBox(), { target: { value: words } });
const enter = (): Promise<void> => act(async () => void fireEvent.keyDown(theBox(), { key: "Enter" }));

function page(activeId: string | null = "c1", conversations: Conversation[] = [chat]): ReturnType<typeof render> {
  return render(pageOf(activeId, conversations));
}

describe("the chat, heard", () => {
  it("is a log of turns, each said by who and when, its buttons named for it", async () => {
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2)] }));
    page();
    const log = await screen.findByRole("log", { name: "Messages with Garden" });
    expect(log.getAttribute("aria-live")).toBe("polite");
    await within(log).findByText("Here is a plan.");
    const yours = within(log).getByRole("article", { name: /^You said, / });
    const reply = within(log).getByRole("article", { name: /^KOS said, / });
    expect(within(yours).getByRole("button", { name: /^More for your message “Plan the weekend”, / })).toBeTruthy();
    expect(within(reply).getByRole("button", { name: /^Copy KOS's reply “Here is a plan.”, / })).toBeTruthy();
    expect(within(reply).queryByRole("button", { name: /^Copy$/ })).toBeNull();
  });

  it("says when a message sent first was answered after the ones above it", async () => {
    serve(() => ({ events: [you("Message 1", 5), kos("Noted.", 6), you("Message 0", 1), kos("Fetched.", 9)] }));
    page();
    expect(await screen.findByText(/before the messages above; answered after them/)).toBeTruthy();
    expect(screen.getAllByText(/answered after them/)).toHaveLength(1);
  });
});

describe("a long chat", () => {
  it("opens on its newest stretch, and Show earlier reads back further", async () => {
    serve((last) => (last && last > 60 ? { events: [you("Message 0", 1), kos("Old.", 2), you("Message 9", 3), kos("New.", 4)] } : { events: [you("Message 9", 3), kos("New.", 4)], earlier: 2, ownerAbove: 1 }));
    page();
    const more = await screen.findByRole("button", { name: "Show earlier messages (2)" });
    expect(reads[0]).toBe(60);
    expect(screen.queryByText("Message 0")).toBeNull();
    await act(async () => void fireEvent.click(more));
    expect(await screen.findByText("Message 0")).toBeTruthy();
    expect(reads.at(-1)).toBe(120);
    expect(screen.queryByRole("button", { name: /Show earlier/ })).toBeNull();
  });

  it("numbers the owner's turns as KOS holds them, past those above the cut", async () => {
    serve(() => ({ events: [you("Message 9", 3), kos("New.", 4)], earlier: 6, ownerAbove: 3 }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    page();
    await press("Message 9", "Retry");
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 3, at: at(3) }, {}));
  });

  it("offers no change to a message above the line a chat was set aside under", async () => {
    serve(() => ({ events: [you("Old words", 1), kos("Old.", 2), { kind: "divider", at: at(3), text: "Past chat memory: what is above is kept for you, not for KOS" }, you("New words", 4), kos("New.", 5)] }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    page();
    const log = await screen.findByRole("log");
    await within(log).findByText("New words");
    const old = within(log).getAllByRole("article", { name: /^You said/ })[0]!;
    expect(within(old).queryByRole("button", { name: /^More/ })).toBeNull();
    expect(within(old).getByRole("button", { name: /^Copy/ })).toBeTruthy();
    await press("New words", "Retry");
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 0, at: at(4) }, {}));
  });
});

describe("a message changed or asked again", () => {
  const WORKING = "This chat is working: stop it or wait, then try again.";
  const asked = [you("Plan the weekend", 1), kos("Here is a plan.", 2), you("And Monday", 3), kos("Rest.", 4)];

  it("is offered on the last as it stands, on an earlier one in a new chat, and not at all while the chat works or waits on the owner", async () => {
    serve(() => ({ events: asked }));
    const items = (menu: HTMLElement): (string | null)[] => within(menu).getAllByRole("menuitem").map((i) => i.textContent);
    page();
    expect(items(await menuOf("And Monday"))).toEqual(["Copy", "Edit", "Retry"]);
    cleanup();
    page();
    expect(items(await menuOf("Plan the weekend"))).toEqual(["Copy", "Edit in new chat"]);
    cleanup();
    for (const activity of ["working", "needs-you"] as const) {
      page("c1", [{ ...chat, activity }]);
      const log = await screen.findByRole("log");
      await within(log).findByText("Rest.");
      expect(within(log).queryAllByRole("button", { name: /^More/ })).toEqual([]);
      expect(within(log).getAllByRole("button", { name: /^Copy your message/ })).toHaveLength(2);
      cleanup();
    }
  });

  it("refused, is said by the box and never as KOS's words, with the thread as it was", async () => {
    serve(() => ({ events: asked }));
    vi.spyOn(api, "rewind").mockRejectedValue(new Error(WORKING));
    page();
    await press("And Monday", "Retry");
    const said = await screen.findByText(WORKING);
    const log = screen.getByRole("log");
    expect(log.contains(said)).toBe(false);
    await waitFor(() => expect(within(log).getAllByRole("article")).toHaveLength(4));
  });

  it("is edited in the box, the draft there kept and given back once it is sent or let go", async () => {
    serve(() => ({ events: asked }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    page();
    await screen.findByText("Rest.");
    typeOver("half a thought");
    await press("And Monday", "Edit");
    expect(theBox().value).toBe("And Monday");
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Editing");
    // What sending replaces is dimmed, from that message on.
    expect(document.querySelectorAll(".edit-from")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Stop editing" }));
    expect(theBox().value).toBe("half a thought");
    expect(document.querySelector(".edit-from")).toBeNull();
    await press("And Monday", "Edit");
    typeOver("And Tuesday");
    await enter();
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 1, at: at(3) }, { text: "And Tuesday" }));
    expect(theBox().value).toBe("half a thought");
    expect(chatEdits.size).toBe(0);
  });

  it("says a command as words, runs none of the page's, and sends nothing empty", async () => {
    serve(() => ({ events: asked }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    const message = vi.spyOn(api, "message");
    page();
    await press("And Monday", "Edit");
    typeOver("  ");
    await enter();
    expect(rewind).not.toHaveBeenCalled();
    typeOver("/clear");
    await enter();
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 1, at: at(3) }, { text: "/clear" }));
    expect(message).not.toHaveBeenCalled();
  });

  it("goes with its own files, shown by name, and takes no others", async () => {
    serve(() => ({ events: [{ ...you("Look at this", 1), attachments: [{ name: "bed.png" }] } as ChatEvent, kos("A bed.", 2)] }));
    page();
    await screen.findByText("A bed.");
    chatFiles.set("c1", [{ name: "seeds.txt", mediaType: "text/plain", data: "" }]);
    await press("Look at this", "Edit");
    const box = document.querySelector<HTMLElement>(".chats-composer")!;
    expect([...box.querySelectorAll("[data-name]")].map((el) => el.getAttribute("data-name"))).toEqual(["bed.png"]);
    expect(within(box).queryByRole("button", { name: /^Remove/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop editing" }));
    expect([...box.querySelectorAll("[data-name]")].map((el) => el.getAttribute("data-name"))).toEqual(["seeds.txt"]);
  });

  it("an earlier one goes to a new chat, which opens, and nothing here is cut or dimmed", async () => {
    serve(() => ({ events: asked }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c9" });
    const opened = vi.fn();
    const drawn = pageOf();
    render({ ...drawn, props: { ...(drawn.props as object), onOpen: opened } } as typeof drawn);
    await press("Plan the weekend", "Edit in new chat");
    expect(screen.getByText("Editing in a new chat")).toBeTruthy();
    expect(document.querySelector(".edit-from")).toBeNull();
    typeOver("Plan the week");
    await enter();
    await waitFor(() => expect(opened).toHaveBeenCalledWith("c9"));
    expect(rewind).toHaveBeenCalledWith("c1", { index: 0, at: at(1) }, { text: "Plan the week", forkTitle: "" });
    expect(screen.getByText("Rest.")).toBeTruthy();
  });

  it("the last, edited while another came after it, goes to a new chat rather than drop that", async () => {
    let events: ChatEvent[] = asked.slice(0, 2);
    serve(() => ({ events }));
    const view = page();
    await press("Plan the weekend", "Edit");
    expect(screen.getByText("Editing")).toBeTruthy();
    events = asked;
    view.rerender(pageOf("c1", [{ ...chat, updatedAt: 9 }]));
    expect(await screen.findByText("Editing in a new chat")).toBeTruthy();
    expect(document.querySelector(".edit-from")).toBeNull();
  });

  it("refused, keeps the words it was changed to, even with KOS gone since", async () => {
    let gone = false;
    serve(() => {
      if (gone) throw new Error("Failed to fetch");
      return { events: asked };
    });
    vi.spyOn(api, "rewind").mockImplementation(async () => {
      gone = true;
      throw new Error(WORKING);
    });
    page();
    await press("And Monday", "Edit");
    typeOver("And Tuesday");
    await enter();
    await screen.findByText(WORKING);
    await waitFor(() => expect(theBox().value).toBe("And Tuesday"));
    expect(screen.getByText("Editing")).toBeTruthy();
    expect(screen.getByText("Rest.")).toBeTruthy();
  });

  it("refused with something typed since, stands over that as words of its own", async () => {
    serve(() => ({ events: asked }));
    let refuse = (_: Error): void => undefined;
    vi.spyOn(api, "rewind").mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    page();
    await press("And Monday", "Edit");
    typeOver("And Tuesday");
    await enter();
    typeOver("milk");
    await act(async () => refuse(new Error(WORKING)));
    await waitFor(() => expect(theBox().value).toBe("And Tuesday\nmilk"));
    expect(screen.queryByText("Editing")).toBeNull();
  });
});

describe("an edit KOS refused", () => {
  it("is told from another message of the same words, and waits in its chat while another is open", async () => {
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2), you("And Monday", 3), kos("Rest.", 4)] }));
    let refuse = (_: Error): void => undefined;
    vi.spyOn(api, "rewind").mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    const chats = [chat, { ...chat, id: "c2", title: "Kitchen" }];
    const view = page("c1", chats);
    await press("And Monday", "Edit");
    typeOver("Plan the weekend");
    await enter();
    view.rerender(pageOf("c2", chats));
    await screen.findByRole("log", { name: "Messages with Kitchen" });
    await act(async () => refuse(new Error("This chat is working: stop it or wait, then try again.")));
    expect(theBox("Kitchen").value).toBe("");
    view.rerender(pageOf("c1", chats));
    await waitFor(() => expect(theBox().value).toBe("Plan the weekend"));
    fireEvent.click(screen.getByRole("button", { name: "Stop editing" }));
    expect(chatEdits.size).toBe(0);
    expect(theBox().value).toBe("");
  });
});

describe("a chat come back to before the one opened over it was read", () => {
  it("is there as it was, with its edit", async () => {
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2)] }));
    const garden = vi.mocked(api.conversation).getMockImplementation()!;
    vi.mocked(api.conversation).mockImplementation((id, last) => (id === "c2" ? new Promise(() => undefined) : garden(id, last)));
    const chats = [chat, { ...chat, id: "c2", title: "Kitchen" }];
    const view = page("c1", chats);
    await press("Plan the weekend", "Edit");
    typeOver("Plan the week");
    view.rerender(pageOf("c2", chats));
    expect(theBox("Kitchen").value).toBe("");
    view.rerender(pageOf("c1", chats));
    await screen.findByText("Here is a plan.");
    expect(theBox().value).toBe("Plan the week");
    screen.getByRole("button", { name: "Stop editing" });
  });
});

describe("opening a chat", () => {
  it("reads it once, one read before too", async () => {
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2)] }));
    const chats = [chat, { ...chat, id: "c2", title: "Kitchen" }];
    const readsOf = (id: string): number => vi.mocked(api.conversation).mock.calls.filter(([of]) => of === id).length;
    const view = page("c1", chats);
    await screen.findByText("Here is a plan.");
    expect(readsOf("c1")).toBe(1);
    view.rerender(pageOf("c2", chats));
    await screen.findByText("Here is a plan.");
    expect(readsOf("c2")).toBe(1);
    // From its kept copy first, then as KOS has it.
    view.rerender(pageOf("c1", chats));
    await act(async () => undefined);
    await screen.findByText("Here is a plan.");
    expect([readsOf("c1"), readsOf("c2")]).toEqual([2, 1]);
  });
});

describe("a message being changed as its chat moves on", () => {
  const before = [you("Plan the weekend", 1), kos("Here is a plan.", 2), you("And Monday", 3), kos("Rest.", 4)];
  const line: ChatEvent = { kind: "divider", at: at(5), text: "Past chat memory: what is above is kept for you, not for KOS" };
  const later = (n: number): Conversation => ({ ...chat, updatedAt: chat.updatedAt + n });
  const edit = async (name: string, words: string): Promise<void> => {
    await press(name, name === "And Monday" ? "Edit" : "Edit in new chat");
    typeOver(words);
  };

  it("stays on that message where it has moved up, and names it so", async () => {
    let events: ChatEvent[] = before;
    serve(() => ({ events }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    const view = page();
    await edit("And Monday", "And Tuesday");
    events = [...before.slice(0, 2), line, ...before.slice(2)];
    view.rerender(pageOf("c1", [later(1)]));
    await screen.findByText(line.text);
    await enter();
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 0, at: at(3) }, { text: "And Tuesday" }));
  });

  it("is the box's own words once that message is folded away, never said over the one in its place", async () => {
    let events: ChatEvent[] = before;
    serve(() => ({ events }));
    const view = page();
    await screen.findByText("Rest.");
    typeOver("milk");
    await edit("Plan the weekend", "Plan the week");
    events = [...before.slice(0, 2), line, ...before.slice(2)];
    view.rerender(pageOf("c1", [later(1)]));
    await screen.findByText(line.text);
    await waitFor(() => expect(theBox().value).toBe("Plan the week\nmilk"));
    expect(screen.queryByText(/^Editing/)).toBeNull();
    expect(chatEdits.size).toBe(0);
  });

  it("refused as the chat changed under the page, goes into the box, with the chat as KOS has it", async () => {
    let events: ChatEvent[] = before;
    serve(() => ({ events }));
    const MOVED = "This chat has changed since you opened it, and that message has moved: look again, then try again.";
    vi.spyOn(api, "rewind").mockImplementation(async () => {
      events = [...before.slice(0, 2), line, ...before.slice(2)];
      throw new Error(MOVED);
    });
    page();
    await edit("Plan the weekend", "Plan the week");
    await enter();
    await screen.findByText(MOVED);
    await waitFor(() => expect(theBox().value).toBe("Plan the week"));
    await waitFor(() => expect(screen.queryByText(/^Editing/)).toBeNull());
    expect(within(screen.getByRole("log")).getByText("And Monday")).toBeTruthy();
  });
});

describe("a message that waits", () => {
  const row = { id: 7, text: "Order flour", attachments: [{ name: "list.txt" }], own: true as const, mid: "m7" };
  const file = { name: "list.txt", mediaType: "text/plain", data: "ZmxvdXI=" };
  const waits = (): void => void vi.spyOn(api, "conversation").mockImplementation(async (id: string) => ({ id, messages: [], events: [you("Plan the weekend", 1)], pending: [row] }));

  it("comes back to the box with its files, and what was there comes back once it is sent", async () => {
    waits();
    const take = vi.spyOn(api, "takePending").mockResolvedValue({ text: row.text, attachments: [file], heard: { duringSession: true }, pending: [] });
    const message = vi.spyOn(api, "message").mockResolvedValue({ reply: "" });
    page();
    await screen.findByText("Order flour");
    typeOver("half a thought");
    await press("Order flour", "Edit");
    await waitFor(() => expect(theBox().value).toBe("Order flour"));
    expect(take).toHaveBeenCalledWith(7, "c1");
    expect(chatFiles.get("c1")).toEqual([file]);
    typeOver("Order rye flour");
    await enter();
    // Heard over KOS's work, it goes as that still.
    await waitFor(() => expect(message).toHaveBeenCalledWith("Order rye flour", "c1", [file], { duringSession: true, at: [expect.any(Number)] }, expect.anything()));
    expect(theBox().value).toBe("half a thought");
  });

  it("let go, goes back to wait as it was, from an emptied box too", async () => {
    waits();
    vi.spyOn(api, "takePending").mockResolvedValue({ text: row.text, attachments: [file], pending: [] });
    const message = vi.spyOn(api, "message").mockResolvedValue({ reply: "" });
    for (const over of ["Order", ""]) {
      page();
      await press("Order flour", "Edit");
      await waitFor(() => expect(theBox().value).toBe("Order flour"));
      typeOver(over);
      if (!over) fireEvent.click(screen.getByRole("button", { name: "Remove list.txt" }));
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop editing" })));
      await waitFor(() => expect(message).toHaveBeenCalledWith("Order flour", "c1", [file], undefined, expect.anything()));
      message.mockClear();
      cleanup();
    }
  });

  it("is dropped by one press, the owner's own too", async () => {
    waits();
    const drop = vi.spyOn(api, "dropPending").mockResolvedValue({ pending: [] });
    page();
    expect(within(await menuOf("Order flour")).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy", "Edit", "Drop"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Drop" }));
    await waitFor(() => expect(drop).toHaveBeenCalledWith(7, "c1"));
    await waitFor(() => expect(screen.queryByText("Order flour")).toBeNull());
    expect(theBox().value).toBe("");
  });

  it("keeps what it was said about, in the box and as it goes, sent or let go", async () => {
    waits();
    const quote = { text: "the third step", from: "Plan" };
    vi.spyOn(api, "takePending").mockResolvedValue({ text: row.text, attachments: [], quote, pending: [] });
    const message = vi.spyOn(api, "message").mockResolvedValue({ reply: "" });
    for (const go of [enter, () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop editing" })))]) {
      page();
      await press("Order flour", "Edit");
      await waitFor(() => expect(theBox().value).toBe("Order flour"));
      expect(document.querySelector(".chats-composer")!.textContent).toContain("the third step");
      await go();
      await waitFor(() => expect(message).toHaveBeenCalledWith("Order flour", "c1", [], undefined, { mid: expect.any(String), quote }));
      message.mockClear();
      cleanup();
    }
  });

  it("another's, is dropped and never edited", async () => {
    const { own: _own, ...theirs } = row;
    vi.spyOn(api, "conversation").mockImplementation(async (id: string) => ({ id, messages: [], events: [you("Plan the weekend", 1)], pending: [theirs] }));
    const drop = vi.spyOn(api, "dropPending").mockRejectedValueOnce(new Error(MESSAGE_WORDS.started)).mockResolvedValue({ pending: [] });
    page();
    const menu = await menuOf("Order flour");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copy", "Drop"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Drop" }));
    expect(await screen.findByText(MESSAGE_WORDS.started)).toBeTruthy();
    await press("Order flour", "Drop");
    await waitFor(() => expect(screen.queryByText("Order flour")).toBeNull());
    expect(drop).toHaveBeenLastCalledWith(7, "c1");
  });

  it("stays where it is where KOS will not give it back, and that is said by the box", async () => {
    waits();
    vi.spyOn(api, "takePending").mockRejectedValue(new Error(MESSAGE_WORDS.started));
    page();
    await press("Order flour", "Edit");
    expect(await screen.findByText(MESSAGE_WORDS.started)).toBeTruthy();
    expect(theBox().value).toBe("");
  });
});

describe("a queued message in the box", () => {
  const WORDS = "Order flour";
  const quote = { text: "the third step", from: "Plan" };
  const other: Conversation = { ...chat, id: "c2", title: "Kitchen" };
  const row = { id: 7, text: WORDS, attachments: [], own: true as const, mid: messageKey(DASHBOARD_SENDER, "mid-000007"), quote };
  /** What KOS holds: the row while it waits, and what was sent. */
  let host: { waits: boolean; sent: { text: string; mid: string; quote?: unknown }[]; gone: boolean };
  let notice: ReturnType<typeof vi.fn<(text: string) => void>>;
  const open = (id: string, list = [chat, other]): React.ReactElement => <ChatsPage {...(pageOf(id, list) as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onNotice={notice} />;
  let pages = 0;
  beforeEach(() => {
    host = { waits: true, sent: [], gone: false };
    notice = vi.fn<(text: string) => void>();
    chatPage.began = false;
    vi.spyOn(api, "conversation").mockImplementation(async (id) => {
      if (id === "c1" && host.gone) throw new HttpError(404, "not found");
      return { id, messages: [], events: id === "c1" ? [you("Plan the weekend", 1)] : [], pending: id === "c1" && host.waits ? [row] : [] };
    });
    vi.spyOn(api, "takePending").mockImplementation(async () => {
      host.waits = false;
      return { text: WORDS, attachments: [], quote, pending: [] };
    });
    vi.spyOn(api, "message").mockImplementation(async (text, _chat, _files, _heard, sent) => {
      host.sent.push({ text, mid: sent!.mid, ...(sent!.quote ? { quote: sent!.quote } : {}) });
      return { reply: "" };
    });
    vi.spyOn(api, "standings").mockImplementation(async (mids) => ({ standings: Object.fromEntries(mids.flatMap((m) => (m === "mid-000007" ? [[m, { standing: host.waits ? ("waiting" as const) : ("dropped" as const) }]] : []))) }));
  });
  const edit = async (): Promise<ReturnType<typeof render>> => {
    const shown = render(open("c1"));
    await press(WORDS, "Edit");
    await screen.findByText("Editing");
    return shown;
  };
  const away = (down: boolean): Promise<void> => {
    // Away, it answers none of the page's own reads either: one that it did would say it is back.
    vi.mocked(fetch).mockImplementation(async () => (down ? Promise.reject(new TypeError("Failed to fetch")) : new Response("{}", { status: 404 })));
    return act(async () => (down ? missed(true) : reached()));
  };
  const stop = (): Promise<void> => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop editing" })));
  /** The page anew: what it held in memory is gone. */
  const reload = async (): Promise<void> => {
    window.dispatchEvent(new Event("pagehide"));
    cleanup();
    chatDrafts.boxes.clear();
    chatEdits.clear();
    chatFiles.clear();
    chatUnsent.clear();
    chatPage.began = false;
    Object.assign(chatKept, { page: `page-${++pages}`, messages: new Map(), boxes: new Map() });
    render(open("c1"));
    await screen.findByRole("textbox");
    await act(async () => new Promise((done) => setTimeout(done, 50)));
  };
  /** Every place its words can stand, but as a title or a label. */
  const places = (words = WORDS): Record<string, number> => ({
    box: (screen.getByRole<HTMLTextAreaElement>("textbox").value.split(words).length - 1),
    thread: screen.queryAllByText(words, { selector: ".bubble, .bubble *" }).filter((el) => !el.querySelector("*") || el.matches("p")).length,
    KOS: host.sent.filter((s) => s.text === words).length,
  });
  const NONE = { box: 0, thread: 0, KOS: 0 };

  it("let go while KOS is away, is in the thread as not sent, and goes with what it was about", async () => {
    await edit();
    await away(true);
    await stop();
    expect(places()).toEqual({ ...NONE, thread: 1 });
    expect(screen.getByText("Not sent")).toBeTruthy();
    await away(false);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await waitFor(() => expect(host.sent).toEqual([{ text: WORDS, mid: expect.any(String), quote }]));
  });

  it("left by an edit of another while KOS is away, is in the thread as not sent", async () => {
    await edit();
    await away(true);
    await press("Plan the weekend", "Edit");
    expect(places()).toEqual({ ...NONE, thread: 1 });
    expect(theBox().value).toBe("Plan the weekend");
  });

  for (const over of ["Order rye flour", ""]) {
    it(`is there after a reload, ${over ? "as it was changed" : "as it was, the box emptied"}, with what it was about`, async () => {
      await edit();
      typeOver(over);
      await reload();
      await screen.findByText("Not sent");
      expect(places(over || WORDS)).toEqual({ ...NONE, thread: 1 });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Edit" })));
      expect(places(over || WORDS)).toEqual({ ...NONE, box: 1 });
      expect(document.querySelector(".chats-composer")!.textContent).toContain(quote.text);
      await enter();
      await waitFor(() => expect(host.sent).toEqual([{ text: over || WORDS, mid: expect.any(String), quote }]));
      await reload();
      expect(screen.queryByText("Not sent")).toBeNull();
    });
  }

  it("is there after a reload before KOS had answered the press, once and only where it is out of the queue", async () => {
    vi.spyOn(api, "takePending").mockImplementation(() => ((host.waits = false), new Promise(() => undefined)));
    render(open("c1"));
    await press(WORDS, "Edit");
    await reload();
    await screen.findByText("Not sent");
    expect(places()).toEqual({ ...NONE, thread: 1 });
    cleanup();
    chatUnsent.clear();
    chatKept.clear();
    host.waits = true;
    vi.spyOn(api, "takePending").mockImplementation(() => new Promise(() => undefined));
    render(open("c1"));
    await press(WORDS, "Edit");
    await reload();
    expect(screen.queryByText("Not sent")).toBeNull();
    expect(screen.getAllByText("Queued")).toHaveLength(1);
  });

  it("is in the box where the answer was lost and it is out of the queue; else it waits", async () => {
    vi.spyOn(api, "takePending").mockImplementation(async () => {
      host.waits = false;
      throw new Unreached();
    });
    await edit();
    expect(places()).toEqual({ ...NONE, box: 1 });
    // Typed, it is typed still, and about what it was.
    await enter();
    await waitFor(() => expect(api.message).toHaveBeenCalledWith(WORDS, "c1", [], undefined, expect.objectContaining({ quote })));
    cleanup();
    host.waits = true;
    vi.spyOn(api, "takePending").mockRejectedValue(new Unreached());
    render(open("c1"));
    await press(WORDS, "Edit");
    await waitFor(() => expect(document.querySelector(".box-line")).toBeTruthy());
    expect(screen.queryByText("Editing")).toBeNull();
    expect(screen.getAllByText("Queued")).toHaveLength(1);
  });

  it.each([["dropped", 1], ["answered", 0], [undefined, 0]] as const)("said on another surface, is kept from the press on: %s, it is here %i times after a reload", async (standing, times) => {
    const mid = "chrome:dev:mid-000009";
    vi.spyOn(api, "conversation").mockImplementation(async (id) => ({ id, messages: [], events: [], pending: id === "c1" && host.waits ? [{ ...row, mid, heard: { duringSession: true } }] : [] }));
    const list: Record<string, HadMessage> = standing ? { [mid]: { standing } } : {};
    vi.spyOn(api, "standings").mockImplementation(async (mids) => ({ standings: mids[0] === mid ? list : {} }));
    vi.spyOn(api, "takePending").mockImplementation(() => ((host.waits = false), new Promise(() => undefined)));
    render(open("c1"));
    await press(WORDS, "Edit");
    await reload();
    await waitFor(() => expect(places()).toEqual({ ...NONE, thread: times }));
    if (times) expect(chatUnsent.get("c1")!.values().next().value!.given).toMatchObject({ quote, heard: { duringSession: true } });
  });

  it("asks once of a chat that is not listed, however often the list changes", async () => {
    const { rerender } = await edit();
    const read = vi.spyOn(api, "conversation").mockClear();
    for (let i = 0; i < 3; i++) await act(async () => rerender(open("c2", [{ ...other, updatedAt: i }])));
    expect(read.mock.calls.filter(([id, last]) => id === "c1" && last === 1)).toHaveLength(1);
    expect(chatEdits.size).toBe(1);
  });

  it("goes to the box in sight where its chat is gone, and that is said", async () => {
    const { rerender } = await edit();
    host.gone = true;
    await act(async () => rerender(open("c2", [other])));
    await waitFor(() => expect(notice).toHaveBeenCalledWith("That chat is gone"));
    expect(chatEdits.size).toBe(0);
    expect(places()).toEqual({ ...NONE, box: 1 });
    expect(document.querySelector(".chats-composer")!.textContent).toContain(quote.text);
  });

  it("refused as it goes, is back in the box or the thread, with what it was about", async () => {
    vi.spyOn(api, "message").mockRejectedValue(new Error("KOS is halted."));
    await edit();
    await stop();
    await screen.findByText("Not sent");
    expect(places()).toEqual({ ...NONE, thread: 1 });
    expect(chatUnsent.get("c1")!.values().next().value!.given.quote).toEqual(quote);
  });
});

describe("files sent alone", () => {
  it("have their mark, with Edit and Retry and nothing to copy", async () => {
    serve(() => ({ events: [{ ...you("", 1), attachments: [{ name: "mugs.png" }] }, kos("Two mugs.", 2)] }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: /^More for your message “mugs.png”/ }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Edit", "Retry"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect([theBox().value, document.querySelector(".chats-composer")!.textContent]).toEqual(["", expect.stringContaining("mugs.png")]);
  });
});

describe("a message that did not reach KOS", () => {
  it("stands where it was sent, and is counted as none of KOS's", async () => {
    let events = [you("Message 9", 3), kos("New.", 4)];
    serve(() => ({ events, earlier: 6, ownerAbove: 3 }));
    const rewind = vi.spyOn(api, "rewind").mockResolvedValue({ reply: "", conversationId: "c1" });
    const message = vi.spyOn(api, "message").mockRejectedValueOnce(new Error("Failed to fetch"));
    page();
    const log = await screen.findByRole("log");
    await within(log).findByText("New.");
    const say = async (text: string): Promise<void> => {
      const box = await screen.findByRole("textbox", { name: "Message Garden" });
      fireEvent.change(box, { target: { value: text } });
      await act(async () => void fireEvent.keyDown(box, { key: "Enter" }));
    };
    await say("Water the basil");
    await within(log).findByText("Not sent");
    const now = Date.now() + 60_000;
    events = [...events, { kind: "message", role: "you", text: "Feed the cat", at: now }, { kind: "message", role: "kos", text: "Fed.", at: now + 1 }];
    message.mockResolvedValue({ reply: "Fed.", conversationId: "c1" } as never);
    await say("Feed the cat");
    await within(log).findByText("Fed.");
    const order = ["New.", "Water the basil", "Not sent", "Feed the cat", "Fed."].map((words) => log.textContent!.indexOf(words));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // KOS's own turns keep their numbers, and the one it never had has none.
    expect(within(log).getAllByRole("button", { name: /^More for your message / })).toHaveLength(3);
    await press("Feed the cat", "Retry");
    await waitFor(() => expect(rewind).toHaveBeenCalledWith("c1", { index: 4, at: now }, {}));
  }, 20_000);
});

describe("a chat opened again while KOS works in it", () => {
  afterEach(() => clearProgress("c1"));

  it("draws what KOS holds now, not the copy kept from before the turn", async () => {
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2)] }));
    const first = page();
    await screen.findByText("Here is a plan.");
    first.unmount();
    // Away, a message was sent and KOS is at work on it: the list says working, and the live view runs.
    seedProgress(["c1"]);
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2), you("Add a market trip", 3)] }));
    page("c1", [{ ...chat, activity: "working" }]);
    expect(await screen.findByText("Add a market trip", undefined, { timeout: 5000 })).toBeTruthy();
  });

  it("draws it though the message sent there is still being answered: left for another chat and come back to", async () => {
    const other: Conversation = { ...chat, id: "c2", title: "Kitchen" };
    let said: ChatEvent[] = [you("Plan the weekend", 1), kos("Here is a plan.", 2)];
    vi.spyOn(api, "conversation").mockImplementation(async (id: string) => ({ id, messages: [], pending: [], events: id === "c1" ? said : [you("Order flour", 1), kos("Ordered.", 2)] }));
    // The send answers when the turn ends, which it does not here.
    vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    const view = page("c1", [chat, other]);
    await screen.findByText("Here is a plan.");
    const box = await screen.findByRole("textbox", { name: /Message Garden/ });
    fireEvent.change(box, { target: { value: "Add a market trip" } });
    await act(async () => void fireEvent.keyDown(box, { key: "Enter" }));
    await waitFor(() => expect(api.message).toHaveBeenCalled(), { timeout: 5000 });
    // KOS has the message and is at work: the list says so, the live view runs, and its own copy has the first step.
    seedProgress(["c1"]);
    said = [...said, you("Add a market trip", 3), kos("Looking at the market's hours.", 4)];
    const working = [{ ...chat, activity: "working" as const }, other];
    view.rerender(pageOf("c2", working));
    // Each first read holds its placeholder its minimum (the kit's waiting rule): given the time a busy machine needs.
    await screen.findByText("Ordered.", undefined, { timeout: 5000 });
    view.rerender(pageOf("c1", working));
    expect(await screen.findByText("Looking at the market's hours.", undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getAllByText("Add a market trip").length).toBeGreaterThanOrEqual(1);
    // Three chats' worth of reads, each with its placeholder's hold: more than the default allows on a slow runner.
  }, 20_000);
});

describe("a chat opened again on the copy kept of it", () => {
  /** Opens the chat, lets it read, and leaves. */
  const visit = async (events: ChatEvent[], more: { earlier?: number; ownerAbove?: number } = {}): Promise<void> => {
    serve(() => ({ events, ...more }));
    const first = page();
    await screen.findByText(events.at(-1)!.kind === "message" ? (events.at(-1) as { text: string }).text : "", undefined, { timeout: 5000 });
    first.unmount();
  };

  it("says so when it cannot be read again, and reads again on Retry", async () => {
    await visit([you("Plan the weekend", 1), kos("Here is a plan.", 2)]);
    let fails = true;
    vi.spyOn(api, "conversation").mockImplementation(async () => {
      if (fails) throw new Error("offline");
      return { id: "c1", messages: [], pending: [], events: [you("Plan the weekend", 1), kos("Here is a plan.", 2), you("Add a market trip", 3), kos("Added.", 4)] };
    });
    page();
    // What was kept stays up, marked.
    expect(await screen.findByText("Couldn't load")).toBeTruthy();
    expect(screen.getByText("Here is a plan.")).toBeTruthy();
    fails = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Added.", undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText("Couldn't load")).toBeNull();
  }, 20_000);

  it("reads again by itself after a failed read", async () => {
    await visit([you("Plan the weekend", 1), kos("Here is a plan.", 2)]);
    let fails = true;
    vi.spyOn(api, "conversation").mockImplementation(async () => {
      if (fails) throw new Error("offline");
      return { id: "c1", messages: [], pending: [], events: [you("Plan the weekend", 1), kos("Here is a plan.", 2), kos("Added.", 4)] };
    });
    page();
    await screen.findByText("Couldn't load");
    // Nothing is pressed: the page asks again.
    fails = false;
    expect(await screen.findByText("Added.", undefined, { timeout: 9000 })).toBeTruthy();
  }, 20_000);

  it("lights the message a search opened it at only once this visit's read is in, counted from its cut", async () => {
    // Kept: two messages below a cut of two. Since then two more were said, so the cut is four.
    await visit([you("Third", 3), kos("Fourth", 4)], { earlier: 2, ownerAbove: 1 });
    let land: () => void = () => undefined;
    vi.spyOn(api, "conversation").mockImplementation(
      () =>
        new Promise((ok) => {
          land = () => ok({ id: "c1", messages: [], pending: [], events: [you("Fifth", 5), kos("Sixth", 6)], earlier: 4, ownerAbove: 2 });
        }),
    );
    window.location.hash = "#/chats/c1?at=5";
    page();
    await screen.findByText("Fourth");
    // Index 5 is "Sixth"; against the kept cut it would have been "Fourth"'s neighbour, or nothing.
    expect(document.querySelector(".bubble.is-found")).toBeNull();
    expect(window.location.hash).toContain("at=5");
    await act(async () => land());
    await waitFor(() => expect(document.querySelector(".bubble.is-found")?.textContent).toContain("Sixth"), { timeout: 5000 });
    expect(window.location.hash).not.toContain("at=");
    window.location.hash = "";
  }, 20_000);

  it("keeps the longer stretch Show earlier read when the read behind the kept copy lands after it", async () => {
    const short = { events: [you("Message 9", 3), kos("New.", 4)], earlier: 2, ownerAbove: 1 };
    const long = { events: [you("Message 0", 1), kos("Old.", 2), you("Message 9", 3), kos("New.", 4)] };
    await visit(short.events, { earlier: 2, ownerAbove: 1 });
    const lands: (() => void)[] = [];
    const asked: (number | undefined)[] = [];
    vi.spyOn(api, "conversation").mockImplementation((_id: string, last?: number) => {
      asked.push(last);
      const got = { id: "c1", messages: [], pending: [], ...(last && last > 60 ? long : short) };
      // The first read (behind the kept copy) is slow; those after it answer at once.
      return asked.length === 1 ? new Promise((ok) => lands.push(() => ok(got))) : Promise.resolve(got);
    });
    page();
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Show earlier messages (2)" })));
    expect(await screen.findByText("Message 0")).toBeTruthy();
    await act(async () => lands[0]!());
    await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(3));
    await act(async () => Promise.resolve());
    expect(screen.getByText("Message 0")).toBeTruthy();
    expect(asked.at(-1)).toBe(120);
  }, 20_000);

  it("keeps what the read after a send brought, for the next time it opens", async () => {
    let said: ChatEvent[] = [you("Plan the weekend", 1), kos("Here is a plan.", 2)];
    vi.spyOn(api, "conversation").mockImplementation(async () => ({ id: "c1", messages: [], pending: [], events: said }));
    vi.spyOn(api, "message").mockImplementation(async () => {
      said = [...said, you("Add a market trip", 3), kos("Added.", 4)];
      return { reply: "Added.", conversationId: "c1" } as never;
    });
    const first = page();
    await screen.findByText("Here is a plan.");
    const box = await screen.findByRole("textbox", { name: /Message Garden/ });
    fireEvent.change(box, { target: { value: "Add a market trip" } });
    await act(async () => void fireEvent.keyDown(box, { key: "Enter" }));
    await screen.findByText("Added.", undefined, { timeout: 5000 });
    first.unmount();
    // Opened again with KOS not answering: the kept copy already has the answer.
    vi.spyOn(api, "conversation").mockReturnValue(new Promise(() => undefined));
    page();
    expect(await screen.findByText("Added.", undefined, { timeout: 5000 })).toBeTruthy();
  }, 20_000);
});

describe("the chat's box", () => {
  it("lets Shift+Tab leave it, and no key there changes Ask or Auto", async () => {
    serve(() => ({ events: [] }));
    const setMode = vi.spyOn(api, "setChatMode" as never).mockResolvedValue({} as never);
    page();
    const box = await screen.findByRole("textbox", { name: /Message Garden/ });
    const leaving = fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
    // Not prevented: the browser moves the focus back, as from any box.
    expect(leaving).toBe(true);
    expect(screen.getByRole("button", { name: /^Mode and model: .*Ask$/ })).toBeTruthy();
    expect(setMode).not.toHaveBeenCalled();
  });
});

describe("Send, then another chat", () => {
  it("sends to the chat it was pressed in, whichever is shown since", async () => {
    serve(() => ({ events: [] }));
    const sent = vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    const other: Conversation = { ...chat, id: "c2", title: "Kitchen" };
    const { rerender } = render(pageOf("c1", [chat, other]));
    const type = async (title: string, words: string): Promise<void> => {
      const box = await screen.findByRole("textbox", { name: `Message ${title}` });
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: "Enter" });
    };
    await type("Garden", "water the plants");
    rerender(pageOf("c2", [chat, other]));
    await type("Kitchen", "order the tiles");
    await waitFor(() => expect(sent.mock.calls.map(([words, to]) => [words, to])).toEqual([["water the plants", "c1"], ["order the tiles", "c2"]]));
  });
});

describe("words the owner said or typed", () => {
  const other: Conversation = { ...chat, id: "c2", title: "Kitchen" };
  const both = [chat, other];
  const WORDS = "water the plants";
  const field = async (title: string): Promise<HTMLTextAreaElement> => screen.findByRole<HTMLTextAreaElement>("textbox", { name: `Message ${title}` });
  type Way = { name: string; walk: (s: { open: (id: string, list?: Conversation[]) => Promise<void>; fail: (err?: Error) => Promise<void>; pass: () => Promise<void> }) => Promise<void>; to: "KOS" | "Garden" | "Kitchen" };
  const failed = new Error("Failed to fetch");
  const WAYS: Way[] = [
    { name: "sent", walk: async (s) => s.pass(), to: "KOS" },
    { name: "sent, the chat left", walk: async (s) => (await s.open("c2"), await s.pass()), to: "KOS" },
    { name: "failed", walk: async (s) => s.fail(failed), to: "Garden" },
    { name: "failed, then the chat left and come back to", walk: async (s) => (await s.fail(failed), await s.open("c2"), await s.open("c1")), to: "Garden" },
    { name: "failed, then the chat drawn again", walk: async (s) => (await s.fail(failed), await s.open("c1", [{ ...chat, updatedAt: 9 }, other])), to: "Garden" },
    { name: "the chat left, then failed", walk: async (s) => (await s.open("c2"), await s.fail(failed)), to: "Garden" },
    { name: "the chat left and come back to, then failed", walk: async (s) => (await s.open("c2"), await s.open("c1"), await s.fail(failed)), to: "Garden" },
    { name: "taken back by a Stop, the chat left", walk: async (s) => (await s.open("c2"), await s.fail(new UnreadError("Not sent: Stop was pressed before KOS read this.", WORDS))), to: "Garden" },
    { name: "the chat gone, another in sight", walk: async (s) => (await s.open("c2", [other]), await s.fail(new Error("not found"))), to: "Kitchen" },
  ];
  for (const { name, walk, to } of WAYS) {
    it(`are in one place: ${name}`, async () => {
      serve(() => ({ events: [] }));
      let pass: (r: { reply: string }) => void = () => undefined;
      let refuse: (err: Error) => void = () => undefined;
      let failing = false;
      vi.spyOn(api, "message").mockImplementation(() => new Promise((yes, no) => ((pass = yes), (refuse = no))));
      let list = both;
      const { rerender } = render(pageOf("c1", both));
      const open = async (id: string, next = list): Promise<void> => {
        list = next;
        await act(async () => rerender(pageOf(id, next)));
        await field(next.find((c) => c.id === id)!.title!);
      };
      const box = await field("Garden");
      fireEvent.change(box, { target: { value: WORDS } });
      await act(async () => void fireEvent.keyDown(box, { key: "Enter" }));
      await walk({ open, pass: async () => act(async () => pass({ reply: "Done." })), fail: async (err = failed) => ((failing = true), act(async () => refuse(err))) });
      /** Where they stand in a chat: its box, or its thread as not sent. */
      const inChat = async (id: string): Promise<number> => {
        const found = list.find((c) => c.id === id);
        if (!found) return 0;
        await open(id);
        return ((await field(found.title!)).value.split(WORDS).length - 1) + screen.queryAllByRole("button", { name: "Retry" }).length;
      };
      expect({ KOS: failing ? 0 : 1, Garden: await inChat("c1"), Kitchen: await inChat("c2") }).toEqual({ KOS: 0, Garden: 0, Kitchen: 0, [to]: 1 });
    });
  }

  it("say, where the owner is now, which chat they wait in", async () => {
    serve(() => ({ events: [] }));
    let refuse: (err: Error) => void = () => undefined;
    vi.spyOn(api, "message").mockReturnValue(new Promise((_, no) => (refuse = no)));
    const notice = vi.fn();
    const at = (id: string) => <ChatsPage {...(pageOf(id, both) as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onNotice={notice} />;
    const { rerender } = render(at("c1"));
    const box = await field("Garden");
    fireEvent.change(box, { target: { value: WORDS } });
    await act(async () => void fireEvent.keyDown(box, { key: "Enter" }));
    await act(async () => rerender(at("c2")));
    await act(async () => refuse(failed));
    expect(notice).toHaveBeenCalledWith("Failed to fetch. Kept in Garden.");
  });
});

describe("a message whose answer the line lost", () => {
  /** What KOS has: how each id stands, and whether it answers at all. */
  let has: Record<string, HadMessage>;
  let down: boolean;
  let went: { text: string; mid: string; again?: boolean; files: number }[];
  /** Ends each send in turn, in the order they went. */
  let ends: ((err: Error) => void)[];
  let events: ChatEvent[];

  beforeEach(() => {
    [has, down, went, ends, events] = [{}, false, [], [], []];
    serve(() => ({ events }));
    vi.spyOn(api, "message").mockImplementation((text, _to, files, _heard, sent) => {
      went.push({ text, ...sent!, files: files?.length ?? 0 });
      return new Promise((_, no) => ends.push(no));
    });
    vi.spyOn(api, "standings").mockImplementation(async (mids) => {
      if (down) throw new Unreached();
      return { standings: Object.fromEntries(mids.flatMap((m) => (has[m] ? [[m, has[m]]] : []))) };
    });
  });
  const box = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Message Garden/ });
  async function say(words: string): Promise<void> {
    fireEvent.change(await box(), { target: { value: words } });
    await act(async () => void fireEvent.keyDown(await box(), { key: "Enter" }));
  }
  /** The page is read anew: what lived in memory is gone, and it is another page to what is kept. */
  let pages = 0;
  const reload = async (): Promise<void> => {
    cleanup();
    chatDrafts.boxes.clear();
    chatUnsent.clear();
    chatPage.began = false;
    Object.assign(chatKept, { page: `page-${++pages}`, messages: new Map(), boxes: new Map() });
    page();
    await box();
    await act(async () => new Promise((done) => setTimeout(done, 20)));
  };
  const lose = (n = 0) => act(async () => ends[n]!(new Unreached()));
  const press = async (name: string) => act(async () => void fireEvent.click(await screen.findByRole("button", { name })));
  const kept = (text: string, mid: string): ChatEvent => ({ kind: "message", role: "you", text, at: Date.now(), mid: `dashboard:${mid}` });
  const threadHas = (words: string) => within(screen.getByRole("log")).queryAllByText(words).length;

  it.each([["the line is out", new Unreached()], ["KOS cannot read it", new Error("The disk is full.")]])("was answered, and is never said not to be sent, where the chat is not read after it as %s", async (_, why) => {
    const out = why.name === "Unreached";
    page();
    vi.spyOn(api, "message").mockResolvedValue({} as never);
    // A KOS from before standings: it can say nothing of the message.
    const asked = vi.spyOn(api, "standings").mockRejectedValue(new HttpError(404, "not found"));
    await box();
    const read = vi.spyOn(api, "conversation").mockRejectedValue(why);
    await say("water the beds");
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    if (out) {
      await act(async () => new Promise((done) => setTimeout(done, 50)));
      expect(screen.queryByText(why.message)).toBeNull();
    } else await screen.findByText(why.message);
    expect([asked.mock.calls.length, chatUnsent.get("c1")?.size ?? 0, screen.queryByText("Not sent"), screen.queryByRole("button", { name: "Retry" })]).toEqual([0, 0, null, null]);
    expect(threadHas("water the beds")).toBe(1);
    // Read once KOS can be reached, with what it answered.
    read.mockResolvedValue({ id: "c1", messages: [], pending: [], events: [{ kind: "message", role: "you", text: "water the beds", at: 1 }, { kind: "message", role: "kos", text: "Watered.", at: 2 }], earlier: 0, ownerAbove: 0 } as never);
    if (out) await screen.findByText("Watered.", undefined, { timeout: 5_000 });
    expect(threadHas("water the beds")).toBe(1);
  });

  it("goes from the thread where another KOS answers, and what is being typed stays", async () => {
    page();
    await say("water the beds");
    await lose();
    expect([await screen.findByText("Not sent"), chatHand.typing()]).toEqual([expect.anything(), false]);
    fireEvent.change(await box(), { target: { value: "feed the cat" } });
    act(() => chatHand.drop());
    expect([threadHas("water the beds"), screen.queryByRole("button", { name: "Retry" }), (await box()).value, chatHand.typing()]).toEqual([0, null, "feed the cat", true]);
  });

  it("says how it failed when it was sent again, not that the chat was not read after", async () => {
    page();
    await say("water the beds");
    await lose();
    vi.spyOn(api, "message").mockResolvedValue({ repeat: { standing: "failed", why: "The model is down." } } as never);
    vi.spyOn(api, "conversation").mockRejectedValue(new Error("The disk is full."));
    await press("Retry");
    expect(await screen.findByText("The model is down.")).toBeTruthy();
    expect(screen.queryByText("The disk is full.")).toBeNull();
  });

  it("is given no verdict until KOS answers again, and then stands as sent where it has it", async () => {
    page();
    await say("water the beds");
    down = true;
    await lose();
    expect(threadHas("water the beds")).toBe(1);
    expect(screen.queryByText("Not sent")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    has = { [went[0]!.mid]: { standing: "answered" } };
    events = [kept("water the beds", went[0]!.mid)];
    down = false;
    await waitFor(() => expect(chatUnsent.get("c1")?.size).toBe(0), { timeout: 5_000 });
    expect([threadHas("water the beds"), screen.queryByText("Not sent"), (await box()).value]).toEqual([1, null, ""]);
  });

  it("says Not sent where KOS never had it: Retry is the same message, Edit another", async () => {
    page();
    await say("water the beds");
    await lose();
    await press("Retry");
    expect(went.map((w) => [w.mid, w.again])).toEqual([[went[0]!.mid, undefined], [went[0]!.mid, true]]);
    await lose(1);
    await press("Edit");
    expect([threadHas("water the beds"), (await box()).value]).toEqual([0, "water the beds"]);
    await say("water the beds twice");
    expect(went[2]!.mid).not.toBe(went[0]!.mid);
  });

  it("keeps the bubble as sent and says KOS's words where its turn began and failed", async () => {
    page();
    await say("water the beds");
    has = { [went[0]!.mid]: { standing: "failed", why: "The model is down." } };
    events = [kept("water the beds", went[0]!.mid)];
    await act(async () => ends[0]!(new Error("The model is down.")));
    expect(await screen.findByText("The model is down.")).toBeTruthy();
    expect([threadHas("water the beds"), screen.queryByText("Not sent"), (await box()).value]).toEqual([1, null, ""]);
  });

  it("says once that a restart cut the turn, where the chat does", async () => {
    page();
    await say("water the beds");
    const why = "KOS restarted while it was running.";
    has = { [went[0]!.mid]: { standing: "failed", why } };
    events = [kept("water the beds", went[0]!.mid), { kind: "message", role: "kos", text: `Stopped before it finished: ${why}`, at: Date.now() }];
    await lose();
    expect([screen.getAllByText(new RegExp(why)).length, threadHas("water the beds")]).toEqual([1, 1]);
  });

  it("says Not sent of words KOS has and did not run, and why, the owner's to send again", async () => {
    page();
    await say("water the beds");
    has = { [went[0]!.mid]: { standing: "notrun", why: "KOS is halted." } };
    await act(async () => ends[0]!(new Error("KOS is halted.")));
    expect([threadHas("water the beds"), !!screen.queryByText("Not sent"), !!screen.queryByText("KOS is halted.")]).toEqual([1, true, true]);
    await press("Retry");
    expect(went[1]).toMatchObject({ mid: went[0]!.mid, again: true });
  });

  it("gives back what a Stop took, a turn seen to run or not", async () => {
    page();
    await say("water the beds");
    has = { [went[0]!.mid]: { standing: "running" } };
    await act(async () => ends[0]!(new UnreadError("Not sent: Stop was pressed before KOS read this.", "water the beds")));
    expect([threadHas("water the beds"), (await box()).value]).toEqual([0, "water the beds"]);
  });

  it("is told from another of the same words, and from another photo, by its id alone", async () => {
    page();
    await say("yes");
    await lose();
    await say("yes");
    await lose(1);
    expect(screen.getAllByText("Not sent")).toHaveLength(2);
    events = [kept("yes", went[1]!.mid)];
    has = { [went[1]!.mid]: { standing: "answered" } };
    // The second lands late: the chat, read again, shows it once, and the first still waits to be sent.
    cleanup();
    page();
    await waitFor(() => expect([threadHas("yes"), screen.getAllByText("Not sent").length]).toEqual([2, 1]));
  });

  it("clears no other photo's bubble, though neither has words", async () => {
    const photo = (mid: string, unsent?: "unsent") => ({ kind: "message" as const, role: "you" as const, text: "", at: Date.now(), mid: `dashboard:${mid}`, attachments: [{ name: `${mid}.png` }], ...(unsent ? { unsent } : {}) });
    chatUnsent.set("c1", new Map(["photo-one", "photo-two"].map((mid, n) => [`dashboard:${mid}`, { bubble: photo(mid, "unsent"), given: { text: "", files: [], again: { id: mid, n } } }])));
    events = [photo("photo-two"), kos("Nice.", 1)];
    page();
    await screen.findByText("Nice.");
    await waitFor(() => expect(screen.getAllByText("Not sent")).toHaveLength(1));
    expect([...chatUnsent.get("c1")!.keys()]).toEqual(["dashboard:photo-one"]);
    expect(screen.getAllByText(/photo-two\.png/)).toHaveLength(1);
  });

  it("is still here after a reload, and so are words given back into a box, until sent or cleared", async () => {
    page();
    await say("water the beds");
    down = true;
    await lose();
    await reload();
    down = false;
    await screen.findByText("Not sent", undefined, { timeout: 5_000 });
    await press("Edit");
    await act(async () => void fireEvent.change(await box(), { target: { value: "water the beds at noon" } }));
    await waitFor(() => expect(localStorage.getItem("kos.unsent")).toContain("at noon"), { timeout: 2_000 });
    await reload();
    expect((await box()).value).toBe("water the beds at noon");
    await act(async () => void fireEvent.change(await box(), { target: { value: "" } }));
    await reload();
    expect((await box()).value).toBe("");
    expect(localStorage.getItem("kos.unsent")).toBeNull();
  });

  it("is not another KOS's at the same address, and a message whose files are not kept says so", async () => {
    const opened = async (): Promise<void> => {
      page();
      await waitFor(() => expect(chatPage.began).toBe(true));
      await act(async () => undefined);
    };
    chatPage.began = false;
    await opened();
    const id = "photo-message-0001";
    chatKept.message(id, { chat: "c1", words: "how is this one", at: Date.now(), files: true });
    const written = localStorage.getItem("kos.unsent")!;
    await reload();
    expect((await box()).value).toBe("how is this one");
    expect(screen.getByText(MESSAGE_WORDS.files)).toBeTruthy();
    chatKept.clear();
    localStorage.setItem("kos.unsent", written);
    vi.spyOn(api, "status").mockResolvedValue({ id: "kos-2" } as never);
    await reload();
    // Its id is asked for twice.
    await waitFor(() => expect(localStorage.getItem("kos.unsent")).toBeNull(), { timeout: 5_000 });
    expect((await box()).value).toBe("");
  });

  it("is asked for again, as long as it takes, where KOS answers but does not say: a queued message runs once", async () => {
    page();
    await say("water the beds");
    // Starting: its port answers 503, for the send and for the question after it.
    const starting = new HttpError(503, "KOS is starting.");
    const asked = vi.spyOn(api, "standings").mockRejectedValue(starting);
    await act(async () => ends[0]!(starting));
    expect([threadHas("water the beds"), screen.queryByText("Not sent"), screen.queryByText("KOS is starting."), (await box()).value]).toEqual([1, null, null, ""]);
    await new Promise((done) => setTimeout(done, 300));
    // The wake of KOS answering anything does not have it asked again and again.
    expect(asked.mock.calls.length).toBeLessThan(3);
    asked.mockRejectedValueOnce(new HttpError(401, "unauthorized")).mockResolvedValue({ standings: { [went[0]!.mid]: { standing: "waiting" } } });
    events = [kept("water the beds", went[0]!.mid)];
    await waitFor(() => expect(chatUnsent.get("c1")?.size).toBe(0), { timeout: 9_000 });
    expect([threadHas("water the beds"), screen.queryByText("Not sent"), (await box()).value, went.length]).toEqual([1, null, "", 1]);
  }, 15_000);

  it("is let go of with its files once given back long ago, the oldest first", () => {
    for (let n = 0; n < 30; n++) lapse(`m${n}`, { chat: "c1", n, files: [] });
    expect([chatLapsed.size, chatLapsed.has("m9"), chatLapsed.has("m10")]).toEqual([20, false, true]);
  });

  it("was never had where KOS is from before it could say", async () => {
    page();
    await say("water the beds");
    vi.spyOn(api, "standings").mockRejectedValue(new HttpError(404, "not found"));
    await lose();
    expect(await screen.findByText("Not sent")).toBeTruthy();
  });

  it("leaves the box where KOS had it after all, unless the owner has touched it since: then it is said", async () => {
    for (const touched of [false, true]) {
      events = [];
      const { unmount } = page();
      await say("water the beds");
      await lose(went.length - 1);
      await press("Edit");
      if (touched) await act(async () => void fireEvent.change(await box(), { target: { value: "water the beds at noon" } }));
      const sent = went.at(-1)!.mid;
      // The next look at the chat has it.
      events = [kept("water the beds", sent)];
      vi.spyOn(api, "standings").mockResolvedValue({ standings: { other: { standing: "answered" } } });
      unmount();
      page();
      await waitFor(() => expect(threadHas("water the beds")).toBe(1));
      expect([(await box()).value, screen.queryByText(MESSAGE_WORDS.took) !== null]).toEqual(touched ? ["water the beds at noon", true] : ["", false]);
      cleanup();
      chatDrafts.boxes.clear();
    }
  });

  it("says so where its chat is gone, the words in the box in sight", async () => {
    const other: Conversation = { ...chat, id: "c2", title: "Kitchen" };
    const notice = vi.fn();
    const at = (id: string, list: Conversation[]) => <ChatsPage {...(pageOf(id, list) as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onNotice={notice} />;
    const { rerender } = render(at("c1", [chat, other]));
    await say("water the beds");
    await act(async () => rerender(at("c2", [other])));
    await lose();
    expect(notice).toHaveBeenCalledWith("That chat is gone");
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message Kitchen" })).value).toBe("water the beds");
  });
});

describe("words a Stop took before KOS read them", () => {
  it("come back in the order they were said, two of them as one", async () => {
    serve(() => ({ events: [] }));
    vi.spyOn(api, "tookBack").mockResolvedValue({ ok: true });
    const backs: ((err: Error) => void)[] = [];
    const sent = vi.spyOn(api, "message").mockImplementation(() => new Promise((_, reject) => backs.push(reject)));
    page();
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Message Garden/ });
    for (const [i, words] of ["book the flight", "use the Visa", "take the train"].entries()) {
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(i + 1));
    }
    fireEvent.change(box, { target: { value: "and a window" } });
    for (const [i, words] of [[1, "use the Visa"], [2, "take the train"]] as const) await act(async () => backs[i]!(new UnreadError("Not sent: Stop was pressed before KOS read this.", words, `b${i}`)));
    await waitFor(() => expect(box.value).toBe("use the Visa\ntake the train\nand a window"));
  });

  it("come back to the box as they stood, ahead of what was typed since, never dropped", async () => {
    serve(() => ({ events: [] }));
    const told = vi.spyOn(api, "tookBack").mockResolvedValue({ ok: true });
    let takeBack: (err: Error) => void = () => undefined;
    const sent = vi
      .spyOn(api, "message")
      // The turn that runs, and is stopped; then the words that waited behind it.
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementationOnce(() => new Promise((_, reject) => (takeBack = reject)));
    page();
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Message Garden/ });
    const say = (words: string, send: boolean): void => {
      fireEvent.change(box, { target: { value: words } });
      if (send) fireEvent.keyDown(box, { key: "Enter" });
    };
    say("book the flight", true);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    say("use the Visa", true);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    say("and a window", false);
    // Stop: KOS hands the waiting words back, as edited in their row while they waited.
    await act(async () => takeBack(new UnreadError("Not sent: Stop was pressed before KOS read this.", "use the Visa on file", "b1")));
    await waitFor(() => expect(box.value).toBe("use the Visa on file\nand a window"));
    expect(sent).toHaveBeenCalledTimes(2);
    // KOS hears they are in the box, so it writes no note of them. Said once, until the owner types.
    expect(told).toHaveBeenCalledWith("b1");
    expect(screen.getAllByText(/Not sent/).map((e) => [e.className, e.textContent])).toEqual([["box-line", "Not sent"]]);
    say(`${box.value} seat`, false);
    expect(screen.queryByText("Not sent")).toBeNull();
  });

  it("come back to the box when they were sent by Retry, which has no bubble under a running turn", async () => {
    serve(() => ({ events: [] }));
    let takeBack: (err: Error) => void = () => undefined;
    const sent = vi
      .spyOn(api, "message")
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementationOnce(() => new Promise((_, reject) => (takeBack = reject)));
    page();
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Message Garden/ });
    for (const [n, words] of ["use the Visa", "book the flight"].entries()) {
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(n + 1));
      if (!n) await screen.findByRole("button", { name: "Retry" });
    }
    fireEvent.change(box, { target: { value: "and a window" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(3));
    expect(box.value).toBe("and a window");
    await act(async () => takeBack(new UnreadError("Not sent: Stop was pressed before KOS read this.", "use the Visa")));
    await waitFor(() => expect(box.value).toBe("use the Visa\nand a window"));
  });
});

describe("the chat list's menu", () => {
  it("renames from the list, with no chat open", async () => {
    serve(() => ({ events: [] }));
    const renamed = vi.spyOn(api, "renameConversation").mockResolvedValue({} as never);
    page(null);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Garden" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Rename/ }));
    const dialog = await screen.findByRole("dialog", { name: "Rename chat" });
    const title = within(dialog).getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Vegetable garden" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(renamed).toHaveBeenCalledWith("c1", "Vegetable garden"));
  });

  it("says an archive, and offers Undo", async () => {
    serve(() => ({ events: [] }));
    const archive = vi.spyOn(api, "archiveConversation").mockResolvedValue({} as never);
    render(<ToastHost />);
    page(null);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Garden" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Archive/ }));
    expect(await screen.findByText("Archived “Garden”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(archive).toHaveBeenLastCalledWith("c1", false));
  });
});

describe("a chat row, heard", () => {
  it("leads with the title, says its state once, then when", () => {
    const now = Date.now();
    expect(chatRowWords("Fetch the status page", { activity: "needs-you", updatedAt: now - 60_000 })).toBe("Fetch the status page, needs you, 1m ago");
    expect(chatRowWords("Main", { activity: "idle", unread: false, updatedAt: now - 5_000 })).toBe("Main, just now");
    expect(chatRowWords("Lisbon", { activity: "idle", unread: true, updatedAt: now - 5_000 }, { queued: 2 })).toBe("Lisbon, unread, 2 queued, just now");
  });

  it("heads the landing with the page's bar, the things to ask KOS under it", async () => {
    serve(() => ({ events: [] }));
    page(null);
    expect(await screen.findByRole("heading", { level: 1, name: "New chat" })).toBeTruthy();
    for (const words of CHAT_ASKS.dashboard) expect(screen.getByRole("button", { name: words })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Chats" })).toBeTruthy();
  });
});

describe("an empty chat", () => {
  const asks = (): number => CHAT_ASKS.dashboard.filter((words) => screen.queryByRole("button", { name: words })).length;
  let tell: (event: ProgressEvent) => void;
  beforeEach(() => {
    vi.spyOn(socket, "watch").mockImplementation((_name, _params, told) => {
      tell = (event) => (told as (m: unknown) => void)({ event });
      return () => undefined;
    });
    serve(() => ({ events: [] }));
  });
  afterEach(() => clearProgress("c1"));

  for (const from of ["dashboard", "discord"])
    it(`offers nothing to ask once a turn begins in it, on words said ${from === "dashboard" ? "here" : "on another surface"}`, async () => {
      page();
      await waitFor(() => expect(asks()).toBe(3), { timeout: 4000 });
      act(() => tell({ kind: "turn-start", conversationId: "c1", said: "water the plants", from }));
      expect(await screen.findByText("water the plants")).toBeTruthy();
      await waitFor(() => expect(asks()).toBe(0));
      expect(document.querySelector(".chat-empty:not([inert])")).toBeNull();
    });

  it("offers nothing while the list says a turn is at work, or in a chat that is not KOS's to be asked in", async () => {
    for (const other of [{ activity: "working" }, { kind: "schedule" }, { kind: "surface", channel: "discord" }, { projectSlug: "garden" }] as Partial<Conversation>[]) {
      page("c1", [{ ...chat, ...other }]);
      await waitFor(() => expect(document.querySelector(".chat-empty, .bubble.live"), JSON.stringify(other)).not.toBeNull(), { timeout: 4000 });
      expect(asks(), JSON.stringify(other)).toBe(0);
      cleanup();
    }
  });

  it("puts the cursor in the box when a thing to ask is pressed", async () => {
    vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    page();
    const ask = await screen.findByRole("button", { name: CHAT_ASKS.dashboard[0] }, { timeout: 4000 });
    ask.focus();
    fireEvent.click(ask);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /Message Garden/ }));
  });
});

describe("a schedule's thread", () => {
  const digest: Conversation = { ...chat, id: "cron:28", title: "School Morning Digest", kind: "schedule" };

  it("is in the rail's Schedules, open, and opens as itself rather than as missing", async () => {
    localStorage.clear();
    serve(() => ({ events: [kos("The digest was not posted.", 3)] }));
    vi.spyOn(api, "conversations").mockResolvedValue([chat, digest]);
    const opened: string[] = [];
    render(
      <ChatsPage
        conversations={[chat, digest]}
        projects={[]}
        activeId="cron:28"
        approvals={[]}
        deciding={new Set()}
        agents={[]}
        onOpenAgent={() => undefined}
        crons={[]}
        onEditCron={() => undefined}
        onOpen={(id) => opened.push(id)}
        onOpenProject={() => undefined}
        onAside={() => undefined}
        onNotice={() => undefined}
        onChanged={() => undefined}
        onDecide={() => undefined}
      />,
    );
    await screen.findByText("The digest was not posted.");
    expect(document.body.textContent).not.toMatch(/not found/i);
    const group = screen.getByRole("button", { name: /Schedules/ });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    const rows = [...document.querySelectorAll<HTMLAnchorElement>("a.chats-item--job")];
    expect(rows.map((a) => a.getAttribute("href"))).toEqual(["#/chats/cron%3A28"]);
    // Heard in words, as every chat's row is: not "5m".
    expect(rows[0]!.getAttribute("aria-label")).toMatch(/^School Morning Digest, .* ago$/);
  });
});

describe("a blob's work for a project", () => {
  const career = { slug: "interview_prep", name: "Career", type: "tracker", status: "active", lastTouchedAt: 1 };
  const home: Conversation = { ...chat, id: "agent:follow-ups", title: "Follow ups", kind: "agent", role: "follow-ups" };
  const asked: Conversation = { ...chat, id: "cmwtr85gv2:owner", title: "Follow ups", projectSlug: "interview_prep", role: "follow-ups", blob: "follow-ups" };
  const own: Conversation = { ...chat, id: "mock", title: "Mock interview", projectSlug: "interview_prep" };
  const orchestrator: Conversation = { ...chat, id: "project:interview_prep", title: "Career", kind: "project", projectSlug: "interview_prep" };
  const all = [home, asked, own, orchestrator];
  const scope = { onBack: () => undefined, onOpenPage: () => undefined, onOpenFile: () => undefined, onError: () => undefined };

  function scoped(mode: { agent: string } | { project: string }, onOpen: (id: string) => void = () => undefined, activeId?: string): void {
    serve(() => ({ events: [] }));
    vi.spyOn(api, "conversations").mockResolvedValue(all);
    render(
      <ChatsPage
        conversations={all}
        projects={[career]}
        activeId={activeId ?? ("agent" in mode ? home.id : orchestrator.id)}
        {...("agent" in mode ? { agent: { name: mode.agent, ...scope, onRemoved: () => undefined } } : { project: { slug: mode.project, ...scope } })}
        approvals={[]}
        deciding={new Set()}
        agents={[]}
        onOpenAgent={() => undefined}
        crons={[]}
        onEditCron={() => undefined}
        onOpen={onOpen}
        onOpenProject={() => undefined}
        onAside={() => undefined}
        onNotice={() => undefined}
        onChanged={() => undefined}
        onDecide={() => undefined}
      />,
    );
  }

  it("is listed in the blob's panel, named for the project that asked, with no rail beside the thread", async () => {
    vi.spyOn(api, "agents").mockResolvedValue({ agents: [{ name: "follow-ups", description: "Chases follow ups", brief: "", path: "blobs/follow-ups/blob.md", folder: "blobs/follow-ups", updatedAt: 0, conversationId: home.id } as AgentInfo], invalid: [] });
    const onOpen = vi.fn();
    scoped({ agent: "follow-ups" }, onOpen);
    const chats = await screen.findByRole("list", { name: "Its chats" });
    expect(screen.queryByRole("complementary", { name: "Chats in this project" })).toBeNull();
    expect(within(chats).getByRole("button", { name: "Its own chat" }).tabIndex).toBe(0);
    expect(within(chats).getByRole("button", { name: /^Career/ }).tabIndex).toBe(0);
    fireEvent.click(within(chats).getByRole("button", { name: /^Career/ }));
    expect(onOpen).toHaveBeenCalledWith("cmwtr85gv2:owner");
  });

  it("wears the Blob tag only while the blob exists", async () => {
    serve(() => ({ events: [] }));
    const left: Conversation = { ...asked, id: "c-left", title: "Left behind", blob: undefined };
    for (const [c, tagged] of [[asked, true], [left, false]] as const) {
      const view = render(
        <ChatsPage
          conversations={[c]}
          projects={[career]}
          activeId={c.id}
          approvals={[]}
          deciding={new Set()}
          agents={[]}
          onOpenAgent={() => undefined}
          crons={[]}
          onEditCron={() => undefined}
          onOpen={() => undefined}
          onOpenProject={() => undefined}
          onAside={() => undefined}
          onNotice={() => undefined}
          onChanged={() => undefined}
          onDecide={() => undefined}
        />,
      );
      // The role is said at the foot of the chat's menu, not beside the title, which opens nothing.
      await screen.findByRole("heading", { name: new RegExp(c.title) });
      expect(within(view.container.querySelector<HTMLElement>(".chats-view-head")!).queryByRole("button", { name: new RegExp(c.title) })).toBeNull();
      fireEvent.click(view.container.querySelector(".page-bar-more")!);
      expect((await screen.findByRole("menu")).querySelector(".kos-menu-facts")?.textContent?.includes("Role Blob")).toBe(tagged);
      view.unmount();
    }
  });

  it("says on its bar that it read outside text, and opens its trust from there", async () => {
    serve(() => ({ events: [] }));
    const tainted: Conversation = { ...asked, id: "c-read", title: "Read the web", blob: undefined, tainted: "a web page" };
    render(
      <ChatsPage
        conversations={[tainted]}
        projects={[career]}
        activeId={tainted.id}
        approvals={[]}
        deciding={new Set()}
        agents={[]}
        onOpenAgent={() => undefined}
        crons={[]}
        onEditCron={() => undefined}
        onOpen={() => undefined}
        onOpenProject={() => undefined}
        onAside={() => undefined}
        onNotice={() => undefined}
        onChanged={() => undefined}
        onDecide={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Read outside text" }));
    expect(screen.getByRole("dialog", { name: "About Read the web" }).querySelector(".kos-chat-flags")).toBeTruthy();
  });

  it("in a narrow project, a chat that is not there has the back to the project's page and no name that opens nothing", async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("max-width: 860px"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
    try {
      window.location.hash = "#/project/interview_prep/gone";
      scoped({ project: "interview_prep" }, () => undefined, "gone");
      expect(await screen.findByText("No such thread in this project.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Chats, / })).toBeNull();
      expect(screen.queryByRole("complementary", { name: "Chats in this project" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Back to Career" }));
      await waitFor(() => expect(window.location.hash).toBe("#/project/interview_prep"));
    } finally {
      window.matchMedia = wide;
    }
  });

  it("is not among the chats of the project that asked", async () => {
    scoped({ project: "interview_prep" });
    const rail = await screen.findByRole("complementary", { name: "Chats in this project" });
    expect(within(rail).getByRole("link", { name: /^Mock interview/ })).toBeTruthy();
    expect(within(rail).queryByRole("link", { name: /^Follow ups/ })).toBeNull();
  });
});

describe("the dashboard's microphone", () => {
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
    vi.stubGlobal("webkitSpeechRecognition", Heard);
    localStorage.setItem("kos.voice.leaves", "yes");
    serve(() => ({ events: [you("Plan the weekend", 1), kos("Here is a plan.", 2)] }));
  });
  afterEach(() => (localStorage.removeItem("kos.voice.leaves"), void vi.stubGlobal("webkitSpeechRecognition", undefined)));
  const press = async (name: string): Promise<void> => {
    const button = await screen.findByRole("button", { name });
    await act(async () => void fireEvent.click(button));
  };
  /** `POST /api/message`'s words and how each said it was heard. */
  const sends = (overWork = false) => {
    vi.spyOn(api, "status").mockResolvedValue({ overWork } as never);
    const message = vi.spyOn(api, "message").mockResolvedValue({ reply: "" });
    return () => message.mock.calls.map(([text, , , heard]) => [text, heard && { during: heard.duringSession, at: heard.at.length }]);
  };

  it("is not there, nor hands-free, where the browser has no recognizer", async () => {
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    page();
    await screen.findByRole("button", { name: "Send" });
    for (const name of ["Talk to KOS", "Hands-free", "Mute"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("sends what it hears marked as heard, listens on hands-free, and reads no page command in it", async () => {
    const sent = sends();
    const aside = vi.fn();
    render(<ChatsPage {...(pageOf() as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onAside={aside} overWork />);
    await press("Talk to KOS");
    await press("Hands-free");
    await act(async () => Heard.last.say("btw what is this"));
    expect(sent()).toEqual([["btw what is this", { during: true, at: 1 }]]);
    await press("Mute");
    expect(screen.getByText("Muted")).toBeTruthy();
    await press("Stop listening");
    expect(aside).not.toHaveBeenCalled();
  });

  it("asks once before the voice leaves the computer, and not at all where it stays", async () => {
    sends();
    localStorage.setItem("kos.voice.leaves", "true");
    const { unmount } = page();
    await press("Talk to KOS");
    expect(screen.getByText(/^Sends your voice to .+\.$/)).toBeTruthy();
    expect(screen.queryByText("Listening…")).toBeNull();
    await press("Allow");
    expect(screen.getByText("Listening…")).toBeTruthy();
    unmount();
    page();
    await press("Talk to KOS");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByText("Listening…")).toBeTruthy();
    cleanup();

    localStorage.removeItem("kos.voice.leaves");
    class Local extends Heard {
      static available = async (): Promise<string> => "available";
      get processLocally(): boolean {
        return true;
      }
      set processLocally(_: boolean) {}
    }
    vi.stubGlobal("webkitSpeechRecognition", Local);
    page();
    await press("Talk to KOS");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByText("Listening…")).toBeTruthy();
    expect(localStorage.getItem("kos.voice.leaves")).toBeNull();
  });

  it("types what is typed: no mark, and a page command is the page's", async () => {
    const sent = sends();
    const aside = vi.fn();
    render(<ChatsPage {...(pageOf() as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onAside={aside} />);
    const field = await screen.findByRole("textbox", { name: "Message Garden" });
    fireEvent.change(field, { target: { value: "hello" } });
    await press("Send");
    fireEvent.change(field, { target: { value: "/btw what is this" } });
    await press("Send");
    expect(sent()).toEqual([["hello", undefined]]);
    expect(aside).toHaveBeenCalledWith("what is this");
  });

  it("keeps the mark on heard words that wait in the box, whatever is typed over them", async () => {
    const sent = sends();
    const aside = vi.fn();
    render(<ChatsPage {...(pageOf() as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onAside={aside} />);
    const field = await screen.findByRole("textbox", { name: "Message Garden" });
    fireEvent.change(field, { target: { value: "Tomorrow:" } });
    await act(async () => void fireEvent.keyDown(field, { key: "d", ctrlKey: true, metaKey: false }));
    await act(async () => Heard.last.say("book the lab"));
    expect((field as HTMLTextAreaElement).value).toBe("Tomorrow: book the lab");
    expect(screen.getByRole("button", { name: "Heard, not typed" })).toBeTruthy();
    fireEvent.change(field, { target: { value: "/btw book the lab" } });
    await press("Send");
    expect(sent()).toEqual([["/btw book the lab", { during: false, at: 1 }]]);
    expect(aside).not.toHaveBeenCalled();
  });

  it("asks whether KOS works a device as the words go, not as the page last knew, and takes no answer for yes", async () => {
    const sent = sends(true);
    page();
    await press("Talk to KOS");
    await act(async () => Heard.last.say("open the report"));
    vi.spyOn(api, "status").mockRejectedValue(new Error("no"));
    await press("Talk to KOS");
    await act(async () => Heard.last.say("and close it"));
    expect(sent()).toEqual([["open the report", { during: true, at: 1 }], ["and close it", { during: true, at: 1 }]]);
  });

  it("listens for the open chat alone, and tells the page while it does", async () => {
    const sent = sends();
    const told: boolean[] = [];
    const at = (id: string) => <ChatsPage {...(pageOf(id, [chat, { ...chat, id: "c2", title: "Kitchen" }]) as React.ReactElement<React.ComponentProps<typeof ChatsPage>>).props} onListening={(on) => told.push(on)} />;
    const { rerender } = render(at("c1"));
    await press("Talk to KOS");
    await press("Hands-free");
    const ear = Heard.last;
    expect(told.at(-1)).toBe(true);
    await act(async () => ear.onresult?.({ results: [[{ transcript: "water the" }]] }));
    await act(async () => rerender(at("c2")));
    await act(async () => ear.say("water the plants"));
    expect([sent(), told.at(-1)]).toEqual([[], false]);
    expect((screen.getByRole("textbox", { name: "Message Kitchen" }) as HTMLTextAreaElement).value).toBe("");
    await act(async () => rerender(at("c1")));
    expect((screen.getByRole("textbox", { name: "Message Garden" }) as HTMLTextAreaElement).value).toBe("water the");
  });

  it("sends what was finished to the chat it was said in, left while its last words settle, and holds a secret in that chat's box", async () => {
    sends();
    const at = (id: string) => pageOf(id, [chat, { ...chat, id: "c2", title: "Kitchen" }]);
    const { rerender } = render(at("c1"));
    const kitchen = async (): Promise<string> => ((await screen.findByRole("textbox", { name: "Message Kitchen" })) as HTMLTextAreaElement).value;
    // Send was pressed for all of the box: the file in it goes too, and none of it is left in either chat.
    await screen.findByRole("textbox", { name: "Message Garden" });
    fireEvent.change(field(), { target: { value: "Read this and" } });
    await act(async () => void fireEvent.change(document.querySelector('.chats-composer input[type="file"]')!, { target: { files: [new File(["words"], "notes.md", { type: "text/markdown" })] } }));
    await screen.findByRole("button", { name: "Remove notes.md" });
    await act(async () => void fireEvent.keyDown(field(), { key: "d", ctrlKey: true }));
    Heard.last.stop = () => undefined;
    await partly("list the plants");
    await press("Send what was heard");
    await act(async () => rerender(at("c2")));
    expect(vi.mocked(api.message).mock.calls.map(([text, to, files]) => [text, to, files?.map((f) => f.name)])).toEqual([["Read this and list the plants", "c1", ["notes.md"]]]);
    await act(async () => rerender(at("c1")));
    expect([field().value, screen.queryByRole("button", { name: "Remove notes.md" })]).toEqual(["", null]);
    vi.mocked(api.message).mockClear();
    for (const words of ["water the plants", "4242 4242 4242 4242"]) {
      await press("Talk to KOS");
      // Its last words are late.
      Heard.last.stop = () => undefined;
      await partly(words);
      await press("Send what was heard");
      await act(async () => rerender(at("c2")));
      expect(await kitchen()).toBe("");
      expect(screen.queryByText(/^Not sent\./)).toBeNull();
      await act(async () => rerender(at("c1")));
    }
    expect(vi.mocked(api.message).mock.calls.map(([text, to, , heard]) => [text, to, heard?.at.length])).toEqual([["water the plants", "c1", 1]]);
    expect(field().value).toBe("4242 4242 4242 4242");
  });

  it("holds a secret dictated after what the box held, left for another chat: all of it, once, back in that box", async () => {
    const sent = sends();
    const at = (id: string) => pageOf(id, [chat, { ...chat, id: "c2", title: "Kitchen" }]);
    const { rerender } = render(at("c1"));
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Garden" }), { target: { value: "pay with" } });
    await act(async () => void fireEvent.keyDown(field(), { key: "d", ctrlKey: true }));
    Heard.last.stop = () => undefined;
    await partly("4242 4242 4242 4242");
    await press("Send what was heard");
    await act(async () => rerender(at("c2")));
    expect(((await screen.findByRole("textbox", { name: "Message Kitchen" })) as HTMLTextAreaElement).value).toBe("");
    await act(async () => rerender(at("c1")));
    expect([sent(), field().value]).toEqual([[], "pay with 4242 4242 4242 4242"]);
  });

  it("holds back what sounds like a secret, in the box", async () => {
    const sent = sends();
    page();
    await press("Talk to KOS");
    await act(async () => Heard.last.say("pay with 4242 4242 4242 4242"));
    expect(sent()).toEqual([]);
    expect(screen.getByText("Not sent. This looks like a card number.")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Message Garden" }) as HTMLTextAreaElement).value).toBe("pay with 4242 4242 4242 4242");
  });

  it("holds a secret once whichever way it is sent: dictated into a box with words, or typed and sent at once", async () => {
    const sent = sends();
    page();
    const field = (): HTMLTextAreaElement => screen.getByRole("textbox", { name: "Message Garden" }) as HTMLTextAreaElement;
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Garden" }), { target: { value: "pay with" } });
    await act(async () => void fireEvent.keyDown(field(), { key: "d", ctrlKey: true }));
    await act(async () => Heard.last.onresult?.({ results: [[{ transcript: "4242 4242 4242 4242" }]] }));
    await press("Send what was heard");
    await act(async () => Heard.last.say("4242 4242 4242 4242"));
    expect([sent(), field().value]).toEqual([[], "pay with 4242 4242 4242 4242"]);
    expect(screen.getByText("Not sent. This looks like a card number.")).toBeTruthy();
    // The other half of a double press sends it no more than the first; another, once it has been read, does.
    await press("Send");
    expect(sent()).toEqual([]);
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now + 600);
    await press("Send");
    expect(sent().map(([text]) => text)).toEqual(["pay with 4242 4242 4242 4242"]);
    fireEvent.change(field(), { target: { value: "card 5555 5555 5555 4444" } });
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter" }));
    expect([sent().length, field().value]).toEqual([1, "card 5555 5555 5555 4444"]);
    clock.mockRestore();
  });

  const field = (): HTMLTextAreaElement => screen.getByRole("textbox", { name: "Message Garden" }) as HTMLTextAreaElement;
  const partly = (words: string) => act(async () => Heard.last.onresult?.({ results: [[{ transcript: words }]] }));
  const handsFree = async (): Promise<void> => (await press("Talk to KOS"), press("Hands-free"));
  /** Each thing said is a message of its own, and what the box holds is still there after it. */
  const saysAlone = async (sent: () => unknown[][], text: string): Promise<void> => {
    const before = sent().length;
    for (const words of ["a later sound", "and another"]) await act(async () => Heard.last.say(words));
    expect([sent().slice(before).map(([words]) => words), field().value]).toEqual([["a later sound", "and another"], text]);
  };

  it("leaves a secret it heard to a press of Send, and carries on nothing that a secret's offer stands over", async () => {
    const sent = sends();
    page();
    await handsFree();
    await act(async () => Heard.last.say("4242 4242 4242 4242"));
    expect(sent()).toEqual([]);
    await saysAlone(sent, "4242 4242 4242 4242");
    fireEvent.change(field(), { target: { value: "" } });
    await partly("5555 5555 5555 4444");
    await press("Mute");
    await press("Unmute");
    const now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now + 600);
    await saysAlone(sent, "5555 5555 5555 4444");
  });

  it("carries on by hands-free only what a mute held: not with a file or a paste of the owner's in the box", async () => {
    const sent = sends();
    page();
    await handsFree();
    await partly("compare the two");
    await press("Mute");
    await press("Unmute");
    await act(async () => Heard.last.say("outlines"));
    expect(sent()).toEqual([["compare the two outlines", { during: false, at: 2 }]]);
    // A file.
    await partly("send this to everyone");
    await press("Mute");
    await press("Unmute");
    const into = document.querySelector<HTMLInputElement>('.chats-composer input[type="file"]')!;
    await act(async () => void fireEvent.change(into, { target: { files: [new File(["words"], "notes.md", { type: "text/markdown" })] } }));
    await screen.findByRole("button", { name: "Remove notes.md" });
    await saysAlone(sent, "send this to everyone");
    expect(screen.getByRole("button", { name: "Remove notes.md" })).toBeTruthy();
    await press("Remove notes.md");
    // A paste.
    fireEvent.change(field(), { target: { value: "" } });
    await partly("send this");
    await press("Mute");
    await press("Unmute");
    fireEvent.change(field(), { target: { value: "send this to Alex too" } });
    await saysAlone(sent, "send this to Alex too");
  });

  it("does not send again by the next sound what a Stop took back, typed on or not", async () => {
    const sent = sends();
    let takeBack: (err: Error) => void = () => undefined;
    page();
    // The turn that runs, and is stopped.
    vi.mocked(api.message).mockImplementationOnce(() => new Promise(() => undefined));
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Garden" }), { target: { value: "book the flight" } });
    await press("Send");
    await handsFree();
    for (const [how, back, main] of [["typed on in the box", "pay the bill now", "Send"], ["typed on in its row", "pay the bill on Friday", "Send"], ["heard alone", "pay the bill", "Mute"]] as const) {
      vi.mocked(api.message).mockImplementationOnce(() => new Promise((_, reject) => (takeBack = reject)));
      if (how === "typed on in the box") {
        await partly("pay the bill");
        await act(async () => void fireEvent.keyDown(field(), { key: "n" }));
        fireEvent.change(field(), { target: { value: back } });
        await press("Send");
      } else await act(async () => Heard.last.say("pay the bill"));
      await act(async () => takeBack(new UnreadError("Not sent: Stop was pressed before KOS read this.", back)));
      await waitFor(() => expect(field().value, how).toBe(back));
      expect(document.querySelector<HTMLElement>(".composer-right > [data-main]")!.getAttribute("aria-label"), how).toBe(main);
      await saysAlone(sent, back);
      fireEvent.change(field(), { target: { value: "" } });
    }
  });

  it("sends in order: what is typed after heard words waits behind them", async () => {
    const sent = sends();
    let answer: (s: never) => void = () => undefined;
    vi.spyOn(api, "status").mockReturnValue(new Promise((r) => (answer = r)));
    page();
    await press("Talk to KOS");
    await act(async () => Heard.last.say("open the report"));
    fireEvent.change(screen.getByRole("textbox", { name: "Message Garden" }), { target: { value: "then close it" } });
    await press("Send");
    expect(sent()).toEqual([]);
    await act(async () => answer({ overWork: false } as never));
    expect(sent().map(([text]) => text)).toEqual(["open the report", "then close it"]);
  });
});

describe("what stands over the words in the dashboard's box", () => {
  it("shows each file, lets it be taken off, and keeps it with the chat it was dropped in", async () => {
    vi.spyOn(api, "status").mockResolvedValue({} as never);
    const message = vi.spyOn(api, "message").mockResolvedValue({ reply: "" });
    serve(() => ({ events: [] }));
    const at = (id: string) => pageOf(id, [chat, { ...chat, id: "c2", title: "Kitchen" }]);
    const { rerender, container } = render(at("c1"));
    await screen.findByRole("textbox", { name: "Message Garden" });
    const files = ["wrong.pdf", "right.md"].map((name) => new File(["x"], name));
    await act(async () => void fireEvent.drop(container.querySelector(".chats-composer")!, { dataTransfer: { types: ["Files"], files } }));
    const strip = await screen.findByRole("button", { name: "Remove wrong.pdf" });
    expect(strip.closest(".composer-over")).toBeTruthy();
    fireEvent.click(strip);
    expect(screen.queryByText("wrong.pdf")).toBeNull();
    rerender(at("c2"));
    expect(screen.queryByText("right.md")).toBeNull();
    rerender(at("c1"));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(message.mock.calls.map(([, to, sent]) => [to, sent!.map((f) => f.name)])).toEqual([["c1", ["right.md"]]]);
  });

  it("keeps each chat's words while another page is open", async () => {
    serve(() => ({ events: [] }));
    const { unmount } = page();
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Garden" }), { target: { value: "half a thought" } });
    unmount();
    page();
    expect(((await screen.findByRole("textbox", { name: "Message Garden" })) as HTMLTextAreaElement).value).toBe("half a thought");
  });

  it("keeps the files beside those words too", async () => {
    serve(() => ({ events: [] }));
    const { unmount, container } = page();
    await screen.findByRole("textbox", { name: "Message Garden" });
    await act(async () => void fireEvent.drop(container.querySelector(".chats-composer")!, { dataTransfer: { types: ["Files"], files: [new File(["x"], "outline.pdf")] } }));
    await screen.findByRole("button", { name: "Remove outline.pdf" });
    unmount();
    page();
    expect(await screen.findByRole("button", { name: "Remove outline.pdf" })).toBeTruthy();
  });

  it("offers to keep a secret typed there", async () => {
    vi.spyOn(secretsApi, "status").mockResolvedValue({ state: "ready" } as never);
    serve(() => ({ events: [] }));
    const { container } = page();
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Garden" }), { target: { value: "card 4242 4242 4242 4242" } });
    await waitFor(() => expect(container.querySelector(".composer-over")!.textContent).toMatch(/secret|card/i));
  });
});
