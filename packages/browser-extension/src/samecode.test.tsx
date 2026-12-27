// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({ id: "ext", sendMessage: vi.fn(), reload: vi.fn() }));
vi.mock("./code.js", () => ({ CODE: "new" }));
vi.stubGlobal("chrome", { runtime });
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

import { SameCode } from "./samecode.js";

/** A page that reads what only this build's worker sends, as the popup did. */
const Page = (): never => {
  throw new Error("drawn with another build's worker");
};
let root: Root | undefined;
const render = (page: ReactNode): void => {
  document.body.replaceChildren(document.createElement("div"));
  root = createRoot(document.body.firstElementChild!);
  act(() => root!.render(page));
};
const gone = (): void => act(() => root?.unmount());
const text = (): string => document.body.textContent ?? "";
const button = (): HTMLButtonElement | null => document.querySelector("button");
const settle = (ms = 0): Promise<void> => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  runtime.sendMessage.mockReset();
  runtime.reload.mockReset();
});
afterEach(() => {
  gone();
  vi.useRealTimers();
});

describe("a page of the extension", () => {
  it("is drawn beside a worker of its own build", async () => {
    runtime.sendMessage.mockResolvedValue({ ok: true, value: "new" });
    render(<SameCode>the popup</SameCode>);
    await settle();
    expect(text()).toBe("the popup");
  });

  // The worker from before a rebuild: one that knows the question, and one built before it was asked.
  it.each([[{ ok: true, value: "old" }], [{ ok: true, value: null }], [undefined]])("says Reload KOS beside one that answers %o", async (answer) => {
    runtime.sendMessage.mockResolvedValue(answer);
    render(
      <SameCode>
        <Page />
      </SameCode>,
    );
    await settle();
    expect(button()?.textContent).toBe("Reload KOS");
    act(() => button()!.click());
    expect(runtime.reload).toHaveBeenCalledOnce();
  });

  it("keeps Stop at hand while KOS works here, and an ask's own page always, until one cannot be drawn", async () => {
    const older = (session: unknown) => runtime.sendMessage.mockImplementation(async ({ type }: { type: string }) => ({ ok: true, value: type === "code" ? "old" : { session } }));
    older({ task: "shop" });
    render(<SameCode>the popup</SameCode>);
    await settle();
    expect(text()).toBe("the popup");
    gone();
    older(null);
    render(<SameCode>the popup</SameCode>);
    await settle();
    expect(button()?.textContent).toBe("Reload KOS");
    gone();
    render(<SameCode ask>Allow, Deny</SameCode>);
    await settle();
    expect(text()).toBe("Allow, Deny");
    gone();
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <SameCode ask>
        <Page />
      </SameCode>,
    );
    await settle();
    said.mockRestore();
    expect(button()?.textContent).toBe("Reload KOS");
  });

  it("waits for a worker still coming up, then says so of one that never does", async () => {
    runtime.sendMessage.mockRejectedValueOnce(new Error("Receiving end does not exist")).mockResolvedValue({ ok: true, value: "new" });
    render(<SameCode>the popup</SameCode>);
    await settle(300);
    expect(text()).toBe("the popup");
    gone();
    runtime.sendMessage.mockRejectedValue(new Error("Receiving end does not exist"));
    render(<SameCode>the popup</SameCode>);
    await settle(1_000);
    expect(button()).toBeNull();
    await settle(4_000);
    expect(button()?.textContent).toBe("Reload KOS");
  });
});
