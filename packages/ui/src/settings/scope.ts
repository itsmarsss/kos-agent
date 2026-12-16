import type { HostFacts } from "../api.js";
import type { RowScope } from "../settingsindex.js";

/**
 * What a row is where KOS runs. A Mac-host row on a VM is left out, or
 * greyed with a line saying what stands in its place; one the VM's compose
 * file sets is read-only; every other row is itself. "Show them" brings the
 * rows a VM leaves out back, greyed.
 */
export type RowState = "shown" | "hidden" | "explained" | "read-only";

/** A host KOS cannot tell anything of yet (an older one) is taken as a Mac outside a container: nothing hidden on a guess. */
export const UNKNOWN_HOST: HostFacts = { contained: false, platform: "darwin", finder: true, imessage: true };

/** A Mac KOS runs on directly, with its Finder, Messages and Chrome. */
export function onMacHost(host: HostFacts): boolean {
  return host.platform === "darwin" && !host.contained;
}

export function rowState(scope: RowScope | undefined, host: HostFacts, onVm: "hide" | "explain" = "hide", showHidden = false): RowState {
  if (scope === "vm-config") return host.contained ? "read-only" : "shown";
  if (scope !== "mac-host" || onMacHost(host)) return "shown";
  return onVm === "explain" || showHidden ? "explained" : "hidden";
}
