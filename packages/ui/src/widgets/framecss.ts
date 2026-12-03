import kitCss from "@kos/kit/kit.css?raw";
import pageCss from "@kos/kit/page.css?raw";
import scrollbarsCss from "@kos/kit/scrollbars.css?raw";

/**
 * The kit's stylesheets as an artifact's frame is given them, inlined since
 * the frame loads nothing: the look, the page's rules, and the apps'
 * scrollbars, which sit in a layer of their own so the page's styles win.
 * pagelib.mjs writes the same three into frame.css for the server's check
 * and the export.
 */
export const FRAME_CSS = `${kitCss}\n${pageCss}\n${scrollbarsCss}`;

const BAR_TOKENS = [...new Set([...scrollbarsCss.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!))];

/**
 * The kit's scrollbars for a frame that holds a document of its own (a
 * widget's markup, an Office document): the rules, with the shell's values
 * of the tokens they read, since a frame cannot see the dashboard's.
 */
export function frameScrollbars(): string {
  const style = getComputedStyle(document.documentElement);
  const tokens = BAR_TOKENS.map((name) => [name, style.getPropertyValue(name).trim().replace(/[;{}<]/g, "")] as const)
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}:${value}`);
  return `${tokens.length ? `:root{${tokens.join(";")}}` : ""}${scrollbarsCss}`;
}
