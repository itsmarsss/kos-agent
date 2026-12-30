import { registrableDomain } from "@kos/shared";

import type { FrameInfo } from "./frames.js";

/**
 * Pages that may hold code the site did not write, by the registrable domain
 * whose origin that code has: documents a script of KOS's ran in, documents
 * a service worker served, and tabs such a page can reach through an opener.
 * Any of them can plant a service worker for as long as it is open.
 */
export class Suspects {
  private readonly tabs = new Map<string, { docs: Map<string, string>; reached: Set<string> }>();

  /** A document (by its loader) of a tab may hold such code. */
  mark(tab: string, loader: string, domain: string): void {
    if (domain && loader) this.of(tab).docs.set(loader, domain);
    else this.reach(tab, domain);
  }

  /** A page of `domain` that may hold such code can reach whatever this tab shows of the same site. */
  reach(tab: string, domain: string): void {
    if (domain) this.of(tab).reached.add(domain);
  }

  /** A popup is within reach of all its opener may hold. */
  adopt(popup: string, opener: string): void {
    const from = this.tabs.get(opener);
    for (const domain of from ? [...from.docs.values(), ...from.reached] : []) this.reach(popup, domain);
  }

  /** The tabs that may hold a page of this kind on `domain`; what each shows now says whether it does (`shows`). */
  on(domain: string): string[] {
    return [...this.tabs].filter(([, t]) => t.reached.has(domain) || [...t.docs.values()].includes(domain)).map(([tab]) => tab);
  }

  /** Whether one of a tab's frames now is such a page on `domain`. A tab that is itself blank is taken as one where it was within reach: its origin is its opener's. */
  shows(tab: string, frames: Iterable<FrameInfo>, domain: string): boolean {
    const known = this.tabs.get(tab);
    if (!known) return false;
    return [...frames].some((f) => known.docs.get(f.loader) === domain || (known.reached.has(domain) && (domainOf(f.origin) === domain || (!f.parent && !domainOf(f.origin)))));
  }

  /** None is open on `domain` any more, and what they planted is cleared. */
  clean(domain: string): void {
    for (const t of this.tabs.values()) {
      t.reached.delete(domain);
      for (const [loader, d] of t.docs) if (d === domain) t.docs.delete(loader);
    }
  }

  forget(tab: string): void {
    this.tabs.delete(tab);
  }

  clear(): void {
    this.tabs.clear();
  }

  private of(tab: string): { docs: Map<string, string>; reached: Set<string> } {
    let known = this.tabs.get(tab);
    if (!known) this.tabs.set(tab, (known = { docs: new Map(), reached: new Set() }));
    return known;
  }
}

/** The registrable domain of a web address or origin; "" for anything else. */
export function domainOf(address: string): string {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) ? registrableDomain(url.hostname) : "";
  } catch {
    return "";
  }
}
