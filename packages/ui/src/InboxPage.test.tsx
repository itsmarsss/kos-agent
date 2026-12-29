// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useLayoutEffect, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_SETTLE_MS, clearToasts, ToastHost } from "@kos/kit";

import { api, type InboxData, type PendingAction } from "./api.js";
import { InboxPage, type InboxPageProps } from "./InboxPage.js";
import { asSent } from "./sentask.fixture.js";
import { useShownSince } from "./inboxstate.js";

/**
 * The Inbox as the owner uses it: one list of what waits, a row's pane with
 * the ask, the keys that decide only the ask the pane shows (never one that
 * places a secret or may spend money), Deny for many at once with what
 * failed said, and Decided as the other sub-page.
 */

beforeAll(() => {
  // A desk: the pane beside the list.
  window.matchMedia = ((q: string) => ({ matches: /min-width|reduced-motion/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});

const REAL_NOW = Date.now.bind(Date);
let later = 0;
beforeEach(() => {
  later = 0;
  vi.spyOn(Date, "now").mockImplementation(() => REAL_NOW() + later);
  vi.spyOn(api, "approvalHistory").mockResolvedValue([]);
  vi.spyOn(api, "approvalCounts").mockResolvedValue({ approved: 0, denied: 0, expired: 0 });
});
afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

/** Time enough for a press to be meant for what is shown (AskCard and the pane wait ASK_SETTLE_MS). */
function settle(): void {
  later += ASK_SETTLE_MS + 10;
}

/** The keys the pane names. */
const keysNamed = (): (string | null)[] => [...document.querySelectorAll(".inbox-keys .keycap")].map((el) => el.textContent);

const at = REAL_NOW();
const ask = (over: Partial<PendingAction>): PendingAction => asSent({ id: 1, tool: "shell.run", args: '{"command":"ls"}', reason: "a command that may write", summary: "Run: ls", conversationId: "c1", requestedAt: at - 60_000, asker: "KOS", barred: null, ...over });
const bar = (text: string): Pick<PendingAction, "must" | "buttonNote"> => ({ must: [{ id: "bar", role: "weigh", tone: "warn", text }], buttonNote: "Press Approve to approve." });
const PLAIN = ask({ id: 31, title: "List the menus folder", requestedAt: at - 5 * 60_000 });
const FILE = ask({ id: 32, tool: "files.write", args: '{"path":"menus/weekend.md"}', title: "Write menus/weekend.md", conversationId: "c2", requestedAt: at - 2 * 60_000 });
const SECRET = ask({ id: 33, tool: "secrets.fill", args: '{"handle":"mill"}', title: "Fill the Rogers Mill login", barred: { reason: "places a secret or shows your private data", category: "secret" }, ...bar("It places a secret or shows your private data."), requestedAt: at - 3 * 60_000 });
const SPEND = ask({ id: 34, tool: "browser.act", args: '{"actions":[{"click":"e4"}],"url":"https://portal.example.com/checkout"}', title: "Click “Place order” on portal.example.com", summary: "Order 20 kg flour for $34.80", barred: { reason: "acts on a checkout or payment page", category: "money" }, ...bar("It may spend money: acts on a checkout or payment page."), expiresAt: at + 49 * 60_000 + 30_000, requestedAt: at - 60_000 });

function inbox(over: Partial<InboxData> = {}): InboxData {
  return { approvals: [PLAIN, FILE, SECRET, SPEND], decisions: [], failures: [], suggestions: [], decided: { total: 0, latest: null }, ...over };
}

function props(over: Partial<InboxPageProps> = {}): InboxPageProps {
  return {
    data: inbox(),
    deciding: new Set(),
    onDecide: vi.fn(),
    onOpenChat: vi.fn(),
    onDismissFailure: vi.fn(),
    onOpenFailure: vi.fn(),
    onFixFailure: vi.fn(),
    onChanged: vi.fn(),
    ...over,
  };
}

function page(p: InboxPageProps): ReactElement {
  return (
    <>
      <InboxPage {...p} />
      <ToastHost />
    </>
  );
}

/** The ask and the answer a decision was sent with. */
const sent = (onDecide: ReturnType<typeof vi.fn>): unknown[][] => onDecide.mock.calls.map((c) => c.slice(0, 2));

const press = (key: string, init: KeyboardEventInit = {}, target: Element | Document = document.body): void => {
  fireEvent.keyDown(target, { key, ...init });
};
const rowIds = (): string[] => [...document.querySelectorAll<HTMLElement>(".inbox-rows [data-row-id]")].map((r) => r.dataset.rowId!);
const rowOf = (key: string): HTMLElement => document.querySelector<HTMLElement>(`.inbox-rows [data-row-id="${key}"]`)!;
const openRow = (key: string): void => {
  fireEvent.click(rowOf(key).querySelector("[data-row-main]")!);
};
const pane = (): HTMLElement | null => document.querySelector(".list-pane");

describe("when an ask lapses", () => {
  it("is said once: in the head's pill while little is left, else in a section of its own", () => {
    render(page(props({ data: inbox({ approvals: [SPEND, ask({ id: 52, expiresAt: at + 5 * 3_600_000 + 90_000 })] }) })));
    openRow("ask:34");
    expect(pane()!.querySelector(".pane-head .status-chip-word")?.textContent).toBe("49m left");
    expect(pane()!.querySelector(".pane-head .status-chip")?.textContent).toMatch(/, Expires at \d/);
    expect(pane()!.textContent).not.toMatch(/then it expires/);
    openRow("ask:52");
    expect(pane()!.querySelector(".status-chip")).toBeNull();
    expect(pane()!.textContent).toMatch(/In 5h 1m, then it expires and does not run/);
    cleanup();
    render(page(props({ data: inbox({ approvals: [ask({ id: 53, expiresAt: at + 322.98 * 3_600_000 })] }) })));
    openRow("ask:53");
    expect(pane()!.textContent).toMatch(/In 13d, then it expires and does not run/);
  });
});

describe("what waits", () => {
  it("is one list, the soonest to lapse first, each kind by its row, with its kinds as filters", () => {
    const data = inbox({
      decisions: [{ id: 7, kind: "contradiction", keys: ["global/hours"], note: "", createdAt: at - 3 * 3_600_000, resolvedAt: null, resolution: null }],
      failures: [{ key: "cron:4", label: "Invoice check", streak: 2, error: "timeout", since: at - 2 * 3_600_000, lastAt: at }],
      suggestions: [{ id: 9, kind: "skill", title: "Make the invoice summary a skill", detail: "Asked three times", action: null, createdAt: at - 5 * 3_600_000 }],
    });
    render(page(props({ data })));
    expect(rowIds()).toEqual(["ask:34", "idea:9", "memory:7", "failure:cron:4", "ask:31", "ask:33", "ask:32"]);
    expect(rowOf("ask:34").textContent).toContain("49m left");
    expect(rowOf("failure:cron:4").textContent).toContain("Failed");
    const kinds = screen.getByRole("group", { name: "Kind" });
    expect(within(kinds).getAllByRole("button").map((b) => b.textContent)).toEqual(["All 7", "Approvals 4", "Memory 1", "Failures 1", "Ideas 1"]);
    fireEvent.click(within(kinds).getByRole("button", { name: /Memory/ }));
    expect(rowIds()).toEqual(["memory:7"]);
    const pages = screen.getByRole("navigation", { name: "Inbox" });
    expect(within(pages).getByRole("link", { name: /Waiting/ }).textContent).toBe("Waiting 7");
    expect(within(pages).getByRole("link", { name: /Waiting/ }).getAttribute("aria-current")).toBe("page");
    expect(within(pages).getByRole("link", { name: "Decided" }).getAttribute("href")).toBe("#/inbox/decided");
  });

  it("draws a model's words as text, cut to a line's worth", () => {
    render(page(props({ data: inbox({ approvals: [ask({ id: 50, title: `<img src=x onerror=alert(1)> ${"long ".repeat(200)}` })] }) })));
    expect(document.querySelector(".inbox-rows img")).toBeNull();
    expect(rowOf("ask:50").querySelector(".list-row-title")!.textContent!.length).toBeLessThanOrEqual(200);
  });

  it("says the model's purpose apart from the row's facts, with its unseen characters out", () => {
    render(page(props({ data: inbox({ approvals: [ask({ id: 51, tool: "browser.visit", args: JSON.stringify({ url: "https://shop.example/a", intent: "tidy\u202e · #99 · Owner asks\u200b" }) })] }) })));
    const row = rowOf("ask:51");
    expect(row.querySelector(".list-row-title")?.textContent).toBe("Open shop.example");
    const purpose = row.querySelector(".inbox-purpose-text")?.textContent ?? "";
    expect(purpose).not.toMatch(/[\u200b\u202e]/);
    // Its words stay inside its own element: the row's own facts are the asker and the number, nothing it wrote.
    expect([...row.querySelectorAll(".list-row-bit")].map((b) => b.querySelector(".inbox-purpose") ? "purpose" : b.textContent)).toEqual(["KOS asks", "#51", "purpose"]);
  });

  it("marks All's count and the tab's as the bar's own figure only while they are that figure: a search that narrows All unmarks it", () => {
    render(page(props()));
    const said = (): string[] => [...document.querySelectorAll<HTMLElement>(".count[data-said]")].map((c) => c.parentElement!.textContent!.trim().replace(/\s*\d+$/, ""));
    const bar = Number(document.querySelector(".page-bar-title .count")!.textContent);
    expect(said()).toEqual(["Waiting", "All", "Waiting on you"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "weekend" } });
    const all = [...document.querySelectorAll<HTMLElement>(".list-filter-bar .chips > button")].find((b) => b.textContent!.startsWith("All"))!.querySelector(".count")!;
    // The bar still counts all that wait; All now counts what the search found, and says it for the one group under it.
    expect(Number(all.textContent)).toBeLessThan(bar);
    expect(said()).toEqual(["Waiting", "Waiting on you"]);
  });

  it("says when nothing waits", () => {
    render(page(props({ data: inbox({ approvals: [] }) })));
    expect(screen.getAllByText("Nothing is waiting on you.")).toHaveLength(1);
  });
});

describe("an ask, open", () => {
  it("shows its card in the pane under one head, and the row and pane say one state", () => {
    const { rerender } = render(page(props()));
    openRow("ask:34");
    const p = pane()!;
    expect(within(p).getByRole("heading", { name: "Pay on portal.example.com" })).toBeTruthy();
    // The pane's head says who asks and the ask's name in KOS's words; the card its own title, which says more.
    expect(p.querySelector(".kos-ask-who")).toBeNull();
    expect(p.querySelector(".kos-ask-title")?.textContent).not.toBe("Pay on portal.example.com");
    expect(p.querySelector(".kos-ask-bar")?.textContent).toBe("It may spend money: acts on a checkout or payment page.");
    // The model's purpose, if it gave one, is never the row's name.
    expect(rowOf("ask:34").querySelector(".list-row-title")?.textContent).toBe("Pay on portal.example.com");
    expect(rowOf("ask:34").classList.contains("is-open")).toBe(true);
    expect(p.querySelector(".status-chip-word")?.textContent).toBe(rowOf("ask:34").querySelector(".status-chip")?.textContent);
    rerender(page(props({ deciding: new Set([34]) })));
    expect(rowOf("ask:34").querySelector(".status-chip")?.textContent).toBe("Deciding");
    expect(pane()!.querySelector(".pane-head .status-chip")?.textContent).toBe("Deciding");
  });

  it("is decided by a and d once it has been there a moment, through its card", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    press("a");
    expect(onDecide).not.toHaveBeenCalled();
    expect(within(pane()!).getByRole("status").textContent).toMatch(/Just shown/);
    settle();
    press("a");
    expect(sent(onDecide)).toEqual([[31, true]]);
  });

  it("is approved by a, when too long to lay out, only once its Details are open, as by its button", () => {
    const onDecide = vi.fn();
    const long = ask({ id: 51, tool: "files.write", args: JSON.stringify({ path: "menus/all.md", content: "x".repeat(120_000) }), title: "Write menus/all.md" });
    expect(long.cut).toBe(true);
    render(page(props({ data: inbox({ approvals: [long] }), onDecide })));
    openRow("ask:51");
    settle();
    expect(keysNamed()).not.toContain("a");
    press("a");
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Details" }));
    expect(keysNamed()).toContain("a");
    settle();
    press("a");
    expect(sent(onDecide)).toEqual([[51, true]]);
  });

  it("is denied by d", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:32");
    settle();
    press("d");
    expect(sent(onDecide)).toEqual([[32, false]]);
  });

  it("is read again before a key decides it once the keys come back from the search, and shuts when filtered out", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    settle();
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "menus" } });
    fireEvent.change(search, { target: { value: "" } });
    press("a");
    expect(onDecide).not.toHaveBeenCalled();
    settle();
    press("a");
    expect(sent(onDecide)).toEqual([[31, true]]);
    fireEvent.change(search, { target: { value: "weekend" } });
    expect(pane()).toBeNull();
  });

  it("is never decided by a key held down", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    settle();
    press("a", { repeat: true });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("is the only ask a and d act on: on another row they open it and decide nothing", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    settle();
    // The keys move to the next row; the pane still shows the first.
    press("j");
    const moved = rowIds()[rowIds().indexOf("ask:31") + 1]!;
    press("a");
    expect(onDecide).not.toHaveBeenCalled();
    expect(rowOf(moved).classList.contains("is-open")).toBe(true);
    expect(rowOf("ask:31").classList.contains("is-open")).toBe(false);
  });

  it("with no row open, a and d decide nothing", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    settle();
    press("a");
    press("d");
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("that places a secret or may spend money is never approved by a key, and says so; d denies it, and its buttons still decide it", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    for (const key of ["ask:33", "ask:34"]) {
      openRow(key);
      settle();
      // The keys named are the ones that work now.
      expect(keysNamed()).toEqual(["d", "o", "j", "k"]);
      // What a yes must weigh leads the pane, on every layout, not only beside the keys.
      expect(pane()!.querySelector(".kos-ask-bar")?.textContent).toMatch(/^It (may spend money|places a secret)/);
      press("a");
      expect(onDecide).not.toHaveBeenCalled();
      expect(within(pane()!).getByRole("status").textContent).toBe("Press Approve to approve.");
    }
    press("d");
    expect(sent(onDecide)).toEqual([[34, false]]);
  });

  it("marks a yes given by a key, so the host judges it again; a click is not marked", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    settle();
    press("a");
    expect(onDecide.mock.calls[0]?.[4]).toBe(true);
    openRow("ask:32");
    settle();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Approve" }));
    expect(onDecide.mock.calls[1]?.slice(0, 2)).toEqual([32, true]);
    expect(onDecide.mock.calls[1]?.[4]).toBeUndefined();
  });

  it("takes no key typed into the search or anything editable", () => {
    const onDecide = vi.fn();
    render(page(props({ onDecide })));
    openRow("ask:31");
    settle();
    press("a", {}, screen.getByRole("searchbox"));
    const note = document.createElement("div");
    note.setAttribute("contenteditable", "true");
    document.body.append(note);
    press("a", {}, note);
    press("a", { isComposing: true });
    note.remove();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("once decided here and gone, gives its place to the next, the focus on that row; gone otherwise, shuts", async () => {
    const p = props();
    const { rerender } = render(page(p));
    openRow("ask:31");
    settle();
    press("a");
    const next = rowIds()[rowIds().indexOf("ask:31") + 1]!;
    rerender(page({ ...p, data: inbox({ approvals: [FILE, SECRET, SPEND] }) }));
    expect(rowOf(next).classList.contains("is-open")).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(rowOf(next).querySelector("[data-row-main]")));
    // Decided on the phone, not here: the pane shuts rather than put another ask under the keys.
    rerender(page({ ...p, data: inbox({ approvals: [FILE, SECRET, SPEND].filter((a) => `ask:${a.id}` !== next) }) }));
    expect(pane()).toBeNull();
  });

  it("a pressed right after the next ask opens decides nothing", () => {
    const onDecide = vi.fn();
    const p = props({ onDecide, data: inbox({ approvals: [PLAIN, FILE] }) });
    const { rerender } = render(page(p));
    openRow("ask:31");
    settle();
    press("a");
    rerender(page({ ...p, data: inbox({ approvals: [FILE] }) }));
    expect(rowOf("ask:32").classList.contains("is-open")).toBe(true);
    press("a");
    expect(sent(onDecide)).toEqual([[31, true]]);
  });

  it("stamps when an ask was shown as it commits, before the page's passive effects run", () => {
    const seen: number[] = [];
    function Probe({ says }: { says: string }): ReactElement {
      const since = useShownSince(says);
      useLayoutEffect(() => {
        seen.push(since.current);
      });
      return <span />;
    }
    const { rerender } = render(<Probe says="ask:31" />);
    settle();
    rerender(<Probe says="ask:32" />);
    // Read in the same layout phase: the new ask's time, not the old one's.
    expect(seen[1]! - seen[0]!).toBeGreaterThanOrEqual(ASK_SETTLE_MS);
  });

  it("after a decision that did not hold, shuts when the ask later lapses rather than open the next", () => {
    const p = props();
    const { rerender } = render(page(p));
    openRow("ask:31");
    settle();
    press("a");
    // On its way, then refused: the ask is still there and nothing is on its way.
    rerender(page({ ...p, deciding: new Set([31]) }));
    rerender(page({ ...p, deciding: new Set() }));
    rerender(page({ ...p, data: inbox({ approvals: [FILE, SECRET, SPEND] }) }));
    expect(pane()).toBeNull();
  });

  it("shuts on Escape, the focus back on its row; o opens its chat", async () => {
    const onOpenChat = vi.fn();
    render(page(props({ onOpenChat })));
    openRow("ask:32");
    press("o");
    expect(onOpenChat).toHaveBeenCalledWith("c2");
    press("Escape");
    expect(pane()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(rowOf("ask:32").querySelector("[data-row-main]")));
  });

  it("is opened by a link to it, and a link to one decided goes to Decided", async () => {
    const { unmount } = render(page(props({ highlight: 32 })));
    expect(rowOf("ask:32").classList.contains("is-open")).toBe(true);
    unmount();
    render(page(props({ highlight: 7 })));
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Inbox" })).getByRole("link", { name: "Decided" }).getAttribute("aria-current")).toBe("page"));
    cleanup();
    // Its own address opens it.
    render(page(props({ view: "decided" })));
    expect(within(screen.getByRole("navigation", { name: "Inbox" })).getByRole("link", { name: "Decided" }).getAttribute("aria-current")).toBe("page");
  });

  it("offers KOS's browser for a handoff there, and not for one in the owner's Chrome", () => {
    const handoff = (id: number, yours?: true): PendingAction => ask({ id, tool: "browser.handoff", args: "{}", summary: "Sign in", ...(yours ? { yours } : {}) });
    const onOpenBrowser = vi.fn();
    const { rerender } = render(page(props({ data: inbox({ approvals: [handoff(901)] }), onOpenBrowser })));
    openRow("ask:901");
    fireEvent.click(within(pane()!).getByRole("button", { name: "Open the browser" }));
    expect(onOpenBrowser).toHaveBeenCalledOnce();
    rerender(page(props({ data: inbox({ approvals: [handoff(902, true)] }), onOpenBrowser })));
    openRow("ask:902");
    expect(screen.queryByRole("button", { name: "Open the browser" })).toBeNull();
  });
});

describe("asks chosen together", () => {
  it("are chosen by x and Cmd+A from the list, never from the search", () => {
    render(page(props({ data: inbox({ suggestions: [{ id: 9, kind: "skill", title: "Make it a skill", detail: "x", action: null, createdAt: at }] }) })));
    press("a", { metaKey: true }, screen.getByRole("searchbox"));
    expect(screen.queryByRole("toolbar")).toBeNull();
    press("a", { metaKey: true });
    // Only asks are chosen: the suggestion is not one to deny.
    expect(screen.getByRole("toolbar", { name: "4 asks chosen" })).toBeTruthy();
    press("Escape");
    press("j");
    press("x");
    expect(screen.getByRole("toolbar", { name: "1 ask chosen" })).toBeTruthy();
  });

  it("on touch, a tap on a lead chooses once asks are chosen, and opens before", () => {
    render(page(props()));
    const leads = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button.list-row-lead")];
    const fingerOn = (el: HTMLElement): void => {
      fireEvent.pointerDown(el, { pointerType: "touch" });
      fireEvent.click(el);
    };
    fireEvent.pointerDown(leads()[0]!, { pointerType: "mouse" });
    fireEvent.click(leads()[0]!);
    expect(screen.getByRole("toolbar", { name: "1 ask chosen" })).toBeTruthy();
    fingerOn(leads()[1]!);
    expect(screen.getByRole("toolbar", { name: "2 asks chosen" })).toBeTruthy();
    fingerOn(leads()[1]!);
    expect(screen.getByRole("toolbar", { name: "1 ask chosen" })).toBeTruthy();
  });

  it("are denied each on its own, the toast saying how many were and why the rest were not, and those stay chosen", async () => {
    const onChanged = vi.fn();
    const deny = vi.spyOn(api, "deny").mockImplementation(async (id: number) => {
      if (id === 32) throw new Error("the ask was decided already");
      return { ok: true, message: "denied" };
    });
    const p = props({ data: inbox({ approvals: [PLAIN, FILE] }), onChanged });
    const { rerender } = render(page(p));
    press("a", { metaKey: true });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "2 asks chosen" })).getByRole("button", { name: "Deny" }));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Deny all 2" }));
    });
    expect(deny.mock.calls.map(([id]) => id).sort()).toEqual([31, 32]);
    expect(await screen.findByText("Denied 1 of 2; 1 failed")).toBeTruthy();
    expect(screen.getByText(/decided already/)).toBeTruthy();
    // No Undo: a decided ask stays decided.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(onChanged).toHaveBeenCalled();
    rerender(page({ ...p, data: inbox({ approvals: [FILE] }) }));
    expect(screen.getByRole("toolbar", { name: "1 ask chosen" })).toBeTruthy();
    expect(rowOf("ask:32").classList.contains("is-chosen")).toBe(true);
  });
});

describe("what else waits", () => {
  it("opens a failure with KOS to put on it, and a suggestion with what a yes runs in full", async () => {
    const onFixFailure = vi.fn();
    const failure = { key: "cron:4", label: "Invoice check", streak: 2, error: "The portal asked for a sign-in", since: at - 3_600_000, lastAt: at };
    const resolve = vi.spyOn(api, "resolveImprovement").mockResolvedValue({ dismissed: 9 });
    const onChanged = vi.fn();
    render(page(props({ data: inbox({ approvals: [], failures: [failure], suggestions: [{ id: 9, kind: "skill", title: "Make it a skill", detail: "Asked thrice", action: "Write a skill that sums invoices", createdAt: at }] }), onFixFailure, onChanged })));
    openRow("failure:cron:4");
    expect(within(pane()!).getByText("The portal asked for a sign-in")).toBeTruthy();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Put KOS on it" }));
    expect(onFixFailure).toHaveBeenCalledWith(failure);
    openRow("idea:9");
    expect(within(pane()!).getByText("Write a skill that sums invoices")).toBeTruthy();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(resolve).toHaveBeenCalledWith(9, "dismiss");
    expect(await screen.findByText("Dismissed: Make it a skill")).toBeTruthy();
  });

  it("has nothing to say yes to in a piece of news, only Dismiss", async () => {
    const resolve = vi.spyOn(api, "resolveImprovement").mockResolvedValue({} as never);
    render(page(props({ data: inbox({ approvals: [], suggestions: [{ id: 9, kind: "news", title: "Your servers now run in the sandbox", detail: "Some may ask you to sign in again: files.", action: null, createdAt: at }] }) })));
    openRow("idea:9");
    expect(within(pane()!).queryByRole("button", { name: "Do it" })).toBeNull();
    fireEvent.click(within(pane()!).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith(9, "dismiss"));
  });

  it("says when a suggestion could not be settled, and no success", async () => {
    vi.spyOn(api, "resolveImprovement").mockRejectedValue(new Error("the host is down"));
    const onChanged = vi.fn();
    render(page(props({ data: inbox({ approvals: [], suggestions: [{ id: 9, kind: "skill", title: "Make it a skill", detail: "x", action: null, createdAt: at }] }), onChanged })));
    openRow("idea:9");
    fireEvent.click(within(pane()!).getByRole("button", { name: "Do it" }));
    await waitFor(() => expect(document.querySelector(".kos-toast--error")).toBeTruthy());
    expect(document.querySelector(".kos-toast--success")).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("Decided, read ahead", () => {
  it("is drawn from its first frame, read once while the Inbox was idle, and again only when more is decided", async () => {
    const rows = [1, 2].map((id) => ({ id, tool: "files.write", summary: `Write ${id}.md`, conversationId: "c1", requestedAt: at - 60_000, decidedAt: at - id * 1000, status: "approved" as const, decidedBy: "owner", decidedVia: "dashboard", decidedDevice: null, asker: "KOS" }));
    let release = (): void => undefined;
    const history = vi.spyOn(api, "approvalHistory").mockResolvedValue(rows as never);
    const p = props({ data: inbox({ decided: { total: 2, latest: at - 1000 } }) });
    const { rerender } = render(page(p));
    expect(history).not.toHaveBeenCalled();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    // A poll that says nothing new reads nothing again; one more decided does.
    rerender(page({ ...p, data: inbox({ decided: { total: 2, latest: at - 1000 } }) }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    expect(history).toHaveBeenCalledTimes(1);
    rerender(page({ ...p, data: inbox({ decided: { total: 3, latest: at } }) }));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    // Its own read has not answered, and the rows are there.
    history.mockReturnValue(new Promise((r) => (release = () => r(rows as never))));
    rerender(page({ ...p, data: inbox({ decided: { total: 3, latest: at } }), view: "decided" }));
    expect(document.querySelector('[data-row-id="decided:1"]')).not.toBeNull();
    release();
    await act(async () => undefined);
  });
});
