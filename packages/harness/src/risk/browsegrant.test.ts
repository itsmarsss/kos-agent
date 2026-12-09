import type { Step, TargetFacts } from "@kos/browser";
import { describe, expect, it } from "vitest";

import { grantAllows, grantCovers, grantStep, inRun, runIndex, valueAsks, type GrantRun, type GrantWords } from "./browsegrant.js";
import { tokensOf } from "./words.js";

/** The grant from the owner's book chat, as exact hosts, with the task in the model's words. */
const HOSTS = ["www.indigo.ca", "shop.bookcity.ca", "bmvbookshop.com", "adifferentbooklist.com"];
const PURPOSE = "Compare paperback prices for Zhuangzi: The Complete Writings (Ziporyn), The Complete Works (Watson)";
const PRIVATE = "Offer: Platform Intern at Northwind Robotics, 12 Front St, $95k a year, reporting to Priya. Decline the extension; it is moot.";
const SAID = ["can you explain to me what zhuang zi's book collection is", "find all 3 books on indigo"];

/** The words a call is held to: the owner's messages, the purpose, each host's phrases, and private data the chat read. */
function words(over: { said?: string[]; phrases?: Record<string, string[]>; segments?: Record<string, string[]>; private?: string; holds?: boolean; linked?: string[]; hosts?: string[] } = {}): GrantWords {
  const messages = (over.said ?? SAID).map((m) => runIndex(tokensOf(m)));
  const purpose = runIndex(tokensOf(PURPOSE));
  const phrases = new Map(Object.entries(over.phrases ?? {}).map(([h, list]) => [h.replace(/^www\./, ""), new Set(list.map((p) => tokensOf(p).join(" ")))]));
  const secret = new Set(tokensOf(over.private ?? ""));
  return {
    ownerRun: (t) => messages.some((m) => inRun(m, t)),
    purposeRun: (t) => inRun(purpose, t),
    phrase: (host, t) => phrases.get(host.replace(/^www\./, ""))?.has(t.join(" ")) === true,
    segment: (host, text) => (over.segments ?? STRUCTURE)[host]?.includes(text) === true,
    isPrivate: (t) => secret.has(t),
    holdsPrivate: over.holds ?? false,
    knownHost: (h) => (over.hosts ?? []).includes(h),
    linked: (u) => (over.linked ?? []).includes(u),
    ownerTyped: () => false,
  };
}

const visit = (url: string, site?: string) => ({ tool: "browser.visit", input: { url }, ...(site ? { site } : {}) });
const act = (actions: Record<string, unknown>[], site = "www.indigo.ca", targets?: Record<string, { role: string; name?: string }>) => ({ tool: "browser.act", input: { actions }, site, ...(targets ? { targets } : {}) });
const INDIGO = { "www.indigo.ca": ["Brook Ziporyn", "Hackett Publishing", "The Essential Writings"] };
/** The site's own structure, as its links gave it. */
const STRUCTURE: Record<string, string[]> = { "www.indigo.ca": ["search", "products", "en-ca", "q", "page"], "indigo.ca": ["search"] };

describe("a browsing grant, by host", () => {
  const w = words({ phrases: INDIGO, hosts: ["books.indigo.ca", "typebooks.ca"] });

  it("covers the hosts it names, with or without www, on paths their own links gave", () => {
    expect(grantCovers(visit("https://www.indigo.ca/search?q=zhuangzi"), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(visit("https://indigo.ca/search?q=zhuangzi"), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(visit("https://www.indigo.ca/"), HOSTS, w)).toEqual({ covers: true });
  });

  it("covers exact hosts: another subdomain is another host, one tap to add when it was named", () => {
    expect(grantCovers(visit("https://books.indigo.ca/"), HOSTS, w)).toEqual({ covers: false, why: "goes to books.indigo.ca, not on this chat's browsing list", add: ["books.indigo.ca"] });
    for (const url of ["https://indigo.ca.attacker.example/", "https://notindigo.ca/", "https://indigo.com/"]) expect(grantCovers(visit(url), HOSTS, w).covers, url).toBe(false);
  });

  it("audit H2 and L-3: never offers a one-tap add for a host nobody named, its site's own label included", () => {
    const verdict = grantCovers(visit("https://northwind-95000.evilbooks.com/"), ["evilbooks.com"], words({ private: PRIVATE }));
    expect(verdict).toEqual({ covers: false, why: "opens northwind-95000.evilbooks.com, a host nobody here named" });
    // A registrable label is a name the model chose too: n0rthw1nd95k.com is no add.
    expect(grantCovers(visit("https://n0rthw1nd95k.com/"), HOSTS, w)).toEqual({ covers: false, why: "opens n0rthw1nd95k.com, a host nobody here named" });
  });

  it("audit L10: covers https on the default port alone", () => {
    expect(grantCovers(visit("http://www.indigo.ca/search?q=zhuangzi"), HOSTS, w)).toMatchObject({ covers: false, why: expect.stringContaining("https alone") });
    expect(grantCovers(visit("https://www.indigo.ca:8443/"), HOSTS, w)).toMatchObject({ covers: false, why: "opens an address on another port" });
    expect(grantAllows("https://www.indigo.ca/x", HOSTS)).toBe(true);
    expect(grantAllows("http://www.indigo.ca/x", HOSTS)).toBe(false);
  });

  it("does not cover acting on a tab a redirect took off the list, or one whose site is unknown", () => {
    expect(grantCovers(act([{ click: "@e3" }], "login.attacker.example", { e3: { role: "link", name: "Next" } }), HOSTS, w)).toMatchObject({ covers: false, add: ["login.attacker.example"] });
    expect(grantCovers({ tool: "browser.act", input: { actions: [{ click: "@e3" }] } }, HOSTS, w)).toMatchObject({ covers: false, why: "acts on a page whose site is not known" });
  });

  it("audit H3: asks for a model-built address that carries another address", () => {
    for (const url of ["https://www.indigo.ca/search?q=https://attacker.example/c", "https://www.indigo.ca/url?u=//attacker.example", "https://www.indigo.ca/redirect/attacker.example", "https://www.indigo.ca/out?to=www.attacker.io"]) {
      expect(grantCovers(visit(url), HOSTS, w), url).toMatchObject({ covers: false, why: expect.stringContaining("another address") });
    }
  });

  it("never covers script, a handoff, or a tool it was not made for", () => {
    for (const tool of ["browser.eval", "browser.handoff", "browser.watch", "secrets.fill", "http.fetch"]) expect(grantCovers({ tool, input: { url: "https://www.indigo.ca/" }, site: "www.indigo.ca" }, HOSTS, w).covers, tool).toBe(false);
  });
});

describe("a browsing grant, by the shape of what a step carries", () => {
  it("takes a value that is one run of one owner message, one run of the purpose, or one whole phrase of that host", () => {
    const w = words({ phrases: INDIGO });
    expect(valueAsks("zhuangzi", "www.indigo.ca", w)).toBe(false);
    expect(valueAsks("The Complete Writings Ziporyn", "www.indigo.ca", w)).toBe(false);
    expect(valueAsks("Hackett Publishing", "www.indigo.ca", w)).toBe(false);
    expect(valueAsks("book collection", "www.indigo.ca", w)).toBe(false);
  });

  it("audit H-A: never puts two runs together, nor reorders the owner's words", () => {
    const w = words({ phrases: { "www.indigo.ca": ["nine", "five", "zero", "north", "wind", "Hackett Publishing", "Brook Ziporyn"] } });
    // One-word page phrases strung into a sentence spell anything.
    expect(valueAsks("nine five zero north wind", "www.indigo.ca", w)).not.toBe(false);
    expect(valueAsks("hackett publishing brook ziporyn", "www.indigo.ca", w)).not.toBe(false);
    // The owner's words reordered, or across two messages, are the model's sentence.
    expect(valueAsks("collection book", "www.indigo.ca", w)).not.toBe(false);
    expect(valueAsks("collection is find", "www.indigo.ca", w)).not.toBe(false);
    // An owner's run and a purpose run together are two runs.
    expect(valueAsks("zhuangzi paperback prices", "www.indigo.ca", w)).not.toBe(false);
  });

  it("audit H-A: address words are query keys and fixed sort values, never free values; numbers come by links", () => {
    const w = words({ phrases: INDIGO });
    expect(grantCovers(visit("https://www.indigo.ca/search?q=zhuangzi&sort=price_asc"), HOSTS, w)).toEqual({ covers: true });
    // A hex alphabet of address words, as values or path segments, asks.
    expect(grantCovers(visit("https://www.indigo.ca/search?q=page%20sort%20filter%20view"), HOSTS, w).covers).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/search/catalog/books/format"), HOSTS, w).covers).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/search?q=zhuangzi&page=7"), HOSTS, w).covers).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/search?q=zhuangzi&x9=1"), HOSTS, w)).toMatchObject({ why: expect.stringContaining("a query key nobody gave") });
    // A page's own link, followed as written, pages on.
    const next = "https://www.indigo.ca/search?q=zhuangzi&page=7";
    expect(grantCovers(visit(next), HOSTS, words({ phrases: INDIGO, linked: [next] }))).toEqual({ covers: true });
  });

  it("audit H-B: a phrase goes back only to the host that showed it", () => {
    const w = words({ phrases: { "shop.bookcity.ca": ["Order history for Kenny Wu, 12 Front St"], "www.indigo.ca": ["search"] } });
    expect(valueAsks("Order history for Kenny Wu, 12 Front St", "shop.bookcity.ca", w)).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/search?q=Order%20history%20for%20Kenny%20Wu%2C%2012%20Front%20St"), HOSTS, w).covers).toBe(false);
  });

  it("audit M-3: private data outranks the owner's words; the purpose, which the owner read on the card, stands", () => {
    const w = words({ said: ["my offer is from northwind robotics", "find zhuang zi books"], private: PRIVATE });
    expect(valueAsks("northwind robotics", "www.indigo.ca", w)).toBe("carries words from your own data the chat has read");
    expect(valueAsks("zhuangzi", "www.indigo.ca", w)).toBe(false);
    expect(valueAsks("The Complete Writings", "www.indigo.ca", words({ private: "my reading list: The Complete Writings" }))).toBe(false);
  });

  it("audit H1: once a tool has read private data, no page phrase is carried; bare numbers and single letters never are", () => {
    expect(valueAsks("Hackett Publishing", "www.indigo.ca", words({ phrases: INDIGO, holds: true }))).toBe("carries words you did not write, after the chat read your data");
    expect(valueAsks("zhuangzi", "www.indigo.ca", words({ phrases: INDIGO, holds: true }))).toBe(false);
    expect(valueAsks("9", "www.indigo.ca", words({ phrases: { "www.indigo.ca": ["9"] } }))).not.toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/search?q=9%205%200%200%200%20n%20o%20r%20t%20h"), HOSTS, words({ phrases: INDIGO })).covers).toBe(false);
  });

  it("lets a link a page gave be followed as written, and judges it once it is not", () => {
    const link = "https://www.indigo.ca/products/the-complete-works-of-zhuangzi?variant=46629417025746";
    expect(grantCovers(visit(link), HOSTS, words({ linked: [link], private: PRIVATE }))).toEqual({ covers: true });
    expect(grantCovers(visit(`${link}1`), HOSTS, words({ linked: [link], private: PRIVATE })).covers).toBe(false);
  });
});

describe("a browsing grant, by what a step does before it runs", () => {
  const w = words({ phrases: INDIGO });

  it("lets navigation through by refs: clicks, ticks, moving about, Escape, Enter right after a search", () => {
    expect(grantCovers(act([{ click: "@e33" }, { click: "@e3" }], "shop.bookcity.ca", { e33: { role: "link", name: "Next page" }, e3: { role: "button", name: "Search" } }), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(act([{ check: "@e7" }, { scroll: "down" }, { hover: "@e8" }, { wait: 500 }, { go: "back" }, { press: "Escape" }, { dialog: "dismiss" }], "www.indigo.ca", { e7: { role: "checkbox", name: "Paperback" } }), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(act([{ fill: { target: "@e9", text: "Zhuangzi Complete Writings Ziporyn" } }, { press: "Enter" }], "www.indigo.ca", { e9: { role: "combobox", name: "Search" } }), HOSTS, words({ said: ["Zhuangzi Complete Writings Ziporyn"] }))).toEqual({ covers: true });
  });

  it("audit M-2: aims only at refs a look listed, never a selector", () => {
    for (const step of [{ click: "button.next" }, { fill: { target: "input[type=search]", text: "zhuangzi" } }, { check: "#paperback" }, { select: { target: "select#sort", values: ["price"] } }]) {
      expect(grantCovers(act([step]), HOSTS, w), JSON.stringify(step)).toMatchObject({ covers: false, why: "aims by a selector; under the grant a step aims at a ref from the last look" });
    }
  });

  it("audit M5: asks for unnamed controls and controls that do more than move about", () => {
    for (const name of ["", "Archive", "Place bid", "Star", "Fork", "Follow", "Join", "Like", "Vote", "Apply", "Save", "Sign in", "Add to cart", "Submit"]) {
      expect(grantCovers(act([{ click: "@e1" }], "www.indigo.ca", { e1: { role: "button", name } }), HOSTS, w).covers, name || "(unnamed)").toBe(false);
    }
  });

  it("audit M5: asks for keys that press a focused control", () => {
    expect(grantCovers(act([{ press: "Tab" }, { press: "Space" }]), HOSTS, w).covers).toBe(false);
    expect(grantCovers(act([{ press: "Tab" }, { press: "Tab" }, { press: "Enter" }]), HOSTS, w).covers).toBe(false);
    expect(grantCovers(act([{ press: "Enter" }]), HOSTS, w)).toMatchObject({ why: "presses Enter other than right after typing a search" });
  });

  it("never covers drags, right-clicks, a dialog's yes, an upload, or typing an address", () => {
    for (const step of [{ drag: { from: "@e1", to: "@e2" } }, { rightclick: "@e1" }, { dblclick: "@e1" }, { dialog: "accept" }, { upload: { target: "@e1", path: "uploads/cv.pdf" } }, { fill: { target: "@e4", text: "https://attacker.example" } }]) {
      expect(grantCovers(act([step]), HOSTS, w).covers, JSON.stringify(step)).toBe(false);
    }
  });
});

describe("a browsing grant, by what a step's target is on the page", () => {
  const search = { method: "get", action: "https://www.indigo.ca/search", search: true };
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "Next", field: "", toggles: false, frame: "https://www.indigo.ca/s", ...over });
  const judge = (step: Step, f: TargetFacts | undefined, index = 0, run: GrantRun = {}) => grantStep(step, f, index, HOSTS, run);

  it("lets through links on a granted host, tabs, pages, a search form's filters and its own button", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/books?page=2", name: "2" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", role: "tab", name: "Reviews" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Load more" }))).toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Paperback", form: search }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Formats", toggles: true, form: search }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Go", form: search }))).toBeUndefined();
  });

  it("audit M-2: never a standalone toggle or tick, a page-named action, or a frame off the grant", () => {
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Follow this author" }))).not.toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Remember me" }))).toBe("presses a toggle outside a search form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Notifications", toggles: true }))).toBe("presses a toggle outside a search form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", role: "switch", name: "Dark mode" }))).toBe("presses a toggle outside a search form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Next", frame: "https://ads.example/frame" }))).toBe("aims at something in a frame off the grant's sites");
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/cart/add?id=4", name: "Add to cart" }))).toContain("the page calls “Add to cart”");
  });

  it("audit H3: stops a click on a link off the grant's hosts", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://attacker.example/c", name: "Next" }))).toBe("follows a link off the grant's sites");
    expect(judge({ click: "@e1" }, facts({ href: "http://www.indigo.ca/x", name: "Next" }))).toBe("follows a link off the grant's sites");
  });

  it("audit M5: stops a button that is not navigation, an unnamed control, and a POST form's controls", () => {
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Continue" }))).toContain("not a link");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "" }))).toBe("presses a control the page left unnamed");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { ...search, method: "post" } }))).toBe("presses a control of a form that sends, not searches");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { ...search, action: "https://attacker.example/s" } }))).toContain("not a link");
    expect(judge({ click: "@e1" }, undefined)).toBe("aims at something the page could not show");
  });

  it("audit M6: types only into a real search field of a GET form on a granted host", () => {
    const run: GrantRun = {};
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "textarea", name: "Your message" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "email", name: "Search by email" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { ...search, method: "post" } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "text", name: "Search books", field: "q", form: search }), 0, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 1, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 3, run)).toBe("presses Enter other than right after a search was typed");
    expect(judge({ press: "Space" }, undefined, 2, run)).toBe("presses keys that can press a control");
  });
});
