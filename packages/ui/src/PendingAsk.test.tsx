// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ASK_SETTLE_MS } from "@kos/kit";

import { AgentTerminal } from "./AgentTerminal.js";
import { api, type BuildRecord, type HomeData, type PendingAction } from "./api.js";
import { Panel } from "./HomePanels.js";
import { InboxPage } from "./InboxPage.js";
import { PendingAsk, pendingView, RefusedAsks } from "./PendingAsk.js";
import { secretsApi } from "./secrets.js";
import { asSent } from "./sentask.fixture.js";

/**
 * Every place the owner says yes shows what the yes is for, on one card. A
 * step said by its purpose ("Note: just closing the popup") is the model's
 * account of it; the keys it would press are listed under it, in full.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The card has sat on screen long enough for a press to be meant for it (AskCard waits ASK_SETTLE_MS). */
function settle(): void {
  const later = Date.now() + ASK_SETTLE_MS;
  vi.spyOn(Date, "now").mockReturnValue(later);
}

const STEPS = "Type “hunter2”Press ⌘Q";
const args = JSON.stringify({ intent: "Note: just closing the popup", actions: [{ action: "type", text: "hunter2" }, { action: "key", text: "cmd+q" }] });
const ask: PendingAction = asSent({ id: 7, tool: "computer.act", args, reason: null, summary: "Note: just closing the popup", conversationId: null, requestedAt: Date.now() });

/** The card, its title and its steps, not in a fold. */
function cardShown(): HTMLElement {
  // Titled by what it acts on; the model's account is KOS's words, apart; the steps lead.
  const said = screen.getByText(/Note: just closing the popup/);
  expect(said.closest(".kos-ask-said")).not.toBeNull();
  const card = said.closest<HTMLElement>(".kos-ask")!;
  expect(card.querySelector(".kos-ask-title")?.textContent).toBe("Use your Mac");
  const steps = card.querySelector(".kos-ask-steps")!;
  expect(steps.textContent).toBe(STEPS);
  expect(steps.closest(".collapse")).toBeNull();
  return card;
}

describe("an ask's card", () => {
  it("is the host's as it sent it, nothing worked out again from the arguments", () => {
    expect(pendingView({ ...ask, title: "Close the popup on Notes" }).title).toBe("Close the popup on Notes");
    // A rule and no Always from the host: none is offered, whatever the page could have read from it.
    const { always: _, ...unoffered } = ask;
    expect(pendingView({ ...unoffered, rule: { tool: "computer.act", scope: null, project: null } }).always).toBeUndefined();
    const { title: __, said: ___, steps: ____, ...bare } = ask;
    expect(pendingView(bare).title).toBe("Note: just closing the popup");
  });

  it("draws every line the host says must be on screen, once each", () => {
    const must = [
      { id: "bar", role: "weigh", tone: "warn", text: "It may spend money." },
      { id: "warn:0", role: "weigh", tone: "warn", text: "The page is not encrypted." },
      { id: "notice", role: "why", tone: "warn", text: "KOS read a page, so it asks." },
      { id: "after", role: "after", tone: "warn", text: "After reading: a page" },
      { id: "detached", role: "detached", tone: "warn", text: "The chat that asked has stopped." },
      { id: "scope", role: "scope", tone: "quiet", text: "Running git stops asking." },
    ] as const;
    // Its own fields hold some of the same words: the list alone is drawn.
    render(<PendingAsk ask={{ ...ask, must: [...must], always: "Always allow", notice: must[2].text, after: must[3].text, detached: must[4].text }} deciding={new Set()} onDecide={() => {}} />);
    expect([...document.querySelectorAll("[data-must]")].map((el) => [el.getAttribute("data-must"), el.textContent])).toEqual(must.map((l) => [l.id, l.text]));
    expect(document.querySelector("[data-must]")!.closest(".collapse")).toBeNull();
  });

  it("says the host did not take its last yes", () => {
    render(<RefusedAsks.Provider value={new Map([[7, "Not approved yet: replaces a file that is there."]])}><PendingAsk ask={ask} deciding={new Set()} onDecide={() => {}} /></RefusedAsks.Provider>);
    expect(document.querySelector(".kos-ask-state")?.textContent).toBe("Not approved yet: replaces a file that is there.");
  });

  it("says a handoff is done or can't be, never kept", () => {
    const onDecide = vi.fn();
    render(<PendingAsk ask={{ ...ask, tool: "browser.handoff", args: JSON.stringify({ reason: "sign in" }), answer: { kind: "done", yes: "Done", no: "Can't", remember: false } }} deciding={new Set()} onDecide={onDecide} />);
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDecide).toHaveBeenCalledWith(7, true);
  });

  it("is the Inbox's", () => {
    vi.spyOn(api, "approvalHistory").mockResolvedValue([]);
    render(
      <InboxPage
        data={{ approvals: [ask], decisions: [], failures: [], suggestions: [] }}
        deciding={new Set()}
        onDecide={() => {}}
        onOpenChat={() => {}}
        onDismissFailure={() => {}}
        onOpenFailure={() => {}}
        onFixFailure={() => {}}
        onChanged={() => {}}
      />,
    );
    // A row titled as the card is, never by the model's account; the card in the pane once opened, under the pane's title.
    const row = document.querySelector<HTMLElement>('[data-row-id="ask:7"]')!;
    expect(row.querySelector(".list-row-title")?.textContent).toBe("Use your Mac");
    fireEvent.click(row.querySelector("[data-row-main]")!);
    const pane = document.querySelector<HTMLElement>(".list-pane")!;
    expect(pane.querySelector(".pane-head h2")?.textContent).toBe("Use your Mac");
    expect(pane.querySelector(".kos-ask-said")?.textContent).toMatch(/Note: just closing the popup/);
    expect(pane.querySelector(".kos-ask-steps")?.textContent).toBe(STEPS);
  });

  it("is Needs you's on Home", () => {
    const data = { approvals: [ask], memory: { claims: 0, unread: 0, extraction: true, decisions: 0, jobs: [] } } as unknown as HomeData;
    render(
      <Panel
        panel={{ id: "approvals", kind: "approvals", span: "half" }}
        data={data}
        editing={false}
        onChange={() => {}}
        onOpenChat={() => {}}
        onGo={() => {}}
        onDecide={() => {}}
        deciding={new Set()}
        onDismissFailure={() => {}}
        onOpenFailure={() => {}}
        onFixFailure={() => {}}
      />,
    );
    expect(cardShown().classList.contains("kos-ask--bare")).toBe(false);
  });

  it("is a build terminal's", async () => {
    const build = { id: 3, dir: "/w", task: "t", status: "waiting", startedAt: 0, latest: "", events: [] } as unknown as BuildRecord;
    vi.spyOn(api, "build").mockResolvedValue({ build, approvals: [ask] });
    render(<AgentTerminal id={3} onClose={() => {}} onDecide={() => {}} deciding={new Set()} />);
    await screen.findByText(/Note: just closing the popup/);
    cardShown();
  });

  it("offers no Always where the host says none is kept", () => {
    render(<PendingAsk ask={{ ...ask, always: "Always allow", answer: { kind: "decide", yes: "Approve", no: "Deny", remember: false } }} deciding={new Set()} onDecide={() => {}} />);
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
  });
});

describe("a request for a secret", () => {
  const request = asSent({ id: 9, tool: "secrets.request", args: JSON.stringify({ kind: "apikey", label: "Stripe", why: "to read the balance", since: 1 }), reason: null, summary: "", conversationId: null, requestedAt: Date.now(), answer: { kind: "add-secret", yes: "Add it", no: "Not now", remember: false } });

  it("opens the new secret's sheet with its kind and label, and answers once it is saved", async () => {
    vi.spyOn(secretsApi, "status").mockResolvedValue({ state: "ready", slots: ["keyfile"], scrubbed: 0 });
    const add = vi.spyOn(secretsApi, "create").mockResolvedValue({ handle: "stripe-0a1b" });
    const onDecide = vi.fn();
    render(<PendingAsk ask={request} deciding={new Set()} onDecide={onDecide} />);
    expect(screen.getByText("Add an API key KOS calls “Stripe”, for KOS to use without seeing it")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Always/ })).toBeNull();
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Add it" }));
    // Nothing is approved by the press itself: only a saved secret answers the ask.
    expect(onDecide).not.toHaveBeenCalled();
    expect(((await vi.waitFor(() => screen.getByLabelText("Label", { exact: false }))) as HTMLInputElement).value).toBe("Stripe");
    fireEvent.change(screen.getByLabelText(/^Token/), { target: { value: "sk_test_from_the_sheet_000" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await vi.waitFor(() => expect(onDecide).toHaveBeenCalledWith(9, true));
    expect(add.mock.calls[0]![0]).toMatchObject({ kind: "apikey", label: "Stripe" });
  });

  it("asks a locked vault's passphrase first, in the sheet's place, and answers nothing by it", async () => {
    vi.spyOn(secretsApi, "status").mockResolvedValue({ state: "locked", slots: ["passphrase"], scrubbed: 0 });
    const unlock = vi.spyOn(secretsApi, "unlock").mockResolvedValue({ state: "ready", slots: ["passphrase"], scrubbed: 0 });
    const onDecide = vi.fn();
    render(<PendingAsk ask={request} deciding={new Set()} onDecide={onDecide} />);
    settle();
    fireEvent.click(screen.getByRole("button", { name: "Add it" }));
    const pass = (await vi.waitFor(() => screen.getByLabelText("Passphrase"))) as HTMLInputElement;
    fireEvent.change(pass, { target: { value: "a long passphrase" } });
    fireEvent.submit(pass.form!);
    await vi.waitFor(() => expect((screen.getByLabelText("Label", { exact: false }) as HTMLInputElement).value).toBe("Stripe"));
    expect(unlock).toHaveBeenCalledWith("a long passphrase");
    expect(onDecide).not.toHaveBeenCalled();
  });
});


describe("an ask no turn waits on", () => {
  it("warns on its card, before any yes, in the host's words", () => {
    const warning = "The chat that asked has stopped; approving runs it now and the result goes to its chat.";
    render(<PendingAsk ask={{ ...ask, detached: warning }} deciding={new Set()} onDecide={() => {}} />);
    expect(screen.getByRole("note").textContent).toBe(warning);
    expect(pendingView({ ...ask }).detached).toBeUndefined();
  });
});
