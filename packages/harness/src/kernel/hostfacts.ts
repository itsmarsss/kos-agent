import { isContained } from "../sandbox/jail.js";
import { canReveal, type Opener } from "./reveal.js";

/**
 * Where KOS runs, as the dashboard needs it to decide what a setting means
 * here: a setting that only works on a Mac host (Show in Finder, iMessage,
 * KOS's own Chrome window) is hidden or explained on a VM, and one the VM's
 * compose file sets (the ports, the bind address) is read-only there.
 */
export interface HostFacts {
  /** In the container: a VM or a Linux box, where the compose file decides the network. */
  contained: boolean;
  platform: NodeJS.Platform;
  /** Show in Finder: only a Mac host has a Finder. */
  finder: boolean;
  /** iMessage: only a Mac host outside a container can read Messages. */
  imessage: boolean;
}

export function hostFacts(opener: Opener, contained: boolean = isContained(), platform: NodeJS.Platform = process.platform): HostFacts {
  return { contained, platform, finder: canReveal(opener) && !contained, imessage: platform === "darwin" && !contained };
}
