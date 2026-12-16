import { describe, expect, it } from "vitest";

import type { HostFacts } from "../api.js";
import { HIDDEN_ON_VM, SETTINGS } from "../settingsindex.js";
import { onMacHost, rowState } from "./scope.js";

const mac: HostFacts = { contained: false, platform: "darwin", finder: true, imessage: true };
const vm: HostFacts = { contained: true, platform: "linux", finder: false, imessage: false };

describe("what a row is where KOS runs", () => {
  it("is itself on a Mac host, whatever its scope", () => {
    expect(onMacHost(mac)).toBe(true);
    for (const scope of ["mac-host", "vm-config", "this-browser", undefined] as const) expect(rowState(scope, mac)).toBe("shown");
  });

  it("leaves a Mac-host row out on a VM, unless it explains it or the owner asked to see them", () => {
    expect(onMacHost(vm)).toBe(false);
    expect(rowState("mac-host", vm)).toBe("hidden");
    expect(rowState("mac-host", vm, "explain")).toBe("explained");
    expect(rowState("mac-host", vm, "hide", true)).toBe("explained");
  });

  it("makes what the VM's compose file sets read-only there, and leaves the rest alone", () => {
    expect(rowState("vm-config", vm)).toBe("read-only");
    expect(rowState("this-browser", vm)).toBe("shown");
    expect(rowState(undefined, vm)).toBe("shown");
  });

  it("treats a Mac in a container as a VM", () => {
    expect(rowState("mac-host", { ...mac, contained: true })).toBe("hidden");
  });

  it("names the rows a VM leaves out, each one a Mac-host row", () => {
    expect(HIDDEN_ON_VM.map((e) => e.label)).toEqual(["Show the window on this machine", "Chrome to run", "Unpacked extension folders", "Where the address bar searches", "Restart the browser", "Show in Finder"]);
    expect(SETTINGS.filter((e) => e.onVm && e.scope !== "mac-host")).toEqual([]);
  });
});
