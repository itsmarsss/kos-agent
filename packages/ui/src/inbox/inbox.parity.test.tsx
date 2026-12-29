// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type InboxData, type PendingAction } from "../api.js";
import { InboxPage } from "../InboxPage.js";
import { waitingOf, type Waiting } from "../inboxstate.js";
import { asSent } from "../sentask.fixture.js";
import { actionsOf } from "./actions.js";

/**
 * A layout changes how a thing is done, never whether: at a phone's width, a
 * tablet's and a desk's, everything the model offers for a row can be reached
 * once the row is open, and every line an ask's yes must weigh is drawn.
 */

const WIDTHS = [[390, "page"], [800, "sheet"], [1280, "beside"]] as const;

/** A window `width` px wide, as media queries read it. */
function windowOf(width: number): void {
  vi.stubGlobal("matchMedia", (media: string) => {
    const least = Number(/min-width:\s*(\d+)/.exec(media)?.[1] ?? 0), most = Number(/max-width:\s*(\d+)/.exec(media)?.[1] ?? Infinity);
    return { matches: /reduced-motion/.test(media) || (/width/.test(media) && width >= least && width <= most), media, addEventListener: () => undefined, removeEventListener: () => undefined };
  });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.spyOn(api, "approvalCounts").mockResolvedValue({ approved: 0, denied: 0, expired: 0 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = Date.now();
const ask = (over: Partial<PendingAction>): PendingAction => asSent({ id: 1, tool: "shell.run", args: '{"command":"ls"}', reason: null, conversationId: "c1", requestedAt: at - 60_000, expiresAt: at + 3_600_000, asker: "KOS", barred: null, ...over });
const DATA: InboxData = {
  approvals: [
    ask({
      id: 41,
      tool: "browser.act",
      args: '{"actions":[{"click":"e4"}]}',
      title: "Click “Place order”",
      always: "Always allow",
      answer: { kind: "decide", yes: "Approve", no: "Deny", remember: true },
      barred: { reason: "acts on a checkout or payment page", category: "money" },
      must: [
        { id: "bar", role: "weigh", tone: "warn", text: "It may spend money: acts on a checkout or payment page." },
        { id: "warn:0", role: "weigh", tone: "warn", text: "The page is not encrypted (plain http)." },
        { id: "notice", role: "why", tone: "quiet", text: "Acts on a page." },
        { id: "after", role: "after", tone: "warn", text: "After reading: portal.example.com" },
        { id: "detached", role: "detached", tone: "warn", text: "The chat that asked has stopped." },
        { id: "scope", role: "scope", tone: "quiet", text: "Clicking there stops asking." },
        { id: "lapse", role: "lapse", tone: "quiet", text: "Undecided, it does not run." },
      ],
    }),
    ask({ id: 42, tool: "browser.handoff", args: "{}", title: "Sign in to the portal" }),
  ],
  decisions: [],
  failures: [
    { key: "cron:4", label: "Invoice check", streak: 2, error: "timeout", since: at - 9000, lastAt: at },
    { key: "digest", label: "Digest", streak: 1, error: "timeout", since: at - 9000, lastAt: at, fixing: { conversationId: "c7" } } as InboxData["failures"][number],
  ],
  suggestions: [
    { id: 9, kind: "skill", title: "Make the invoice summary a skill", detail: "Asked three times", action: "Save it.", createdAt: at },
    { id: 10, kind: "news", title: "A new model is out", detail: "Faster", action: null, createdAt: at },
  ],
  decided: { total: 0, latest: null },
};
const none = (): void => undefined;
const open = (w: Waiting): void => {
  render(<InboxPage data={DATA} deciding={new Set()} onDecide={none} onOpenChat={none} onOpenBrowser={none} onDismissFailure={none} onOpenFailure={none} onFixFailure={none} onChanged={none} />);
  fireEvent.click(document.querySelector(`[data-row-id="${w.key}"] [data-row-main]`)!);
};
/** What can be pressed once a row is open, by name, but for the list's own rows: the page's ⋯ opened too. */
function reachable(): string[] {
  const more = screen.queryByRole("button", { name: "More" });
  if (more) fireEvent.click(more);
  return [...document.querySelectorAll<HTMLElement>("button, a[href], [role=menuitem]")].filter((b) => !b.closest(".inbox-rows") && !b.closest("[inert]")).map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim());
}

describe.each(WIDTHS)("the Inbox at %i px", (width, mode) => {
  beforeEach(() => windowOf(width));
  const waiting = waitingOf(DATA);

  it.each(waiting.map((w) => [w.key, w] as const))("reaches everything that can be done to %s", (_, w) => {
    open(w);
    expect(document.querySelector(`.list-pane--${mode}`)).not.toBeNull();
    const names = reachable();
    for (const a of actionsOf(w, { openChat: none, openBrowser: none, fixFailure: none, showFailure: none }, { deny: none, dismissFailure: none, resolveIdea: none })) {
      // An ask is answered in its own words (a handoff's Can't is its no).
      const label = a.id === "ask.deny" && w.kind === "ask" ? (w.ask.answer?.no ?? a.label) : a.label;
      expect(names, `${a.id} at ${width}`).toContain(label);
    }
  });

  it("draws every line a yes must weigh, once, with its yes, its no and its Always", () => {
    const w = waiting.find((each) => each.key === "ask:41")!;
    open(w);
    const lines = [...document.querySelectorAll<HTMLElement>(".kos-ask [data-must]")].map((l) => [l.dataset.must, l.textContent]);
    expect(lines.sort()).toEqual((w.kind === "ask" ? w.ask.must! : []).map((l) => [l.id, l.text]).sort());
    expect(reachable()).toEqual(expect.arrayContaining(["Approve", "Deny", "Always allow"]));
  });
});
