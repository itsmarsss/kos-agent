import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sheets = {
  "kit.css": readFileSync(new URL("../../kit/src/kit.css", import.meta.url), "utf8"),
  "page.css": readFileSync(new URL("../../kit/src/page.css", import.meta.url), "utf8"),
  "styles.css": readFileSync(new URL("./styles.css", import.meta.url), "utf8"),
  "touch.css": readFileSync(new URL("./touch.css", import.meta.url), "utf8"),
  "scrollbars.css": readFileSync(new URL("../../kit/src/scrollbars.css", import.meta.url), "utf8"),
};
/** A sheet's rules without its comments, which may name what is forbidden. */
const rules = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("a phone's layout", () => {
  for (const [name, css] of Object.entries(sheets)) {
    it(`${name} hangs no layout on a style() container query`, () => {
      // Safari before 18 and Firefox do not read one: the phone's whole layout fell back to a desk's cards.
      expect(rules(css)).not.toMatch(/@container[^{]*style\(/);
      expect(rules(css)).not.toMatch(/--flush\s*:/);
    });
  }

  it("is drawn from the root's mark under one width", () => {
    expect(rules(sheets["kit.css"])).toMatch(/@media \(max-width: 640px\) \{\s*:where\(\[data-phone\]\)/);
    expect(readFileSync(new URL("./App.tsx", import.meta.url), "utf8")).toMatch(/className="app" data-phone=""/);
  });

  it("hides a line of words by its mark alone, never by the slot it is in", () => {
    // A setting's description, a card's sub, a sheet's subtitle and a field's hint carry state, consent and what to type as often as
    // explanation: a rule that hid a slot hid those too. Only what is wrapped in the kit's Explain goes.
    const SLOT = /\.(?:setting-desc|settings-card-sub|sheet-sub|hint)(?![\w-])/;
    const hidden = Object.entries(sheets).flatMap(([name, css]) =>
      [...rules(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selector, body]) => /display:\s*none/.test(body!) && SLOT.test(selector!) && !selector!.includes(".kos-explain"))
        .map(([, selector]) => `${name}: ${selector!.trim()}`),
    );
    expect(hidden).toEqual([]);
  });

  it("nests no :has() in a :has(): a browser drops the whole rule, silently", () => {
    // The one-scroller rule for a page the window's height was written so, never applied, and its test passed without it.
    const nested = Object.entries(sheets).flatMap(([name, css]) => {
      const text = rules(css);
      const found: string[] = [];
      for (let at = text.indexOf(":has("); at >= 0; at = text.indexOf(":has(", at + 1)) {
        let depth = 1;
        let end = at + 5;
        for (; end < text.length && depth > 0; end++) depth += text[end] === "(" ? 1 : text[end] === ")" ? -1 : 0;
        if (text.slice(at + 5, end).includes(":has(")) found.push(`${name}: ${text.slice(at, end)}`);
      }
      return found;
    });
    expect(nested).toEqual([]);
  });

  it("leaves a swipe across to the root's rule in every scroller that contains its ends: one that kept it went Back in Chrome", () => {
    const rule = /html:root :is\(([^)]*)\) \{\s*overscroll-behavior-x: auto;/.exec(rules(sheets["touch.css"]));
    const named = rule![1]!.split(",").map((n) => n.trim());
    const kept = Object.values(sheets).flatMap((css) =>
      [...rules(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((m) => /overscroll-behavior(-x)?: contain/.test(m[2]!))
        .flatMap((m) => m[1]!.replace(/:(?:where|is)\(([^)]*)\)/g, "$1").split(",").map((one) => one.trim())),
    );
    expect(kept.length).toBeGreaterThan(20);
    // Named by the scroller itself: the last of the selector, or a class of it.
    expect(kept.filter((one) => !named.some((n) => one.endsWith(n) || one.split(/[\s>]+/).at(-1)!.split(/(?=\.)/).includes(n)))).toEqual([]);
  });

  it("puts no bare words beside an Explain: the phone's rule would hide them with it", () => {
    // `:only-child` does not count text, so "<Explain>…</Explain> 0 is off." would lose "0 is off." on a phone. Words that must
    // show sit in an element of their own beside the mark, or the line is not marked at all. Read across line breaks: JSX text on
    // the next line is a sibling all the same.
    const sources = (dir: URL): [string, string][] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? sources(new URL(`${e.name}/`, dir)) : /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [[e.name, readFileSync(new URL(e.name, dir), "utf8")] as [string, string]] : [],
      );
    const loose = [...sources(new URL("./", import.meta.url)), ...sources(new URL("../../kit/src/", import.meta.url))].flatMap(([name, text]) =>
      [...text.matchAll(/<\/Explain>\s*(?:\{" "\}\s*)?[A-Za-z0-9“"'{]|[A-Za-z0-9.”"'}]\s*(?:\{" "\}\s*)?<Explain[ >]/g)].map((m) => `${name}: ${m[0]}`),
    );
    expect(loose).toEqual([]);
  });

  it("keeps one gutter and the two surfaces' measures as tokens", () => {
    const phone = /@media \(max-width: 640px\) \{\s*:root \{([^}]*)\}/.exec(rules(sheets["styles.css"]))?.[1] ?? "";
    for (const token of ["--page-gutter: 1rem", "--sheet-x: 1rem", "--row-h: 64px", "--row-h-one: 52px", "--tile-pad: 14px", "--tile-gap: 12px", "--fill-inset: 8px"]) expect(phone).toContain(token);
  });
});
