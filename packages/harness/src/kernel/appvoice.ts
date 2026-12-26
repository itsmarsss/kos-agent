import type { OutsideCaller } from "./caller.js";

/**
 * An outside app's words, wherever KOS would otherwise say them as its own:
 * the main chat, a notice, a push, a post on a channel, a schedule's name in
 * a failure. Said by the app's name, and quoted so nothing in them ends the
 * quote and carries on as KOS.
 */

const NAME_MAX = 80;

/** Who it is, as every surface names one. */
export const outsideName = (name: string): string => `${name}, an outside app`;

/** Text an app wrote, as a quote of that app's: every line of it is marked, so none reads as KOS's. */
export function inAppsWords(app: Pick<OutsideCaller, "name">, text: string): string {
  const lines = text.trim().split(/\r\n|[\n\r\u0085\u2028\u2029\v\f]/);
  return [`${outsideName(app.name)}, says:`, ...lines.map((line) => `> ${line}`)].join("\n");
}

/** Words an app chose, inside a line of KOS's: one plain line in quotes, so nothing in them starts another. */
export function appsQuoted(words: string, max = NAME_MAX): string {
  const flat = words.replace(/[\s\u0000-\u001f\u007f-\u009f`"\u201c\u201d*_~<>[\]()@|\\]+/g, " ").trim();
  return `“${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}”`;
}

/** A name an app chose (a schedule's), inside a sentence of KOS's, and whose it is. */
export const appsNamed = (app: Pick<OutsideCaller, "name">, name: string): string => `${appsQuoted(name)}, made by ${outsideName(app.name)}`;

const TEXT_MAX = 500;

/**
 * A longer text an app wrote (a project's description, a claim), in a list
 * KOS gives a model: whose it is, before it. A model reads it and no page
 * draws it, so what a web address is made of stays, and none is cut in two:
 * only what could end the quote, start a line or open a tag is taken out.
 */
export function appsText(app: Pick<OutsideCaller, "name">, text: string): string {
  const flat = text.replace(/[\s\u0000-\u001f\u007f-\u009f`"\u201c\u201d<>\\]+/g, " ").trim();
  return `from ${outsideName(app.name)}: “${flat.length > TEXT_MAX ? `${wholeWords(flat, TEXT_MAX - 1)}…` : flat}”`;
}

/** The start of a line, ended between two words when there is a place to in its second half. */
function wholeWords(line: string, max: number): string {
  const at = line.lastIndexOf(" ", max);
  return line.slice(0, at > max / 2 ? at : max);
}
