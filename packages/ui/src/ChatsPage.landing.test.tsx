// @vitest-environment jsdom
import { CHAT_ASKS } from "@kos/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearToasts, ToastHost } from "@kos/kit";

import { api, type Conversation } from "./api.js";
import { chatDrafts, chatLine, ChatsPage, chatUnsent, KOS_CHAT_LINE, landingMode } from "./ChatsPage.js";

afterEach(() => {
  cleanup();
  clearToasts();
  chatDrafts.boxes.clear();
  chatUnsent.clear();
  vi.restoreAllMocks();
});

/** The chat a send opened is read again once it is answered: what is not served here goes on asking under the tests after it. */
beforeEach(() => {
  vi.spyOn(api, "conversation").mockImplementation(async (id: string) => ({ id, messages: [], pending: [], events: [] }) as never);
});

const noop = (): void => {};

function landing(composing: boolean, activeId?: string, loading = false): { opened: string[] } {
  const opened: string[] = [];
  render(
    <ChatsPage
      conversations={[]}
      projects={[]}
      composing={composing}
      loading={loading}
      {...(activeId ? { activeId } : {})}
      approvals={[]}
      deciding={new Set()}
      agents={[]}
      onOpenAgent={noop}
      crons={[]}
      onEditCron={noop}
      onOpen={(id) => opened.push(id)}
      onOpenProject={noop}
      onAside={noop}
      onNotice={noop}
      onChanged={noop}
      onDecide={noop}
    />,
  );
  return { opened };
}

describe("the rail's New chat", () => {
  it("starts a chat of the owner's own, never KOS's shared thread", async () => {
    const made = vi.spyOn(api, "newConversation").mockResolvedValue({ id: "c-new" } as Conversation);
    const sent = vi.spyOn(api, "message").mockResolvedValue({} as Awaited<ReturnType<typeof api.message>>);
    const { opened } = landing(true);
    fireEvent.change(screen.getByPlaceholderText("Start a chat…"), { target: { value: "never message me after 10pm" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(opened).toEqual(["c-new"]));
    expect(made).toHaveBeenCalledOnce();
    expect(sent.mock.calls.map(([words, to]) => [words, to])).toEqual([["never message me after 10pm", "c-new"]]);
  });

  it("sends a thing to ask as it reads, in the chat it starts, and leaves what was typed", async () => {
    vi.spyOn(api, "newConversation").mockResolvedValue({ id: "c-new" } as Conversation);
    const sent = vi.spyOn(api, "message").mockResolvedValue({} as Awaited<ReturnType<typeof api.message>>);
    const { opened } = landing(true);
    const field = screen.getByPlaceholderText<HTMLTextAreaElement>("Start a chat…");
    fireEvent.change(field, { target: { value: "half a thought" } });
    fireEvent.click(screen.getByRole("button", { name: CHAT_ASKS.dashboard[2] }));
    await waitFor(() => expect(opened).toEqual(["c-new"]));
    expect(sent.mock.calls.map(([words, to]) => [words, to])).toEqual([[CHAT_ASKS.dashboard[2], "c-new"]]);
    expect(field.value).toBe("half a thought");
  });

  it("offers nothing to ask for a new project", async () => {
    landing(true);
    fireEvent.click(within(screen.getByRole("group", { name: "What to create" })).getByRole("button", { name: "New project" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: CHAT_ASKS.dashboard[0] })).toBeNull());
  });

  it("leaves Chats opened bare as KOS's front door", () => {
    expect(landingMode(false)).toBe("kos");
    expect(landingMode(true)).toBe("chat");
  });
});

describe("what New chat's page sends", () => {
  const ASK = CHAT_ASKS.dashboard[0];
  const of = (id: string, kind: Conversation["kind"], title: string): Conversation => ({ id, userId: "owner", title, channel: "dashboard", createdAt: 1, updatedAt: 2, archived: false, brief: null, toolAllow: null, projectSlug: null, ...(kind ? { kind } : {}) });
  const chats = [of("primary:owner", "orchestrator", "Main"), of("c-new", "chat", "New chat"), of("c-old", "chat", "Watering")];
  /** The page as the app holds it: what it opens is then the chat shown. */
  function Stage({ composing = false, moves = Promise.resolve() }: { composing?: boolean; moves?: Promise<void> }): React.ReactElement {
    const [activeId, setActiveId] = useState<string>();
    const open = (id: string): void => void moves.then(() => setActiveId(id));
    return (
      <>
        <ChatsPage conversations={chats} projects={[{ slug: "garden", name: "Garden", type: "general" }] as never} composing={composing && !activeId} {...(activeId ? { activeId } : {})} approvals={[]} deciding={new Set()} agents={[]} onOpenAgent={noop} crons={[]} onEditCron={noop} onOpen={open} onOpenProject={noop} onAside={noop} onNotice={noop} onChanged={noop} onDecide={noop} />
        <ToastHost />
      </>
    );
  }
  const stage = (composing = false, moves?: Promise<void>): void => {
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
    Element.prototype.scrollTo = vi.fn() as never;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response('{"error":"not found"}', { status: 404 }));
    render(<Stage composing={composing} {...(moves ? { moves } : {})} />);
  };
  const said = async (): Promise<number> => within(await screen.findByRole("log")).queryAllByText(ASK).length;

  it("opens KOS's thread at once with the words in it and nothing more to ask, the answer still to come, and the cursor in its box", async () => {
    const sent = vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    stage();
    fireEvent.click(screen.getByRole("button", { name: ASK }));
    await waitFor(async () => expect(await said()).toBe(1));
    expect(sent.mock.calls.map(([words, to]) => [words, to])).toEqual([[ASK, "primary:owner"]]);
    // Its first read is in, and has nothing: the words stay, once.
    await waitFor(() => expect(api.conversation).toHaveBeenCalled());
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    expect(await said()).toBe(1);
    expect(screen.queryByRole("button", { name: ASK })).toBeNull();
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });

  for (const composing of [false, true])
    it(`says a failure in the chat it opened, its words kept there once, ${composing ? "in a chat of its own" : "in KOS's thread"}`, async () => {
      vi.spyOn(api, "newConversation").mockResolvedValue(chats[1]!);
      vi.spyOn(api, "message").mockRejectedValue(new Error("KOS is halted"));
      stage(composing);
      fireEvent.click(screen.getByRole("button", { name: ASK }));
      expect(await screen.findByText("Not sent", undefined, { timeout: 4000 })).toBeTruthy();
      // Why, once, over the box.
      expect(await screen.findAllByText("KOS is halted")).toHaveLength(1);
      expect(await said()).toBe(1);
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

  it("makes one chat however often it is pressed before the page has moved there", async () => {
    let move: () => void = () => undefined;
    const made = vi.spyOn(api, "newConversation").mockResolvedValue(chats[1]!);
    const sent = vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    stage(true, new Promise<void>((r) => (move = r)));
    fireEvent.click(screen.getByRole("button", { name: ASK }));
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: ASK })));
    expect([made.mock.calls.length, sent.mock.calls.length]).toEqual([1, 1]);
    await act(async () => move());
    expect(await said()).toBe(1);
  });

  it("runs a command before any chat is made: /new opens the one it makes, the rest run in KOS's thread, and a path is a message", async () => {
    const made = vi.spyOn(api, "newConversation").mockResolvedValue(chats[1]!);
    const sent = vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    const type = async (words: string): Promise<void> => {
      stage(true);
      fireEvent.change(screen.getByPlaceholderText("Start a chat…"), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByRole("log");
      cleanup();
    };
    await type("/New Trip");
    expect([made.mock.calls, sent.mock.calls]).toEqual([[["Trip"]], []]);
    await type("/status");
    expect([made.mock.calls.length, sent.mock.calls.map(([words, to]) => [words, to])]).toEqual([1, [["/status", "primary:owner"]]]);
    await type("/etc/hosts is broken");
    expect([made.mock.calls.length, sent.mock.calls.at(-1)?.slice(0, 2)]).toEqual([2, ["/etc/hosts is broken", "c-new"]]);
  });

  it("takes /mode as its own, for the chat it makes, and refuses a command about a chat there is none of", async () => {
    vi.spyOn(api, "newConversation").mockResolvedValue(chats[1]!);
    const moded = vi.spyOn(api, "setChatMode").mockResolvedValue({} as never);
    const sent = vi.spyOn(api, "message").mockReturnValue(new Promise(() => undefined));
    stage(true);
    const field = screen.getByPlaceholderText<HTMLTextAreaElement>("Start a chat…");
    const start = async (words: string): Promise<void> => {
      fireEvent.change(field, { target: { value: words } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Start" })));
    };
    await start("/clear");
    expect([screen.getByText("Needs an open chat") !== null, field.value]).toEqual([true, "/clear"]);
    await start("/mode auto");
    expect([screen.queryByText("Needs an open chat"), field.value]).toEqual([null, ""]);
    expect(within(screen.getByRole("group", { name: "Mode" })).getByRole("button").getAttribute("aria-pressed")).toBe("true");
    expect([sent.mock.calls.length, moded.mock.calls.length]).toEqual([0, 0]);
    await start("sort the photos");
    await waitFor(() => expect(sent.mock.calls.map(([words, to]) => [words, to])).toEqual([["sort the photos", "c-new"]]));
    expect(moded.mock.calls.map(([id, to]) => [id, to.mode])).toEqual([["c-new", "auto"]]);
  });

  it("keeps words that did not go with the chat made for them, though the owner is in another by then", async () => {
    vi.spyOn(api, "newConversation").mockResolvedValue(chats[1]!);
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, "message").mockReturnValue(new Promise((_, no) => (fail = no)));
    stage(true);
    fireEvent.click(screen.getByRole("button", { name: ASK }));
    await waitFor(async () => expect(await said()).toBe(1));
    fireEvent.click(screen.getByRole("link", { name: /^Watering, / }));
    await screen.findByRole("log", { name: "Messages with Watering" });
    await act(async () => fail(new Error("KOS is halted")));
    await waitFor(() => expect([...(chatUnsent.get("c-new")?.values() ?? [])].map((w) => w.given.text)).toEqual([ASK]));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Watering" }).value).toBe("");
  });

  it("says that no chat could be made, and leaves what was typed in the field", async () => {
    vi.spyOn(api, "newConversation").mockRejectedValue(new Error("KOS is halted"));
    stage(true);
    fireEvent.change(screen.getByPlaceholderText("Start a chat…"), { target: { value: "plan the trip" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(/KOS is halted/)).toBeTruthy();
    expect(screen.getByPlaceholderText<HTMLTextAreaElement>("Start a chat…").value).toBe("plan the trip");
  });

  it("draws no row as the open chat, a project with no thread of its own neither", () => {
    stage(true);
    expect(screen.getByRole("link", { name: "Garden" })).toBeTruthy();
    expect(document.querySelectorAll(".chats-item.is-active")).toHaveLength(0);
  });
});

describe("a link to a chat that is not there", () => {
  it("says so, rather than opening the landing as if it had worked", async () => {
    vi.spyOn(api, "conversations").mockResolvedValue([]);
    landing(false, "nope:owner");
    expect(await screen.findByText("No chat called “nope:owner”")).toBeTruthy();
    expect(screen.queryByRole("button", { name: CHAT_ASKS.dashboard[0] })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Chats" }).getAttribute("href")).toBe("#/chats");
  });
});

describe("the rail while its chats are read", () => {
  it("draws its rows' places, not groups that grow as each list arrives", () => {
    landing(false, undefined, true);
    const rail = document.querySelector(".chats-scroll")!;
    expect(rail.querySelector(".chats-rail-loading")).toBeTruthy();
    expect(rail.textContent).not.toContain("Projects");
  });
});

describe("a chat's header line", () => {
  it("says what KOS's chat is for, never the prompt it runs on", () => {
    expect(chatLine({ kind: "orchestrator", brief: "You are KOS, the owner's root router. chats.create", projectSlug: null }, [])).toBe(KOS_CHAT_LINE);
  });

  it("gives a project's orchestrator its description, and any other chat the owner's brief", () => {
    expect(chatLine({ kind: "project", brief: "You orchestrate", projectSlug: "taxes" }, [{ slug: "taxes", description: "Filing for 2026" }])).toBe("Filing for 2026");
    expect(chatLine({ kind: "chat", brief: "Answer in French.", projectSlug: null }, [])).toBe("Answer in French.");
    expect(chatLine({ kind: "chat", brief: null, projectSlug: null }, [])).toBeNull();
  });
});

