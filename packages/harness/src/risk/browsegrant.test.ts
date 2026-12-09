import type { Step, TargetFacts } from "@kos/browser";
import { describe, expect, it } from "vitest";

import { grantAllows, grantCovers, grantStep, type GrantRun, type GrantScope } from "./browsegrant.js";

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
  const search = { method: "get", action: "https://www.indigo.ca/search", search: true };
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
    expect(judge({ select: { target: "@e1", values: ["price"] } }, facts({ tag: "select", name: "Sort", options: ["price"] }))).toBe("chooses in something that is not a search form's filter");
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
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { ...search, action: "https://attacker.example/s" } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "@e2", text: "x" } }, facts({ tag: "input", type: "text", name: "Search books", field: "q", form: search }), 0, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 1, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 3, run)).toBe("presses Enter other than right after a search was typed");
    expect(judge({ press: "Space" }, undefined, 2, run)).toBe("presses keys that can press a control");
  });
});
