import type { AskTargets, RefTarget } from "@kos/shared";

import type { PageSeen } from "../agent/registry.js";

/**
 * The elements a turn's looks at a page listed, by ref, so an ask for a step
 * aimed at "@e370" can say it clicks the button “Create key” rather than a
 * ref that means nothing to the owner.
 *
 * Taken only as data from the browser (`Seen.refs`: the role and accessible
 * name the page's tree gave each control a look or snapshot listed), never
 * parsed out of a result's text, which the page writes: a read, a script's
 * output or a mail body could otherwise spell a line that renames a ref. A
 * name is still the page's choice, so a card quotes it as the page's words.
 *
 * A ref keeps its element while its document lives and a new document
 * numbers from e1 again, so what was listed is dropped whenever the tab may
 * hold another document: another document id (a reload or a submit to the
 * same address), another address, a result that does not say which document
 * it ended on (a script, an act that did not look), a tab switched or
 * opened, or a look that names a known ref as something else.
 */
export class SeenRefs {
  private refs = new Map<string, RefTarget>();
  private url: string | undefined;
  private document: string | undefined;

  /** Keep what a browser result listed, or forget it all when the tab may have moved. */
  note(page: PageSeen | undefined): void {
    if (!page?.url || !page.document) return this.clear();
    const listed = Object.entries(page.refs ?? {});
    const moved = page.url !== this.url || page.document !== this.document || listed.some(([ref, seen]) => {
      const known = this.refs.get(ref);
      return known !== undefined && (known.role !== seen.role || known.name !== seen.name);
    });
    if (moved) this.refs = new Map();
    this.url = page.url;
    this.document = page.document;
    for (const [ref, seen] of listed) this.refs.set(ref, seen);
  }

  /** Forget every element: the tab changed. */
  clear(): void {
    this.refs = new Map();
    this.url = undefined;
    this.document = undefined;
  }

  /** The elements a call's arguments point at by ref, as the looks listed them; undefined when it names none known. */
  targetsOf(input: Record<string, unknown>): AskTargets | undefined {
    const out: Record<string, RefTarget> = {};
    const walk = (v: unknown): void => {
      if (typeof v === "string") {
        const ref = REF_ARG.exec(v)?.[1];
        const seen = ref ? this.refs.get(ref) : undefined;
        if (ref && seen) out[ref] = seen;
      } else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") for (const [key, inner] of Object.entries(v)) if (!WORDS.has(key)) walk(inner);
    };
    walk(input);
    return Object.keys(out).length ? out : undefined;
  }
}

/** Arguments that carry words or addresses, never an element: "@e4" typed is text. */
const WORDS = new Set(["text", "values", "url", "intent", "key"]);

/** A ref as a step's argument gives it. */
const REF_ARG = /^@(e\d+)$/;

/** Browser tools that only list tabs: they leave the page where it was. */
export const LEAVES_PAGE = new Set(["browser.tabs"]);

/** Browser tools that put the turn on another tab. */
export const SWITCHES_TAB = new Set(["browser.use_tab", "browser.new_tab"]);
