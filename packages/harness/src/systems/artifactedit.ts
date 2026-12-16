/**
 * A doc's text as the owner edited it in place, put back into the document.
 *
 * Only the inside of the doc's `<article data-doc>` changes; everything
 * around it (the agent's styles, scripts, declarations) stays as written.
 * The edit is text the owner typed, so it may carry markup but never code:
 * it is parsed as the browser parses it, held to the elements and
 * attributes a doc is made of, and saved as written back out from the
 * parse, so nothing in it can end the article early. The whole document then goes through
 * every check a write does (PageStore.writeHtml).
 */

import { DOC_EDIT_MAX } from "@kos/shared";

import { docEditOf, EditRefusal } from "./markup.js";

const OPEN = /<article\b[^>]*\sdata-doc\b[^>]*>/i;
const TAG = /<(\/?)article\b[^>]*>/gi;

/** Where the article's inside starts and ends in the HTML. */
function docRegion(html: string): { start: number; end: number } | undefined {
  const open = OPEN.exec(html);
  if (!open) return undefined;
  const start = open.index + open[0].length;
  let depth = 1;
  TAG.lastIndex = start;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return { start, end: m.index };
  }
  return undefined;
}

/**
 * Why the owner could not save this doc's text back once edited, or
 * undefined when they could: the agent's write is held to what an edit is,
 * so a doc it writes is one the editor can save. A locked article
 * (data-locked) is not edited in place, so it is not held to it.
 */
export function unsavableDocText(html: string): string | undefined {
  const region = docRegion(html);
  if (!region || /\sdata-locked\b/i.test(OPEN.exec(html)?.[0] ?? "")) return undefined;
  try {
    docEditOf(html.slice(region.start, region.end));
    return undefined;
  } catch (err) {
    if (err instanceof EditRefusal) return err.message;
    throw err;
  }
}

/** The owner's edited doc text as it may be saved: within its length, parsed and checked (markup.ts), written back out from the parse. */
export function docTextOf(text: string): string {
  if (text.length > DOC_EDIT_MAX) throw new Error(`the edited text is ${text.length} characters; the most is ${DOC_EDIT_MAX}`);
  return docEditOf(text);
}

/** The document with its doc's text replaced by the owner's edit, as parsed and checked (markup.ts). */
export function withDocText(html: string, text: string): string {
  const edit = docTextOf(text);
  const region = docRegion(html);
  if (!region) throw new Error("this doc has no <article data-doc> to edit");
  return html.slice(0, region.start) + edit + html.slice(region.end);
}
