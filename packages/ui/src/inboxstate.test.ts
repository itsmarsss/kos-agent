import { describe, expect, it } from "vitest";

import { ASK_SETTLE_MS } from "@kos/kit";
import { clockWords } from "@kos/shared";

import type { InboxData, PendingAction } from "./api.js";
import { askKey, askKeyVerdict, buttonOnly, waitChip, waitingOf, waitSaid, waitShown, waitTitle, type AskKeyState } from "./inboxstate.js";

/**
 * The Inbox's one model: the order everything waits in, the state each row
 * and pane says, and the rule for which ask a key may decide.
 */

const NOW = 1_700_000_000_000;
const ask = (over: Partial<PendingAction> = {}): PendingAction => ({ id: 1, tool: "shell.run", args: '{"command":"ls"}', reason: "a command that may write", summary: "Run: ls", conversationId: "c1", requestedAt: NOW - 60_000, barred: null, ...over });

function inbox(over: Partial<InboxData> = {}): InboxData {
  return { approvals: [], decisions: [], failures: [], suggestions: [], ...over };
}

describe("what waits", () => {
  it("is one list, what lapses first by when, then the rest by how long it has waited", () => {
    const data = inbox({
      approvals: [ask({ id: 1, requestedAt: NOW - 10 }), ask({ id: 2, expiresAt: NOW + 3_600_000 }), ask({ id: 3, expiresAt: NOW + 60_000 })],
      decisions: [{ id: 7, kind: "contradiction", keys: ["global/a"], note: "", createdAt: NOW - 50, resolvedAt: null, resolution: null }],
      failures: [{ key: "cron:4", label: "Invoice check", streak: 2, error: "timeout", since: NOW - 30, lastAt: NOW - 5 }],
      suggestions: [{ id: 9, kind: "skill", title: "Make it a skill", detail: "Asked thrice", action: null, createdAt: NOW - 20 }],
    });
    expect(waitingOf(data).map((w) => w.key)).toEqual(["ask:3", "ask:2", "memory:7", "failure:cron:4", "idea:9", "ask:1"]);
    expect(waitingOf(null)).toEqual([]);
  });

  it("filters by kind and by the words of each", () => {
    const all = waitingOf(inbox({ approvals: [ask({ summary: "Post the weekend menu" })], suggestions: [{ id: 9, kind: "skill", title: "Make it a skill", detail: "x", action: null, createdAt: NOW }] }));
    expect(all.filter((w) => waitShown(w, "ask", ""))).toHaveLength(1);
    expect(all.filter((w) => waitShown(w, "all", "weekend")).map((w) => w.key)).toEqual(["ask:1"]);
    expect(all.filter((w) => waitShown(w, "idea", "weekend"))).toHaveLength(0);
  });

  it("takes unseen and bidi characters out of an ask's name, and never leaves them raw in the model's purpose", () => {
    const [w] = waitingOf(inbox({ approvals: [ask({ label: "Delete a/b\u200b\u202etxt.exe", said: "tidy\u2066 up\ufeff" })] }));
    expect(waitTitle(w!)).toBe("Delete a/btxt.exe");
    expect(waitSaid(w!)).toMatch(/tidy/);
    expect(waitSaid(w!)).not.toMatch(/[\u2066\ufeff\u200b\u202e]/);
  });

  it("names an ask by the host's label, cut to a toast's line", () => {
    const [w] = waitingOf(inbox({ approvals: [ask({ label: `Write ${"x".repeat(500)}` })] }));
    expect(waitTitle(w!).length).toBeLessThanOrEqual(80);
  });
});

describe("the one state a row, its pane and the page say", () => {
  it("is Deciding while an ask is on its way, how long is left when it lapses soon, and nothing with time to spare", () => {
    const [soon, later] = waitingOf(inbox({ approvals: [ask({ id: 1, expiresAt: NOW + 49 * 60_000 }), ask({ id: 2, expiresAt: NOW + 3 * 3_600_000 })] }));
    expect(waitChip(soon!, new Set(), NOW)).toEqual({ tone: "needs", word: "49m left", exact: `Expires at ${clockWords(NOW + 49 * 60_000)}` });
    expect(waitChip(soon!, new Set([1]), NOW)).toEqual({ tone: "working", word: "Deciding" });
    expect(waitChip(later!, new Set(), NOW)).toBeNull();
    // Past its time it reads Lapsed at once, before the sweep says so.
    expect(waitChip(soon!, new Set(), NOW + 50 * 60_000)).toEqual({ tone: "off", word: "Lapsed" });
  });

  it("says a failure failed, or that KOS is on it", () => {
    const f = { key: "cron:4", label: "Invoice check", streak: 1, error: null, since: NOW, lastAt: NOW };
    expect(waitChip(waitingOf(inbox({ failures: [f] }))[0]!, new Set(), NOW)?.word).toBe("Failed");
    expect(waitChip(waitingOf(inbox({ failures: [{ ...f, fixing: { conversationId: "c9", activity: "working" } }] }))[0]!, new Set(), NOW)?.word).toBe("KOS is on it");
  });
});

describe("an ask only its button decides", () => {
  it("is every one the host did not find free of a bar, with what to press instead", () => {
    const note = "Press Done once you have done it.";
    expect(buttonOnly(ask({ barred: { reason: "deletes a whole folder", category: "deletes" }, buttonNote: note }))).toBe(note);
    expect(buttonOnly(ask())).toBeNull();
    // Barred with no sentence, or never judged: still the button's.
    expect(buttonOnly(ask({ barred: { reason: "deletes a whole folder", category: "deletes" } }))).toBe("Press Approve to approve.");
    const { barred: _, ...unjudged } = ask();
    expect(buttonOnly(unjudged)).toBe("Press Approve to approve.");
  });
});

describe("the keys a and d", () => {
  const plain = ask({ id: 5 });
  const state = (over: Partial<AskKeyState> = {}): AskKeyState => ({ current: askKey(5), open: askKey(5), openAsk: plain, shownAt: NOW - ASK_SETTLE_MS, busy: false, now: NOW, ...over });

  it("decide the ask the pane shows, once it has been there a moment", () => {
    expect(askKeyVerdict(true, state())).toEqual({ act: "decide", id: 5, approved: true });
    expect(askKeyVerdict(false, state())).toEqual({ act: "decide", id: 5, approved: false });
    expect(askKeyVerdict(true, state({ shownAt: NOW - ASK_SETTLE_MS + 1 }))).toEqual({ act: "wait" });
    expect(askKeyVerdict(true, state({ busy: true }))).toEqual({ act: "wait" });
  });

  it("decide nothing once the ask is past its time", () => {
    expect(askKeyVerdict(true, state({ openAsk: ask({ id: 5, expiresAt: NOW }) }))).toEqual({ act: "lapsed" });
    expect(askKeyVerdict(false, state({ openAsk: ask({ id: 5, expiresAt: NOW + 1 }) }))).toEqual({ act: "decide", id: 5, approved: false });
  });

  it("on a row the pane does not show, open that row and decide nothing", () => {
    expect(askKeyVerdict(true, state({ current: askKey(6) }))).toEqual({ act: "open", key: askKey(6) });
    expect(askKeyVerdict(false, state({ current: askKey(6), open: null, openAsk: undefined }))).toEqual({ act: "open", key: askKey(6) });
    expect(askKeyVerdict(true, state({ current: "memory:3" }))).toEqual({ act: "none" });
  });

  it("decide nothing when the pane shows no ask, or another than it says", () => {
    expect(askKeyVerdict(true, state({ current: null, open: null, openAsk: undefined }))).toEqual({ act: "none" });
    expect(askKeyVerdict(true, state({ current: "memory:3", open: "memory:3", openAsk: undefined }))).toEqual({ act: "none" });
    expect(askKeyVerdict(true, state({ openAsk: ask({ id: 9 }) }))).toEqual({ act: "none" });
  });

  it("never approve an ask that places a secret, may spend money, or the host bars, however long it has been open; d denies any", () => {
    for (const a of [ask({ id: 5, barred: { reason: "places a secret or shows your private data", category: "secret" } }), ask({ id: 5, barred: { reason: "names a payment or an amount", category: "money" } }), ask({ id: 5, barred: { reason: "acts on a page", category: "other" } })]) {
      expect(askKeyVerdict(true, state({ openAsk: a, shownAt: 0 })).act).toBe("button");
      expect(askKeyVerdict(false, state({ openAsk: a, shownAt: 0 }))).toEqual({ act: "decide", id: 5, approved: false });
    }
  });
});
