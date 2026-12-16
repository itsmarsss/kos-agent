import { describe, expect, it, vi } from "vitest";

import { hostFacts } from "./hostfacts.js";
import type { Opener } from "./reveal.js";

const run = vi.fn();
const mac: Opener = { platform: "darwin", run };
const linux: Opener = { platform: "linux", run };

describe("the host facts the settings page reads", () => {
  it("says a Mac host has a Finder and iMessage", () => {
    expect(hostFacts(mac, false, "darwin")).toEqual({ contained: false, platform: "darwin", finder: true, imessage: true });
  });

  it("says a container has neither, whatever it runs on", () => {
    expect(hostFacts(linux, true, "linux")).toEqual({ contained: true, platform: "linux", finder: false, imessage: false });
    expect(hostFacts(mac, true, "darwin")).toMatchObject({ contained: true, finder: false, imessage: false });
  });
});
