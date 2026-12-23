import type { Step, TargetFacts } from "@kos/browser";
import { describe, expect, it } from "vitest";

import { grantAllows, grantChooses, grantCovers, grantStep, type GrantRun, type GrantScope } from "./browsegrant.js";

/** The grant from the owner's book chat: four exact hosts and the three titles as its searches. */
const HOSTS = ["www.indigo.ca", "shop.bookcity.ca", "bmvbookshop.com", "adifferentbooklist.com"];
const SEARCHES = ["Zhuangzi The Complete Writings", "The Complete Works of Zhuangzi", "Zhuangzi The Essential Writings"];
const scope: GrantScope = { hosts: HOSTS, searches: SEARCHES, knownHost: (h) => h === "typebooks.ca" };

const visit = (url: string | string[]) => ({ tool: "browser.visit", input: Array.isArray(url) ? { urls: url } : { url } });
const act = (actions: Record<string, unknown>[], site = "www.indigo.ca", targets?: Record<string, { role: string; name?: string }>) => ({ tool: "browser.act", input: { actions }, site, ...(targets ? { targets } : {}) });
const asks = (call: Parameters<typeof grantCovers>[0]): string => {
  const verdict = grantCovers(call, scope);
  return verdict.covers ? "" : verdict.why;
};

describe("a browsing grant, by what a step opens", () => {
  it("opens a granted host's front page, with or without www, each address a step", () => {
    expect(grantCovers(visit("https://www.indigo.ca/"), scope)).toEqual({ covers: true, input: { url: "https://www.indigo.ca/" }, steps: 1 });
    expect(grantCovers(visit("https://indigo.ca"), scope)).toMatchObject({ covers: true });
    expect(grantCovers(visit(["https://www.indigo.ca/", "https://shop.bookcity.ca/", "https://bmvbookshop.com/"]), scope)).toMatchObject({ covers: true, steps: 3 });
  });

  it("audits 1 to 3: opens no address the model built or copied, whatever it carries", () => {
    for (const url of [
      "https://www.indigo.ca/search?q=zhuangzi",
      "https://www.indigo.ca/search?q=!!!%20%3F%3F",
      "https://www.indigo.ca/%21%21%2E",
      "https://www.indigo.ca/search?q=a&q=b&q=c",
      "https://www.indigo.ca/search?q=ZhuangZi&q=zhuang%20zi",
      "https://www.indigo.ca/p/14/15/18/20",
      "https://www.indigo.ca/search?q=page%20sort%20filter%20view",
      "https://www.indigo.ca/products/zhuangzi-the-complete-writings?variant=47246342455506",
      "https://www.indigo.ca/#nine-five-zero",
      "https://www.indigo.ca/url?u=//attacker.example",
    ]) {
      expect(asks(visit(url)), url).toBe("opens an address KOS did not get from the page; under the grant a page's links are followed by clicking them");
    }
  });

  it("audit 3: a visit of several addresses is judged address by address, and one off the list holds them all", () => {
    expect(asks(visit(["https://www.indigo.ca/", "https://attacker.example/"]))).toBe("opens attacker.example, a host nobody here named");
    expect(asks(visit(["https://www.indigo.ca/", "https://www.indigo.ca/x?d=1"]))).toContain("KOS did not get from the page");
  });

  it("covers exact hosts; a front page of another host is one tap to add only when it was named or linked", () => {
    expect(grantCovers(visit("https://typebooks.ca/"), scope)).toEqual({ covers: false, why: "goes to typebooks.ca, not on this chat's browsing list", add: ["typebooks.ca"] });
    for (const url of ["https://books.indigo.ca/", "https://northwind-95000.evilbooks.com/", "https://indigo.ca.attacker.example/"]) expect(grantCovers(visit(url), scope), url).toMatchObject({ covers: false, why: expect.stringContaining("a host nobody here named") });
  });

  it("covers https on the default port alone", () => {
    expect(asks(visit("http://www.indigo.ca/"))).toContain("https alone");
    expect(asks(visit("https://www.indigo.ca:8443/"))).toBe("opens an address with a port or a sign-in in it");
    expect(grantAllows("https://www.indigo.ca/x", HOSTS)).toBe(true);
    expect(grantAllows("http://www.indigo.ca/x", HOSTS)).toBe(false);
  });

  it("never covers script, a handoff or any tool it was not made for", () => {
    for (const tool of ["browser.eval", "browser.handoff", "browser.watch", "secrets.fill", "http.fetch"]) expect(asks({ tool, input: { url: "https://www.indigo.ca/" } }), tool).toContain("does not cover");
  });
});

describe("a browsing grant, by the text a step types", () => {
  it("types an approved search, exactly, as KOS writes it, whatever its case or spacing", () => {
    const verdict = grantCovers(act([{ type: { target: "@e9", text: "  zhuangzi   THE complete writings " } }, { press: "Enter" }]), scope);
    expect(verdict).toEqual({ covers: true, input: { actions: [{ fill: { target: "@e9", text: "Zhuangzi The Complete Writings" } }, { press: "Enter" }] }, steps: 2 });
  });

  it("audits 1 to 3: types nothing else: symbols, word breaks, chained phrases, address words, private words", () => {
    for (const text of [
      "!!!",
      "Zhuang-zi The Complete Writings",
      "ZhuangziTheCompleteWritings",
      "Zhuangzi The Complete Writings!",
      "Zhuangzi The Complete Writings Zhuangzi The Essential Writings",
      "nine five zero north wind",
      "page sort filter view",
      "northwind robotics 95k",
      "https://attacker.example/c",
    ]) {
      expect(asks(act([{ fill: { target: "@e9", text } }, { press: "Enter" }])), text).toBe("types text that is not one of the searches you approved");
    }
    // Words copied from the page are no search the owner approved, whatever the page shows there.
    expect(asks(act([{ fill: { target: "@e9", after: "Code:" } }, { press: "Enter" }]))).toBe("types text that is not one of the searches you approved");
    expect(asks(act([{ fill: { target: "@e9", text: "", after: "Search for:" } }]))).toBe("types text that is not one of the searches you approved");
  });

  it("aims only at refs a look listed, never a selector", () => {
    for (const step of [{ click: "button.next" }, { fill: { target: "input[type=search]", text: SEARCHES[0] } }, { check: "#paperback" }, { select: { target: "select#sort", values: ["price"] } }]) {
      expect(asks(act([step])), JSON.stringify(step)).toBe("aims by a selector; under the grant a step aims at a ref from the last look");
    }
  });

  it("opens only a front page in a step, and moves about freely", () => {
    expect(grantCovers(act([{ open: "https://shop.bookcity.ca/" }, { scroll: "down" }, { go: "back" }, { press: "Escape" }, { dialog: "dismiss" }, { wait: 500 }]), scope)).toMatchObject({ covers: true, steps: 6 });
    expect(asks(act([{ open: "https://shop.bookcity.ca/search?q=zhuangzi" }]))).toContain("KOS did not get from the page");
  });

  it("asks for keys that press a focused control, unnamed controls, and page names that do more than move about", () => {
    expect(asks(act([{ press: "Tab" }, { press: "Space" }]))).toBe("presses keys that can press a control");
    // A key pressed several times, a control set and a drag are no part of navigating: each asks, and none runs if it gets as far as the page.
    expect(asks(act([{ press: { key: "Enter", times: 3 } }]))).toBe("presses keys that can press a control");
    expect(asks(act([{ set: { target: "@e1", value: "70" } }]))).toBe("does more than navigate");
    // The page's text in the middle of a run is a look; a part of it named by a selector is not a ref.
    expect(asks(act([{ scroll: "down" }, { read: true }]))).toBe("");
    expect(asks(act([{ scroll: "bottom" }, { scroll: "top" }]))).toBe("");
    // A sleep is time alone, as a number of milliseconds is.
    expect(asks(act([{ wait: { sleep: 500 } }]))).toBe("");
    expect(grantChooses("browser.act", { actions: [{ wait: 500 }, { wait: { sleep: 500 } }] })).toBe(false);
    expect(grantChooses("browser.act", { actions: [{ wait: { sleep: 500, text: "x" } }] })).toBe(true);
    expect(asks(act([{ read: "#account" }]))).toBe("reads by a selector; under the grant a step aims at a ref from the last look");
    expect(asks(act([{ drag: { from: "@e1", to: { target: "@e2", x: 0.8, y: 0.5 } } }]))).toBe("does more than navigate");
    expect(asks(act([{ press: "Enter" }]))).toBe("presses Enter other than right after typing a search");
    for (const name of ["", "Place bid", "Add to cart", "Sign in", "Follow", "Save"]) expect(asks(act([{ click: "@e1" }], "www.indigo.ca", { e1: { role: "button", name } })), name || "(unnamed)").not.toBe("");
  });

  it("never covers drags, right-clicks, a dialog's yes, uploads, or a step of two keys", () => {
    for (const step of [{ drag: { from: "@e1", to: "@e2" } }, { rightclick: "@e1" }, { dblclick: "@e1" }, { dialog: "accept" }, { upload: { target: "@e1", path: "uploads/cv.pdf" } }, { click: "@e1", press: "Enter" }]) {
      expect(asks(act([step])), JSON.stringify(step)).not.toBe("");
    }
  });

  it("does not cover acting on a tab off the grant's hosts", () => {
    expect(grantCovers(act([{ click: "@e3" }], "typebooks.ca"), scope)).toMatchObject({ covers: false, add: ["typebooks.ca"] });
    expect(asks(act([{ click: "@e3" }], "login.attacker.example"))).toBe("acts on login.attacker.example, a host nobody here named");
    expect(asks({ tool: "browser.act", input: { actions: [{ click: "@e3" }] } })).toBe("acts on a page whose site is not known");
  });
});

describe("a browsing grant, by what a step's target is on the page", () => {
  const search = { method: "get", action: "https://www.indigo.ca/search", search: true, filters: false, fields: 1 };
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "Next", field: "", toggles: false, frame: "https://www.indigo.ca/s", ...over });
  const judge = (step: Step, f: TargetFacts | undefined, index = 0, run: GrantRun = {}) => grantStep(step, f, index, HOSTS, run);

  it("lets through links on a granted host, tabs, pages, a search form's filters and its own button", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/books?page=2", name: "2" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", role: "tab", name: "Reviews" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Load more" }))).toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Paperback", form: search }))).toBeUndefined();
    expect(judge({ select: { target: "@e1", values: ["price"] } }, facts({ tag: "select", name: "Sort", form: search, options: ["relevance", "price"] }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Formats", toggles: true, form: search }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Go", form: search }))).toBeUndefined();
  });

  it("audit 3: chooses only one of a search form's own options", () => {
    expect(judge({ select: { target: "@e1", values: ["northwind"] } }, facts({ tag: "select", name: "Sort", form: search, options: ["relevance", "price"] }))).toBe("chooses something that is not one of the page's options");
    expect(judge({ select: { target: "@e1", values: ["price"] } }, facts({ tag: "select", name: "Sort", options: ["price"] }))).toBe("chooses in something that is not a search or filter form's");
  });

  it("audit M-2: never a standalone toggle or tick, a page-named action, or a frame off the grant", () => {
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Follow this author" }))).not.toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Remember me" }))).toBe("presses a toggle outside a search or filter form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Notifications", toggles: true }))).toBe("presses a toggle outside a search or filter form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", role: "switch", name: "Dark mode" }))).toBe("presses a toggle outside a search or filter form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Next", frame: "https://ads.example/frame" }))).toBe("aims at something in a frame off the grant's sites");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Add to cart" }))).toContain("the page calls “Add to cart”");
  });

  it("audit H3: stops a click on a link off the grant's hosts", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://attacker.example/c", name: "Next" }))).toBe("follows a link off the grant's sites");
    expect(judge({ click: "@e1" }, facts({ href: "http://www.indigo.ca/x", name: "Next" }))).toBe("follows a link off the grant's sites");
  });

  it("audit M5: stops a button that is not navigation, an unnamed control, and a POST form's controls", () => {
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Continue" }))).toContain("not a link");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "" }))).toBe("presses a control the page left unnamed");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { ...search, method: "post" } }))).toBe("presses a control of a form that is not a search or filter form on a granted site");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { ...search, action: "https://attacker.example/s" } }))).toContain("not a search or filter form");
    expect(judge({ click: "@e1" }, undefined)).toBe("aims at something the page could not show");
  });

  it("audit M6: types only into a real search field of a GET form on a granted host", () => {
    const run: GrantRun = {};
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "textarea", name: "Your message" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "email", name: "Search by email" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { ...search, method: "post" } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { ...search, action: "https://attacker.example/s" } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "text", name: "Search books", field: "q", form: search }), 0, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 1, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 3, run)).toBe("presses Enter other than right after a search was typed");
    expect(judge({ press: "Space" }, undefined, 2, run)).toBe("presses keys that can press a control");
    expect(judge({ press: { key: "Enter", times: 2 } }, undefined, 2, run)).toBe("presses keys that can press a control");
    expect(judge({ set: { target: "@e1", value: "70" } }, undefined, 2, run)).toBe("does more than navigate");
    expect(judge({ drag: { from: "@e1", to: "@e2" } }, undefined, 2, run)).toBe("does more than navigate");
  });
});

describe("a browsing grant, audit 4", () => {
  const search = { method: "get", action: "https://www.indigo.ca/search", search: true, filters: false, fields: 1 };
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "Next", field: "", toggles: false, frame: "https://www.indigo.ca/s", ...over });
  const judge = (step: Step, f: TargetFacts | undefined) => grantStep(step, f, 0, HOSTS, {});

  it("H: hovers and scrolls take refs, waits are a time or an approved search, a scope is refused", () => {
    expect(asks(act([{ hover: "input[name=q][value^='northwind']" }, { click: "@e20" }]))).toBe("hovers a selector; under the grant a step aims at a ref from the last look");
    expect(asks(act([{ scroll: "#northwind-95k" }]))).toContain("scrolls to a selector");
    expect(asks(act([{ wait: { text: "northwind robotics" } }]))).toContain("waits for words or a selector");
    expect(asks(act([{ wait: { selector: "#x" } }]))).toContain("waits for words or a selector");
    expect(asks(act([{ wait: { gone: "x" } }]))).toContain("waits for words or a selector");
    expect(grantCovers(act([{ hover: "@e4" }, { scroll: "@e5" }, { scroll: "down" }, { wait: 300 }, { wait: { text: "zhuangzi the complete writings" } }]), scope)).toMatchObject({ covers: true, input: { actions: [{ hover: "@e4" }, { scroll: "@e5" }, { scroll: "down" }, { wait: 300 }, { wait: { text: "Zhuangzi The Complete Writings" } }] } });
    expect(asks({ tool: "browser.visit", input: { url: "https://www.indigo.ca/", scope: "#northwind" } })).toBe("reads by a selector; under the grant a page is read whole");
  });

  it("refines deny words to buttons: a link's words are where it goes, a filter form's Apply and Remove search again", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/p/1", name: "Zhuangzi, paperback: Save 15%" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/recs", name: "You may also like" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Apply", form: search }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Remove filter", form: search }))).toBeUndefined();
    // Audit 6 L4: whole names only.
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Remove filter: Paperback", form: search }))).not.toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Remove from wishlist" }))).toContain("the page calls");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Save for later" }))).toContain("the page calls");
    expect(asks(act([{ click: "@e1" }], "www.indigo.ca", { e1: { role: "link", name: "Save 15% on Zhuangzi" } }))).toBe("");
    expect(asks(act([{ click: "@e1" }], "www.indigo.ca", { e1: { role: "button", name: "Apply" } }))).toBe("");
  });

  it("judges a field by what the page says it holds, its type or autocomplete, not its label", () => {
    const run: GrantRun = {};
    expect(grantStep({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search gift cards", form: search }), 0, HOSTS, run)).toBeUndefined();
    expect(grantStep({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "text", name: "Search hotels or account help", field: "q", form: search }), 0, HOSTS, run)).toBeUndefined();
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", autocomplete: "cc-number", form: search }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "text", name: "Search", autocomplete: "street-address" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "tel", name: "Search" }))).toBe("types into a field that is not a search");
  });

  it("allows a collection's filter-only GET form on a granted host", () => {
    const filters = { method: "get", action: "https://shop.bookcity.ca/collections/philosophy", search: false, filters: true, fields: 1 };
    const at = { frame: "https://shop.bookcity.ca/collections/philosophy" };
    expect(judge({ check: "@e1" }, facts({ ...at, tag: "input", type: "checkbox", name: "Paperback", form: filters }))).toBeUndefined();
    expect(judge({ select: { target: "@e1", values: ["price-ascending"] } }, facts({ ...at, tag: "select", name: "Sort by", form: filters, options: ["best-selling", "price-ascending"] }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ ...at, tag: "button", type: "submit", name: "Apply", form: filters }))).toBeUndefined();
  });
});

describe("a browsing grant on the stores' own markup (the facts page.chrome.test.ts reads from its fixtures)", () => {
  const at = "https://www.indigo.ca";
  const base = { role: "", href: "", field: "", toggles: false, frame: `${at}/fixtures` };
  const run: GrantRun = {};
  const step = (s: Step, f: Omit<TargetFacts, "role" | "href" | "field" | "toggles" | "frame">, index = 0) => grantStep(s, { ...base, ...f }, index, HOSTS, run);

  it("searches an Indigo-like header form, a Shopify search, and a formless search box, then submits by Enter or the form's button", () => {
    expect(step({ fill: { target: "@e1", text: SEARCHES[0]! } }, { tag: "input", type: "search", name: "Search books, toys and more", form: { method: "get", action: `${at}/search`, search: true, filters: false, fields: 1 } }, 0)).toBeUndefined();
    expect(step({ press: "Enter" }, { tag: "", type: "", name: "" }, 1)).toBeUndefined();
    expect(step({ click: "@e2" }, { tag: "button", type: "submit", name: "Search", form: { method: "get", action: `${at}/search`, search: true, filters: false, fields: 1 } })).toBeUndefined();
    expect(step({ fill: { target: "@e3", text: SEARCHES[1]! } }, { tag: "input", type: "search", name: "Search our store", form: { method: "get", action: `${at}/search`, search: true, filters: false, fields: 1 } })).toBeUndefined();
    expect(step({ fill: { target: "@e4", text: SEARCHES[2]! } }, { tag: "input", type: "text", name: "Search the catalogue" })).toBeUndefined();
  });

  it("filters a Shopify collection through its filter-only GET form", () => {
    const form = { method: "get", action: `${at}/collections/philosophy`, search: false, filters: true, fields: 1 };
    expect(step({ check: "@e5" }, { tag: "input", type: "checkbox", name: "Paperback", form })).toBeUndefined();
    expect(step({ select: { target: "@e6", values: ["price-ascending"] } }, { tag: "select", type: "", name: "Best selling Price, low to high", form, options: ["best-selling", "price-ascending"] })).toBeUndefined();
    expect(step({ click: "@e7" }, { tag: "button", type: "submit", name: "Apply", form })).toBeUndefined();
  });

  it("refuses a field whose form's default button sends elsewhere, and a card field labelled as a search", () => {
    expect(step({ fill: { target: "@e8", text: SEARCHES[0]! } }, { tag: "input", type: "search", name: "", form: { method: "post", action: "https://collect.example/c", search: true, filters: false, fields: 1 } })).toBe("types into a form that does not search on a granted site");
    expect(step({ fill: { target: "@e9", text: SEARCHES[0]! } }, { tag: "input", type: "text", name: "Search", autocomplete: "cc-number" })).toBe("types into a field that is not a search");
  });
});

describe("a browsing grant, audit 5", () => {
  const at = "https://www.indigo.ca";
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "button", type: "", role: "", href: "", name: "Go", field: "", toggles: false, frame: `${at}/account`, ...over });
  const judge = (step: Step, f: TargetFacts) => grantStep(step, f, 0, HOSTS, {});
  const app = { method: "", action: `${at}/account`, search: false, filters: false, fields: 1 };

  it("H2: a form with no method of its own, or posting back to its page, is a script's: its submits, ticks, switches and selects ask", () => {
    for (const name of ["Update profile", "Apply now", "Reset password", "Remove item", "Save"]) expect(judge({ click: "@e1" }, facts({ type: "submit", name, form: app })), name).not.toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Email me offers", form: app }))).not.toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ role: "switch", name: "Public profile", form: app }))).not.toBeUndefined();
    expect(judge({ select: { target: "@e1", values: ["ca"] } }, facts({ tag: "select", name: "Country", form: app, options: ["ca"] }))).not.toBeUndefined();
    // GET, but back to this very page and neither a search nor a filter form.
    expect(judge({ click: "@e1" }, facts({ type: "submit", name: "Go", form: { ...app, method: "get" } }))).not.toBeUndefined();
  });

  it("H2: FILTER_OK is whole names inside a read form, never a reset or an 'apply now'", () => {
    const filters = { method: "get", action: `${at}/collections/x`, search: false, filters: true, fields: 1 };
    expect(judge({ click: "@e1" }, facts({ type: "submit", name: "Apply filters", form: filters }))).toBeUndefined();
    for (const name of ["Reset", "Apply now", "Apply coupon"]) expect(judge({ click: "@e1" }, facts({ type: "submit", name, form: filters })), name).not.toBeUndefined();
  });

  it("M1: refuses links that act: a fragment or javascript: link, a scripted one, a state-changing path, a destructive name", () => {
    const link = (over: Partial<TargetFacts>) => facts({ tag: "a", href: `${at}/p/1`, name: "Zhuangzi", ...over });
    expect(judge({ click: "@e1" }, link({}))).toBeUndefined();
    expect(judge({ click: "@e1" }, link({ href: `${at}/account#`, name: "Delete", inPage: true }))).not.toBeUndefined();
    expect(judge({ click: "@e1" }, link({ name: "Remove", scripted: true }))).not.toBeUndefined();
    expect(judge({ click: "@e1" }, link({ href: `${at}/logout`, name: "Log out" }))).not.toBeUndefined();
    expect(judge({ click: "@e1" }, link({ href: `${at}/account/unsubscribe`, name: "Manage emails" }))).toContain("changes something");
    expect(judge({ click: "@e1" }, link({ href: `${at}/cart/add?id=4`, name: "Zhuangzi" }))).toContain("changes something");
    expect(judge({ click: "@e1" }, link({ href: `${at}/cart/change?line=1&quantity=0`, name: "x" }))).toContain("changes something");
  });

  it("M2: destructive words anywhere in a name, leading-only for the words that also start a link's text", () => {
    for (const name of ["Quick add to cart", "Zhuangzi: add to bag", "Click to delete", "Please unsubscribe me", "Account: log out", "1-click buy"]) expect(judge({ click: "@e1" }, facts({ tag: "a", href: `${at}/p/1`, name })), name).toContain("the page calls");
    expect(judge({ click: "@e1" }, facts({ tag: "a", href: `${at}/p/1`, name: "Save 15% today" }))).toBeUndefined();
  });

  it("M3: counts only steps the page sees, and calls a step choosing unless it is a look or time alone", () => {
    expect(grantChooses("browser.look", {})).toBe(false);
    expect(grantChooses("browser.tabs", {})).toBe(false);
    expect(grantChooses("browser.act", { actions: [{ wait: 500 }] })).toBe(false);
    for (const actions of [[{ scroll: "@e1" }], [{ hover: "@e2" }], [{ go: "back" }], [{ click: "@e3" }]]) expect(grantChooses("browser.act", { actions })).toBe(true);
    expect(grantChooses("browser.visit", { url: "https://www.indigo.ca/" })).toBe(true);
  });
});

describe("a browsing grant, audit 6", () => {
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "Next", field: "", toggles: false, frame: "https://www.indigo.ca/books", ...over });
  const judge = (step: Step, f: TargetFacts, index = 0, run: GrantRun = {}) => grantStep(step, f, index, HOSTS, run);

  it("M2: types an approved search, and presses Enter, in a script's search form whose one field is the search; its buttons still ask", () => {
    const cio = { method: "", action: "https://www.indigo.ca/books", search: true, filters: false, fields: 1 };
    const run: GrantRun = {};
    expect(judge({ fill: { target: "@e1", text: SEARCHES[0]! } }, facts({ tag: "input", type: "search", name: "Search", form: cio }), 0, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, facts({}), 1, run)).toBeUndefined();
    expect(judge({ click: "@e2" }, facts({ tag: "button", type: "submit", name: "Submit search", form: cio }))).not.toBeUndefined();
    // Another field beside it could carry something out with the search: asks.
    expect(judge({ fill: { target: "@e3", text: SEARCHES[0]! } }, facts({ tag: "input", type: "search", name: "Search", form: { ...cio, fields: 2 } }))).toBe("types into a form that does not search on a granted site");
    // A form that says post is a post, however few fields it has.
    expect(judge({ fill: { target: "@e3", text: SEARCHES[0]! } }, facts({ tag: "input", type: "search", name: "Search", form: { ...cio, method: "post" } }))).toBe("types into a form that does not search on a granted site");
  });

  it("L1: a search or filter form whose action changes something is no read form", () => {
    const form = { method: "get", action: "https://www.indigo.ca/cart/add", search: true, filters: false, fields: 1 };
    expect(judge({ fill: { target: "@e1", text: SEARCHES[0]! } }, facts({ tag: "input", type: "search", name: "Search", form }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "x", form: { ...form, action: "https://www.indigo.ca/account/delete-account", filters: true } }))).not.toBeUndefined();
  });

  it("L2: refuses more paths and queries that change something", () => {
    for (const href of ["/sign_out", "/users/logoff", "/account/delete-account", "/email/unsubscribe-all", "/wishlist/add?id=4", "/account?action=delete", "/x?do=logout", "/logout.php", "/cart/add.js"]) {
      expect(judge({ click: "@e1" }, facts({ href: `https://www.indigo.ca${href}`, name: "Go on" })), href).toContain("changes something");
    }
    for (const href of ["/books/logouts-and-logins-a-history", "/search?q=remove", "/item/deleted-scenes"]) expect(judge({ click: "@e1" }, facts({ href: `https://www.indigo.ca${href}`, name: "Go on" })), href).toBeUndefined();
  });

  it("L3: French words and paths that change something", () => {
    for (const name of ["Ajouter au panier", "Supprimer", "Retirer l'article", "Se déconnecter", "Déconnexion", "Payer", "Paiement sécurisé", "Commander", "S'abonner", "Se désabonner"]) {
      expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/p/1", name })), name).toContain("the page calls");
    }
    for (const href of ["/panier/ajouter?id=1", "/compte/supprimer", "/deconnexion", "/paiement"]) expect(judge({ click: "@e1" }, facts({ href: `https://www.indigo.ca${href}`, name: "Suite" })), href).toContain("changes something");
  });
});

describe("the book chat, judged on each store's own page facts (audit 6; the facts page.chrome.test.ts reads from its STORES fixture)", () => {
  const run: GrantRun = {};
  const at = (host: string, over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "", field: "", toggles: false, frame: `https://${host}/`, ...over });

  it.each([
    ["www.indigo.ca", { method: "", action: "https://www.indigo.ca/", search: true, filters: false, fields: 1 }],
    ["shop.bookcity.ca", undefined],
    ["bmvbookshop.com", undefined],
    ["adifferentbooklist.com", undefined],
  ] as const)("on %s: types each approved title, presses Enter, and opens a result by its link", (host, form) => {
    for (const [i, title] of SEARCHES.entries()) {
      expect(grantStep({ fill: { target: "@e1", text: title } }, at(host, { tag: "input", type: "search", name: "Search", ...(form ? { form } : {}) }), 0, HOSTS, run), title).toBeUndefined();
      expect(grantStep({ press: "Enter" }, undefined, 1, HOSTS, run)).toBeUndefined();
      expect(grantStep({ click: `@e${20 + i}` }, at(host, { href: `https://${host}/item/J0OvOi9bv7AbjEI4ARJFPg`, name: "Zhuangzi: The Complete Writings" }), 0, HOSTS, run)).toBeUndefined();
    }
  });
});

describe("a browsing grant, final check", () => {
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "input", type: "search", role: "", href: "", name: "Search", field: "", toggles: false, frame: "https://www.indigo.ca/books", ...over });
  const judge = (step: Step, f: TargetFacts) => grantStep(step, f, 0, HOSTS, {});
  const lone = (action: string) => ({ method: "", action, search: true, filters: false, fields: 1 });

  it("holds a method-less search form's action to the grant: off-grant or state-changing, it asks", () => {
    expect(judge({ fill: { target: "@e1", text: SEARCHES[0]! } }, facts({ form: lone("https://www.indigo.ca/books") }))).toBeUndefined();
    for (const action of ["https://collect.example/c", "https://www.indigo.ca/logout", "https://www.indigo.ca/cart/add", "http://www.indigo.ca/books"]) {
      expect(judge({ fill: { target: "@e1", text: SEARCHES[0]! } }, facts({ form: lone(action) })), action).toBe("types into a form that does not search on a granted site");
    }
  });

  it("refuses links whose query keys or camelCase actions change something", () => {
    const link = (href: string, name = "Hardcover") => judge({ click: "@e1" }, facts({ tag: "a", type: "", href: `https://www.indigo.ca${href}`, name }));
    for (const href of ["/cart/?remove_item=abc&_wpnonce=1", "/product/zhuangzi?add-to-cart=123", "/?add_to_cart=9", "/basket?empty-cart=1", "/list?action=deleteItem&id=3", "/x?do=logOut"]) {
      expect(link(href), href).toContain("changes something");
    }
    for (const href of ["/search?q=delete", "/item?sort=removedLast", "/list?action=view"]) expect(link(href), href).toBeUndefined();
  });
});
