import { containerWall, isContained } from "../sandbox/jail.js";
import type { CommandWall } from "../sandbox/landlock.js";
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
  /** How far a command is held in the container; absent outside it, where every command has a jail or does not run. */
  commands?: CommandWall;
}

/** The programs that run on their own beside KOS, as `Kernel.programs` names them. */
export interface HeldPrograms {
  /** Daemons and modules that are on. */
  on: string[];
  /** Daemons the sandbox stopped, and what it refused each. */
  refused: { name: string; why: string }[];
}

/** The wall with what it means for the programs, by name: which it stopped, and which run with none. */
function withPrograms(wall: CommandWall, { on, refused }: HeldPrograms): CommandWall {
  return {
    ...wall,
    ...(wall.holds === "none" && on.length ? { detail: `${wall.detail}. So can ${on.join(", ")}` } : {}),
    ...(refused.length ? { refused } : {}),
  };
}

export function hostFacts(opener: Opener, contained: boolean = isContained(), platform: NodeJS.Platform = process.platform, wall: CommandWall | undefined = containerWall(contained), programs: HeldPrograms = { on: [], refused: [] }): HostFacts {
  const commands = wall && withPrograms(wall, programs);
  return { contained, platform, finder: canReveal(opener) && !contained, imessage: platform === "darwin" && !contained, ...(commands ? { commands } : {}) };
}
