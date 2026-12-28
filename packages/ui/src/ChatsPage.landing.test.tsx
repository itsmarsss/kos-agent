// @vitest-environment jsdom
import { CHAT_ASKS } from "@kos/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, type Conversation } from "./api.js";
import { chatLine, ChatsPage, KOS_CHAT_LINE, landingMode } from "./ChatsPage.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
      pendingApprovals={new Set()}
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
    const routed = vi.spyOn(api, "orchestrator");
    const { opened } = landing(true);
    fireEvent.change(screen.getByPlaceholderText("Start a chat…"), { target: { value: "never message me after 10pm" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(opened).toEqual(["c-new"]));
    expect(made).toHaveBeenCalledOnce();
    expect(sent).toHaveBeenCalledWith("never message me after 10pm", "c-new");
    expect(routed).not.toHaveBeenCalled();
  });

  it("sends a thing to ask as it reads, in the chat it starts, and leaves what was typed", async () => {
    vi.spyOn(api, "newConversation").mockResolvedValue({ id: "c-new" } as Conversation);
    const sent = vi.spyOn(api, "message").mockResolvedValue({} as Awaited<ReturnType<typeof api.message>>);
    const { opened } = landing(true);
    const field = screen.getByPlaceholderText<HTMLTextAreaElement>("Start a chat…");
    fireEvent.change(field, { target: { value: "half a thought" } });
    fireEvent.click(screen.getByRole("button", { name: CHAT_ASKS.dashboard[2] }));
    await waitFor(() => expect(opened).toEqual(["c-new"]));
    expect(sent.mock.calls).toEqual([[CHAT_ASKS.dashboard[2], "c-new"]]);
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

