// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

import { api } from "./api.js";
import { chatHand, chatKept, leftHere } from "./chatkept.js";
import { missed, reached, resetReach } from "./reach.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  chatKept.clear();
  resetReach();
});

const kept = (): string => localStorage.getItem("kos.unsent") ?? "";
/** The line out, and back. */
function outage(): void {
  missed(true);
  reached();
}

it("gives nothing kept to another KOS that answers here once the line is back, and takes no draft for it", async () => {
  vi.useFakeTimers();
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  const drop = vi.spyOn(chatHand, "drop");
  const typing = vi.spyOn(chatHand, "typing").mockReturnValue(true);
  const answers = (...ids: (string | undefined)[]) => ids.forEach((id) => status.mockResolvedValueOnce({ id } as never));
  const status = vi.spyOn(api, "status").mockResolvedValue({ id: "one" } as never);
  await leftHere();
  chatKept.box("c1", { words: "water the beds" });

  // A proxy's page, an older KOS, another's word said once: none of them is another KOS.
  answers(undefined, "two", undefined, "two", "one");
  outage();
  await wait(60_000);
  expect(status).toHaveBeenCalledTimes(6);
  expect([kept().includes("water the beds"), drop.mock.calls.length, reload.mock.calls.length]).toEqual([true, 0, 0]);

  // Typed, and not yet written.
  chatKept.box("c2", { words: "feed the cat" }, true);
  status.mockResolvedValue({ id: "two" } as never);
  outage();
  await wait(10_000);
  expect([kept(), drop.mock.calls.length, reload.mock.calls.length]).toEqual(["", 1, 0]);
  typing.mockReturnValue(false);
  await wait(1_000);
  expect(reload).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("pagehide"));
  expect(kept()).toBe("");
});
