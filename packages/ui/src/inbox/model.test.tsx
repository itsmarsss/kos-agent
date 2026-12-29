// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { ASK_SETTLE_MS } from "@kos/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type InboxData, type PendingAction } from "../api.js";
import { asSent } from "../sentask.fixture.js";
import { useInboxModel, type InboxInput, type InboxModel } from "./model.js";

/** The Inbox's rules with nothing drawn: no window, no pane, no row. */

const now = Date.now();
let later = 0;
beforeEach(() => {
  later = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now + later);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ask = (id: number, over: Partial<PendingAction> = {}): PendingAction => asSent({ id, tool: "shell.run", args: '{"command":"ls"}', reason: null, conversationId: "c1", requestedAt: now - (10 - id) * 60_000, asker: "KOS", barred: null, ...over });
const FAILURE: InboxData["failures"][number] = { key: "cron:recap", label: "recap", error: "timed out", streak: 2, since: now - 5000, lastAt: now, fixing: null } as never;
const IDEA: InboxData["suggestions"][number] = { id: 7, kind: "blueprint", title: "Make the pantry a module", detail: "three projects", action: "Promote pantry.", createdAt: now } as never;
const inbox = (over: Partial<InboxData> = {}): InboxData => ({ approvals: [ask(1), ask(2), ask(3)], decisions: [], failures: [], suggestions: [], decided: { total: 0, latest: null }, ...over });

const ports = (): InboxInput["ports"] => ({ decide: vi.fn(), openChat: vi.fn(), fixFailure: vi.fn(), showFailure: vi.fn(), dismissFailure: vi.fn(), changed: vi.fn() });
function draw(over: Partial<InboxInput> = {}): { model: () => InboxModel; again: (over: Partial<InboxInput>) => void; ports: InboxInput["ports"] } {
  let props: InboxInput = { data: inbox(), deciding: new Set(), ports: ports(), ...over };
  const hook = renderHook((p: InboxInput) => useInboxModel(p), { initialProps: props });
  return { model: () => hook.result.current, again: (next) => hook.rerender((props = { ...props, ...next })), ports: props.ports };
}

describe("what waits, with no layout", () => {
  it("opens the next once one is decided here, and says where the focus goes; one decided elsewhere shuts", () => {
    const { model, again, ports } = draw();
    act(() => model().openRow("ask:1"));
    act(() => model().decide(1, false));
    expect(ports.decide).toHaveBeenCalledWith(1, false, undefined, undefined, undefined);
    again({ data: inbox({ approvals: [ask(2), ask(3)] }) });
    expect([model().shown, model().focus?.key]).toEqual(["ask:2", "ask:2"]);
    again({ data: inbox({ approvals: [ask(3)] }) });
    expect([model().shown, model().focus?.key]).toEqual([null, "ask:3"]);
  });

  it("gives a key's yes to the open ask's card alone, once it has been shown a moment", () => {
    const { model } = draw();
    const press = vi.fn();
    model().press.current = { press };
    act(() => model().openRow("ask:1"));
    act(() => model().key(true));
    expect(press).not.toHaveBeenCalled();
    expect(model().keyNote).toMatch(/^Just shown/);
    later += ASK_SETTLE_MS + 1;
    act(() => model().key(true));
    expect(press.mock.calls).toEqual([[1, true]]);
  });

  it("never gives a key's yes to an ask the host bars, or said nothing of, and says why", () => {
    for (const over of [{ barred: { reason: "deletes a folder", category: "deletes" as const }, buttonNote: "It deletes something, so only its button approves it." }, { barred: undefined, buttonNote: undefined }]) {
      const { model } = draw({ data: inbox({ approvals: [ask(1, over as Partial<PendingAction>)] }) });
      const press = vi.fn();
      model().press.current = { press };
      act(() => model().openRow("ask:1"));
      later += ASK_SETTLE_MS + 1;
      act(() => model().key(true));
      expect(press).not.toHaveBeenCalled();
      expect(model().keyNote).toBe(over.buttonNote ?? "Press Approve to approve.");
      act(() => model().key(false));
      expect(press.mock.calls).toEqual([[1, false]]);
      cleanup();
    }
  });

  it("offers one list of things to do for each kind, and a suggestion's yes only where what it runs is read", () => {
    const { model } = draw({ data: inbox({ approvals: [ask(1)], failures: [FAILURE], suggestions: [IDEA] }) });
    const offered = Object.fromEntries(model().rows.map((w) => [w.kind, model().actions(w).map((a) => `${a.id}${a.read ? " (pane)" : ""}`)]));
    expect(offered).toEqual({ ask: ["ask.chat", "ask.deny"], failure: ["failure.fix", "failure.show", "failure.dismiss"], idea: ["idea.accept (pane)", "idea.dismiss"] });
  });

  it("settles a suggestion once, however often it is pressed", async () => {
    const resolve = vi.spyOn(api, "resolveImprovement").mockResolvedValue({ ok: true, conversationId: "c9" } as never);
    const { model, ports } = draw({ data: inbox({ approvals: [], suggestions: [IDEA] }) });
    const accept = model().actions(model().rows[0]!)[0]!;
    await act(async () => {
      accept.run();
      accept.run();
    });
    expect(resolve.mock.calls).toEqual([[7, "accept"]]);
    expect(ports.changed).toHaveBeenCalledOnce();
    expect(ports.openChat).toHaveBeenCalledWith("c9");
  });

  it("sends a link to an ask that no longer waits to Decided, and opens one that does", () => {
    const { model, again } = draw({ highlight: 2 });
    expect([model().sub, model().shown]).toEqual(["waiting", "ask:2"]);
    again({ highlight: 99 });
    expect(model().sub).toBe("decided");
  });
});
