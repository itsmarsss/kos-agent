// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

import { api } from "./api.js";
import { chatKept, leftHere } from "./chatkept.js";
import { missed, reached, resetReach } from "./reach.js";

afterEach(() => {
  vi.restoreAllMocks();
  chatKept.clear();
  resetReach();
});

it("gives nothing kept to another KOS that answers here once the line is back", async () => {
  const status = vi.spyOn(api, "status").mockResolvedValue({ id: "one" } as never);
  await leftHere();
  chatKept.box("c1", { words: "water the beds" });
  const kept = (): string => localStorage.getItem("kos.unsent") ?? "";
  missed(true);
  reached();
  await vi.waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  expect(kept()).toContain("water the beds");
  status.mockResolvedValue({ id: "two" } as never);
  missed(true);
  reached();
  await vi.waitFor(() => expect(kept()).toBe(""));
});
