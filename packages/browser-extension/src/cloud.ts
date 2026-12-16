/**
 * KOS's cloud browser: this extension loaded into the Chromium that runs
 * beside KOS on its server (docker-compose.yml, the `browser` service).
 *
 * That image writes `cloud.json` into the build it loads, naming the address
 * the container reaches KOS at, a port on its own loopback forwarded to KOS
 * over the compose network. Every other build carries an empty one, and is
 * the owner's own Chrome. A cloud browser pairs with that address whatever
 * the pasted link names, since the link carries the dashboard's tailnet
 * name, which the container cannot reach; and leaves a new pairing's
 * sessions to KOS's approvals, since nobody sits at its screen to answer an
 * ask there. KOS knows it for the cloud browser by the code it pairs with,
 * never by anything it says.
 */

import { kosAddress } from "./address.js";

export interface Cloud {
  /** Where this Chrome reaches KOS: plain http on its own loopback. */
  kos: string;
}

/** The cloud browser's settings as `cloud.json` holds them, or none for the owner's own Chrome. */
export function readCloud(raw: unknown): Cloud | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const kos = (raw as Record<string, unknown>)["kos"];
  if (typeof kos !== "string") return undefined;
  try {
    const url = kosAddress(kos);
    const host = new URL(url).hostname;
    // Loopback only: the forward to KOS inside the container, never another machine over plain http.
    return host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host) ? { kos: url } : undefined;
  } catch {
    return undefined;
  }
}
