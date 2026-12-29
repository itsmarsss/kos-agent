import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/**
 * Whatever covers the window to its top owns the strip there, so it hands
 * itself in (kit topstrip.ts). Read from the stylesheets, so a surface made
 * tomorrow is asked for here: each box fixed to the whole window either has
 * the ground it is given in `topGround`, or a line on why it has none.
 */

const src = import.meta.dirname;
const kit = join(src, "../../kit/src");

/** Which class carries the ground of a box fixed to the whole window. */
const GROUND: Record<string, string> = {
  "chats-backdrop": "chats-backdrop",
  "modal-backdrop": "modal-backdrop",
  "term-wrap": "term-backdrop",
  "drawer-backdrop": "drawer-dim",
  "recall-scrim": "recall-scrim",
  "side-backdrop": "side-backdrop",
  "preview-backdrop": "preview-backdrop",
  presenter: "presenter",
  audience: "audience",
  lightbox: "lightbox-dim",
  "kos-menu-over": "kos-menu-dim",
  "list-pane-backdrop": "list-pane-dim",
};
/** Fixed to the whole window, with nothing of their own at its top. */
const NONE: Record<string, string> = {
  "sheet-backdrop": "no element has it",
  "modal-wrap": "holds a dialog over its backdrop, drawn by nothing",
  "pal-wrap": "holds the palette over its backdrop, drawn by nothing",
  "preview-wrap": "holds Quick Look over its backdrop, drawn by nothing",
  "list-over": "a page as it is pushed, on the page's own ground",
  ops: "a page as it is pulled, on the page's own ground",
  "page-under": "the page under a pulled one, on the page's own ground",
};

const css = [join(src, "styles.css"), join(src, "touch.css"), join(kit, "kit.css")].map((f) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");
const code = [src, kit].flatMap((root) => (readdirSync(root, { recursive: true, encoding: "utf8" }) as string[]).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => readFileSync(join(root, f), "utf8"))).join("\n");

const covering = new Set<string>();
for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
  if (/position:\s*fixed/.test(body!) && /inset:\s*0(px)?\s*(;|$)/.test(body!.trim())) for (const one of selectors!.split(",")) covering.add(/\.([\w-]+)/.exec(one)?.[1] ?? one.trim());

it("asks each box fixed to the whole window for its ground at the top", () => {
  expect([...covering].sort()).toEqual([...Object.keys(GROUND), ...Object.keys(NONE)].sort());
});

// A project's panel is fixed on a phone alone, its inset said for every width.
it.each([...Object.values(GROUND), "chats-panel-backdrop"])("has .%s handed in as the strip's ground", (name) => {
  const tag = [...code.matchAll(/<(?:m\.)?div\b[^>]*?className=(?:"|\{`)([\w-]+)[^>]*?>/gs)].filter((m) => m[1] === name);
  expect(tag.length).toBeGreaterThan(0);
  for (const [text] of tag) expect(text).toMatch(/ref=\{(topGround|\w+Top)\}/);
});
