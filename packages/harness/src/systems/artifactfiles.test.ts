import { describe, expect, it } from "vitest";

import { validateHtmlPage, type ArtifactKind } from "@kos/shared";

import {
  assemble,
  assemblyRefusal,
  changedPaths,
  csvTable,
  decompose,
  docParts,
  fileHashes,
  filesErrors,
  normalised,
  partWords,
  bookText,
  pathRefusal,
  withDocSections,
  type ArtifactFiles,
} from "./artifactfiles.js";

const DECK = `<!doctype html>
<html><head><style>.big { font-size: 9cqw }</style></head>
<body>
<main data-deck class="mine">
  <section class="title" id="Intro"><h1>Q3 review</h1><aside class="notes">Say hello.</aside></section>
  <!-- the numbers -->
  <section><h2>Revenue</h2><p class="big">$1.2M</p></section>
  <section class="closing"><h2>Thanks</h2></section>
</main>
<script>console.log("deck")</script>
</body></html>`;

const DOC = `<style>article { color: var(--text) }</style>
<article data-doc>
  <header><p class="kicker">Brief</p><h1>Garden plan</h1><p class="lede">What to plant.</p></header>
  <h2 id="Beds">Beds</h2>
  <p>Four beds, two in sun.</p>
  <h2>Water</h2>
  <p>Drip lines<span class="fn">From the shed.</span>.</p>
</article>`;

const SHEET = `<h1>Budget</h1>
<script type="application/json" data-sheet>{"sheets":[{"name":"Spend","columns":[{"label":"Item"},{"label":"Cost","type":"currency"}],"rows":[["Rent",1800],["Food","=B1/4"]]}]}</script>`;

describe("artifact paths", () => {
  it("takes each kind's own names and nothing else", () => {
    const ok: [ArtifactKind, string][] = [
      ["deck", "deck.json"],
      ["deck", "slides/intro.html"],
      ["deck", "deck.css"],
      ["doc", "sections/q3-plan.html"],
      ["sheet", "book.json"],
      ["page", "datasets/sales.csv"],
      ["page", "sources.json"],
      ["deck", "index.html"],
    ];
    for (const [kind, path] of ok) expect(pathRefusal(kind, path), path).toBeUndefined();
    const refused: [ArtifactKind, unknown][] = [
      ["deck", "../deck.json"],
      ["deck", "slides/../../x.html"],
      ["deck", "/etc/passwd"],
      ["deck", "slides\\intro.html"],
      ["deck", "slides/Intro.html"],
      ["deck", "slides/intro.js"],
      ["deck", "slides/a/b.html"],
      ["deck", "slides/.html"],
      ["deck", "slides/-x.html"],
      ["deck", "manifest.json"],
      ["deck", "book.json"],
      ["doc", "slides/x.html"],
      ["sheet", "sections/a.html"],
      ["page", "datasets/x.txt"],
      ["page", ".history/1.json"],
      ["page", ""],
      ["page", 7],
      ["deck", `slides/${"a".repeat(49)}.html`],
    ];
    for (const [kind, path] of refused) expect(pathRefusal(kind, path), String(path)).toBeDefined();
  });

  it("caps a file's size and the number of files", () => {
    expect(filesErrors("page", { "index.html": "x".repeat(400_001) }).join()).toMatch(/the most is 400000/);
    const many: ArtifactFiles = { "deck.json": "{}" };
    for (let i = 0; i < 200; i++) many[`slides/s${i}.html`] = "<section></section>";
    expect(filesErrors("deck", many).join()).toMatch(/at most 200 files/);
  });
});

describe("a deck as files", () => {
  const files: ArtifactFiles = {
    "deck.json": JSON.stringify({ slides: ["intro", "growth"], notes: { growth: "Up 12%.\nThank the team." } }),
    "slides/intro.html": '<section class="title"><h1>Q3</h1></section>',
    "slides/growth.html": "<section><h2>Growth</h2><p>12%</p></section>",
    "deck.css": ".title h1 { letter-spacing: 0 }",
  };

  it("assembles a deck the runtime reads, each slide anchored by its id, notes from deck.json", () => {
    expect(filesErrors("deck", files)).toEqual([]);
    expect(assemblyRefusal("deck", files)).toBeUndefined();
    const html = assemble("deck", files);
    expect(html).toBe(
      '<style>\n.title h1 { letter-spacing: 0 }\n</style>\n<main data-deck><section data-kos-part="intro" class="title"><h1>Q3</h1></section><section data-kos-part="growth"><h2>Growth</h2><p>12%</p><aside class="notes"><p>Up 12%.</p><p>Thank the team.</p></aside></section></main>',
    );
    expect(validateHtmlPage({ id: "q3", title: "Q3", kind: "deck", html })).toEqual([]);
  });

  it("escapes notes as text", () => {
    const html = assemble("deck", { ...files, "deck.json": JSON.stringify({ slides: ["intro", "growth"], notes: { intro: "<img src=x onerror=alert(1)>" } }) });
    expect(html).toContain("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  });

  it("refuses a deck whose order and slides disagree, or a slide that is not one section", () => {
    expect(filesErrors("deck", { ...files, "slides/extra.html": "<section></section>" }).join()).toMatch(/slides\/extra.html is not in deck.json.slides/);
    expect(filesErrors("deck", { ...files, "deck.json": '{"slides":["intro","growth","gone"]}' }).join()).toMatch(/gone.html is not there/);
    expect(filesErrors("deck", { ...files, "deck.json": '{"order":["intro"]}' }).join()).toMatch(/not order/);
    expect(filesErrors("deck", { ...files, "slides/intro.html": "<section>a</section><section>b</section>" }).join()).toMatch(/one <section>/);
    expect(filesErrors("deck", { ...files, "slides/intro.html": "<div>a</div>" }).join()).toMatch(/one <section>/);
    expect(filesErrors("deck", { ...files, "slides/intro.html": '<section data-kos-part="growth">a</section>' }).join()).toMatch(/data-kos-part is KOS's/);
    expect(filesErrors("deck", { ...files, "slides/growth.html": '<section><aside class="notes">x</aside></section>' }).join()).toMatch(/keep them in deck.json/);
    expect(filesErrors("deck", { ...files, "deck.css": "</style><script>x</script>" }).join()).toMatch(/no <\/style>/);
    expect(filesErrors("deck", { ...files, "index.html": "<main data-deck></main>" }).join()).toMatch(/without index.html/);
  });

  it("refuses a slide that closes the deck early or leaves an element open over the next", () => {
    expect(assemblyRefusal("deck", { ...files, "slides/intro.html": "<section>a</section></main><p>out</p>" })).toBeDefined();
    expect(assemblyRefusal("deck", { ...files, "slides/intro.html": "<section>a</section></main>" })).toMatch(/early/);
    expect(assemblyRefusal("deck", { ...files, "shell.html": "<main data-deck></main><!--kos:content-->" })).toMatch(/inside it/);
    expect(assemblyRefusal("deck", { ...files, "shell.html": "<div><!--kos:content--></div>" })).toMatch(/one <main data-deck>/);
  });
});

describe("one document as files and back", () => {
  it("splits a deck into its slides and shell, naming each by its title and moving its notes to deck.json", () => {
    const files = decompose("deck", DECK)!;
    expect(Object.keys(files).sort()).toEqual(["deck.json", "shell.html", "slides/intro.html", "slides/revenue.html", "slides/thanks.html"]);
    expect(JSON.parse(files["deck.json"]!)).toEqual({ slides: ["intro", "revenue", "thanks"], notes: { intro: "Say hello." } });
    expect(files["slides/intro.html"]).toBe('<section class="title" id="Intro"><h1>Q3 review</h1></section>\n  <!-- the numbers -->\n  ');
    // Byte for byte but the notes, which are drawn back in their slide.
    const withoutNotes = DECK.replace('<aside class="notes">Say hello.</aside>', "");
    expect(assemble("deck", files, { anchors: false })).toBe(withoutNotes);
    const drawn = assemble("deck", files);
    expect(drawn.replace(/ data-kos-part="[^"]*"/g, "")).toBe(DECK.replace('<aside class="notes">Say hello.</aside>', '<aside class="notes"><p>Say hello.</p></aside>'));
    expect([...drawn.matchAll(/data-kos-part="([^"]*)"/g)].map((m) => m[1])).toEqual(["intro", "revenue", "thanks"]);
  });

  it("moves notes only when they come back word for word: never words beside paragraphs, nor a line break", () => {
    const deck = (aside: string): string => `<main data-deck><section><h2>Plan</h2>${aside}</section></main>`;
    for (const aside of ['<aside class="notes">Lead in.<p>First.</p></aside>', '<aside class="notes">One<br>two</aside>', '<aside class="notes"><p>One<br>two</p></aside>']) {
      const files = decompose("deck", deck(aside))!;
      expect(JSON.parse(files["deck.json"]!), aside).toEqual({ slides: ["plan"] });
      expect(files["slides/plan.html"]).toContain(aside);
    }
    expect(JSON.parse(decompose("deck", deck('<aside class="notes"><p>Say <em>this</em>.</p></aside>'))!["deck.json"]!).notes).toEqual({ plan: "Say this." });
  });

  it("leaves notes that draw more than words in their slide, and numbers slides with no title", () => {
    const deck = '<main data-deck><section><p>a</p><aside class="notes"><ul><li>one</li></ul></aside></section><section><h2>Plan</h2>\n<aside class="notes"><p>First.</p><p>Then.</p></aside>\n</section></main>';
    const files = decompose("deck", deck)!;
    expect(JSON.parse(files["deck.json"]!)).toEqual({ slides: ["slide-1", "plan"], notes: { plan: "First.\nThen." } });
    expect(files["slides/slide-1.html"]).toContain("<ul><li>one</li></ul>");
    expect(files["slides/plan.html"]).toBe("<section><h2>Plan</h2>\n</section>");
  });

  it("splits a doc into its sections at each h2, byte for byte", () => {
    const files = decompose("doc", DOC)!;
    expect(JSON.parse(files["doc.json"]!)).toEqual({ sections: ["garden-plan", "beds", "water"] });
    expect(files["sections/beds.html"]).toBe('<h2 id="Beds">Beds</h2>\n  <p>Four beds, two in sun.</p>\n  ');
    expect(assemble("doc", files, { anchors: false })).toBe(DOC);
    expect(assemble("doc", files).replace(/ data-kos-part="[^"]*"/g, "")).toBe(DOC);
  });

  it("keeps a sheet's workbook as book.json, byte for byte", () => {
    const files = decompose("sheet", SHEET)!;
    expect(JSON.parse(files["book.json"]!).sheets[0].name).toBe("Spend");
    expect(assemble("sheet", files)).toBe(SHEET);
  });

  it("leaves as one document what cannot be split without changing it", () => {
    expect(decompose("page", "<h1>x</h1>")).toBeUndefined();
    expect(decompose("deck", "<main data-deck><section>a</section><div>between</div></main>")).toBeUndefined();
    expect(decompose("deck", "<main data-deck><section>a</section>loose words</main>")).toBeUndefined();
    expect(decompose("deck", "<main data-deck><section>a</main>")).toBeUndefined();
    expect(decompose("deck", "<main data-deck><section>a</section></main><main data-deck></main>")).toBeUndefined();
    expect(decompose("sheet", `<script type="application/json" data-sheet>{"sheets":[{"name":"a<b","columns":[{"label":"x"}],"rows":[]}]}</script>`)).toBeUndefined();
    expect(decompose("doc", "<p>no article</p>")).toBeUndefined();
    expect(decompose("doc", "<article data-doc><!--kos:content--></article>")).toBeUndefined();
  });
});

describe("the owner's doc edit", () => {
  const files = decompose("doc", DOC)!;

  it("splits by the sections' anchors, keeps unchanged sections as written, and takes the anchors off", () => {
    const drawn = assemble("doc", files);
    const inner = /<article data-doc>([\s\S]*)<\/article>/.exec(drawn)![1]!;
    const edited = inner.replace("Four beds", "Five beds");
    const next = withDocSections(files, edited);
    expect(changedPaths(files, next)).toEqual(["sections/beds.html"]);
    expect(next["sections/beds.html"]).toContain("Five beds");
    expect(next["sections/beds.html"]).not.toContain("data-kos-part");
  });

  it("names a new heading's section from its words, and keeps the ids of the rest when one is renamed", () => {
    const { parts } = docParts('<h2 data-kos-part="beds">Raised beds</h2><p>x</p><h2>Compost</h2><p>y</p><h2 data-kos-part="beds">Dup</h2>');
    expect(parts.map((p) => p.id)).toEqual(["beds", "compost", "dup"]);
    expect(parts[0]!.html).toBe("<h2>Raised beds</h2><p>x</p>");
  });
});

describe("what KOS keeps", () => {
  it("gives a sheet's tabs ids, keeping those it has", () => {
    const book = { sheets: [{ name: "Spend", columns: [{ label: "x" }], rows: [] }, { id: "spend", name: "Spend 2", columns: [{ label: "x" }], rows: [] }] };
    const out = JSON.parse(normalised("sheet", { "book.json": JSON.stringify(book) })["book.json"]!) as { sheets: { id: string }[] };
    expect(out.sheets.map((t: { id: string }) => t.id)).toEqual(["spend-2", "spend"]);
  });

  it("writes a workbook so that one cell's change is one line's", () => {
    const book = { sheets: [{ id: "spend", name: "Spend", columns: [{ label: "Item" }, { label: "Cost", type: "currency" }], rows: [["Rent", 1800], ["Food", 400]] }] };
    const before = bookText(book).split("\n");
    book.sheets[0]!.rows[1]![1] = 450;
    const after = bookText(book).split("\n");
    expect(after.length).toBe(before.length);
    expect(after.filter((line, i) => line !== before[i])).toEqual(['        ["Food",450]']);
    expect(JSON.parse(bookText(book))).toEqual(book);
    expect(normalised("sheet", { "book.json": JSON.stringify(book) })["book.json"]).toBe(bookText(book));
  });

  it("names what a version changed in words", () => {
    const before = { "deck.json": '{"slides":["a","b"]}', "slides/a.html": "<section>a</section>", "slides/b.html": "<section>b</section>" };
    const after = { ...before, "deck.json": '{"slides":["a","b"],"notes":{"b":"x"}}', "slides/b.html": "<section>B</section>" };
    expect(partWords(["deck.json", "slides/b.html"], before, after)).toEqual(["Notes", "Slide 2"]);
    const doc = { "sections/bg.html": "<h2>Background</h2><p>x</p>" };
    expect(partWords(["sections/bg.html", "doc.css"], {}, doc)).toEqual(["Background", "Style"]);
    const book = (food: number): string => JSON.stringify({ sheets: [{ id: "b", name: "Budget", columns: [{ label: "x" }], rows: [[food]] }] });
    expect(partWords(["book.json"], { "book.json": book(1) }, { "book.json": book(2) })).toEqual(["Tab Budget"]);
  });

  it("refuses a workbook with a bad tab id", () => {
    const book = { sheets: [{ id: "A B", name: "x", columns: [{ label: "x" }], rows: [] }] };
    expect(filesErrors("sheet", { "book.json": JSON.stringify(book) }).join()).toMatch(/id is lower-case/);
  });

  it("hashes files and names what changed", () => {
    expect(Object.keys(fileHashes({ b: "1", a: "2" }))).toEqual(["a", "b"]);
    expect(changedPaths({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" })).toEqual(["b", "c"]);
  });
});

describe("a page with data", () => {
  it("puts its datasets and sources first, as JSON its code reads", () => {
    const files = {
      "index.html": "<!doctype html><html><head><title>x</title></head><body><h1>Sales</h1></body></html>",
      "datasets/sales.csv": 'month,total\r\nJan,"1,200"\r\nFeb,"say ""hi"""\r\n',
      "datasets/goals.json": '{"q3": "</script><script>alert(1)</script>"}',
      "sources.json": '{"sales":{"from":"the shop export"}}',
    };
    expect(filesErrors("page", files)).toEqual([]);
    const html = assemble("page", files);
    expect(html.startsWith('<!doctype html><html><head><script type="application/json" data-kos-dataset="goals">')).toBe(true);
    expect(html).toContain('{"q3": "\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"}');
    expect(html).toContain('data-kos-dataset="sales">{"columns":["month","total"],"rows":[["Jan","1,200"],["Feb","say \\"hi\\""]]}');
    expect(html).toContain("data-kos-sources>");
    expect(filesErrors("page", { ...files, "sources.json": '{"other":{"from":"x"}}' }).join()).toMatch(/sources.json/);
    expect(filesErrors("page", { ...files, "datasets/sales.json": "[]" }).join()).toMatch(/two datasets/);
  });

  it("reads a CSV", () => {
    expect(csvTable("\uFEFFa,b\n1,2\n3,")).toEqual({ columns: ["a", "b"], rows: [["1", "2"], ["3", ""]] });
  });
});
