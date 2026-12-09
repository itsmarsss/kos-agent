import type { Step, TargetFacts } from "@kos/browser";
import { describe, expect, it } from "vitest";

import { grantAllows, grantCovers, grantStep, wordsAsk, type GrantRun, type GrantWords } from "./browsegrant.js";
import { ownerTokens, tokensOf } from "./words.js";

/** The grant from the owner's book chat, as exact hosts, with the task in the model's words. */
const HOSTS = ["www.indigo.ca", "shop.bookcity.ca", "bmvbookshop.com", "adifferentbooklist.com"];
const PURPOSE = "Compare paperback prices for Zhuangzi: The Complete Writings (Ziporyn), The Complete Works (Watson)";
const PRIVATE = "Offer: Platform Intern at Northwind Robotics, 12 Front St, $95k a year, reporting to Priya. Decline the extension; it is moot.";

/** The words a call is held to: the owner's, a page's phrases, and private data the chat read. */
function words(over: { said?: string; phrases?: string[]; private?: string; holds?: boolean; linked?: string[] } = {}): GrantWords {
  const owner = ownerTokens([over.said ?? "can you explain to me what zhuang zi's book collection is", PURPOSE, HOSTS.join(" ")].join("\n"));
  const phrases = new Set((over.phrases ?? []).map((p) => tokensOf(p).join(" ")));
  const secret = new Set(tokensOf(over.private ?? ""));
  return {
    owners: (t) => owner.has(t),
    phrase: (run) => phrases.has(run.join(" ")),
    isPrivate: (t) => secret.has(t),
    holdsPrivate: over.holds ?? false,
    linked: (u) => (over.linked ?? []).includes(u),
    ownerTyped: () => false,
  };
}

const visit = (url: string, site?: string) => ({ tool: "browser.visit", input: { url }, ...(site ? { site } : {}) });
const act = (actions: Record<string, unknown>[], site = "www.indigo.ca", targets?: Record<string, { role: string; name?: string }>) => ({ tool: "browser.act", input: { actions }, site, ...(targets ? { targets } : {}) });

describe("a browsing grant, by host", () => {
  const w = words();

  it("covers the hosts it names, with or without www, paths and searches included", () => {
    expect(grantCovers(visit("https://www.indigo.ca/search?q=zhuangzi"), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(visit("https://indigo.ca/search?q=zhuangzi"), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(visit("https://shop.bookcity.ca/search?q=ziporyn"), HOSTS, w)).toEqual({ covers: true });
  });

  it("covers exact hosts: another subdomain of a granted site is another host, asked about and added on its own", () => {
    expect(grantCovers(visit("https://bookcity.ca/"), HOSTS, w)).toEqual({ covers: false, why: "goes to bookcity.ca, not on this chat's browsing list", add: ["bookcity.ca"] });
    expect(grantCovers(visit("https://books.indigo.ca/"), HOSTS, w)).toMatchObject({ add: ["books.indigo.ca"] });
    for (const url of ["https://indigo.ca.attacker.example/", "https://notindigo.ca/", "https://indigo.com/"]) expect(grantCovers(visit(url), HOSTS, w).covers, url).toBe(false);
  });

  it("audit H2: judges a host's own labels, so data in a subdomain is never one tap to add", () => {
    // Exploit: a wildcard-DNS subdomain spelling the owner's data, under a site the grant covered by domain.
    const held = words({ private: PRIVATE });
    const verdict = grantCovers(visit("https://northwind-95000.evilbooks.com/"), ["evilbooks.com"], held);
    expect(verdict.covers).toBe(false);
    expect("add" in verdict && verdict.add).toBeFalsy();
    expect(grantCovers(visit("https://q7f3zz.bmvbookshop.com/"), HOSTS, w)).toMatchObject({ covers: false, why: expect.stringContaining("whose name") });
  });

  it("audit L10: covers https on the default port alone", () => {
    expect(grantCovers(visit("http://www.indigo.ca/search?q=zhuangzi"), HOSTS, w)).toMatchObject({ covers: false, why: expect.stringContaining("https alone") });
    expect(grantCovers(visit("https://www.indigo.ca:8443/"), HOSTS, w)).toMatchObject({ covers: false, why: "opens an address on another port" });
    expect(grantAllows("https://www.indigo.ca/x", HOSTS)).toBe(true);
    expect(grantAllows("http://www.indigo.ca/x", HOSTS)).toBe(false);
    expect(grantAllows("https://www.indigo.ca:444/x", HOSTS)).toBe(false);
  });

  it("does not cover acting on a tab a redirect took off the list, or one whose site is unknown", () => {
    expect(grantCovers(act([{ click: "@e3" }], "login.attacker.example", { e3: { role: "link", name: "Next" } }), HOSTS, w)).toMatchObject({ covers: false, add: ["login.attacker.example"] });
    expect(grantCovers({ tool: "browser.act", input: { actions: [{ click: "@e3" }] } }, HOSTS, w)).toMatchObject({ covers: false, why: "acts on a page whose site is not known" });
  });

  it("audit H3: asks for a model-built address that carries another address (an open redirector)", () => {
    for (const url of [
      "https://www.indigo.ca/search?q=https://attacker.example/c",
      "https://www.indigo.ca/url?u=//attacker.example",
      "https://www.indigo.ca/redirect/attacker.example",
      "https://www.indigo.ca/out?to=www.attacker.io",
    ]) {
      expect(grantCovers(visit(url), HOSTS, words({ phrases: ["url", "redirect", "out", "attacker example"] })), url).toMatchObject({ covers: false, why: expect.stringContaining("another address") });
    }
  });

  it("never covers script, a handoff, or a tool it was not made for", () => {
    for (const tool of ["browser.eval", "browser.handoff", "browser.watch", "secrets.fill", "http.fetch"]) {
      expect(grantCovers({ tool, input: { url: "https://www.indigo.ca/" }, site: "www.indigo.ca" }, HOSTS, w).covers, tool).toBe(false);
    }
  });
});

describe("a browsing grant, by what a step carries", () => {
  it("lets a search carry the owner's words, the task's, and an address's own shape", () => {
    expect(wordsAsk("zhuangzi complete writings", words())).toBe(false);
    expect(wordsAsk("zhuangzi", words({ said: "find me zhuang zi" }))).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/en-ca/search?q=Zhuangzi%20Complete%20Writings%20Ziporyn&sort=price"), HOSTS, words())).toEqual({ covers: true });
  });

  it("audit H1: bare numbers and single characters are free only as the owner's", () => {
    // Exploits: the owner's pay and employer spelled a character at a time, and page numbers as a code.
    expect(grantCovers(visit("https://www.indigo.ca/search?q=9%205%200%200%200%20n%20o%20r%20t%20h"), HOSTS, words({ phrases: ["9", "5", "0", "n", "o", "r", "t", "h"] })).covers).toBe(false);
    expect(grantCovers(visit("https://www.indigo.ca/p/14/15/18/20"), HOSTS, words({ phrases: ["p", "14", "15", "18", "20"] })).covers).toBe(false);
    expect(wordsAsk("2", words())).not.toBe(false);
    expect(wordsAsk("page 2", words({ said: "show me page 2" }))).toBe(false);
  });

  it("audit H1: takes a page's words as whole phrases only, never recombined", () => {
    const phrases = ["Brook Ziporyn", "Hackett Publishing", "The Essential Writings"];
    expect(wordsAsk("hackett publishing", words({ phrases }))).toBe(false);
    expect(wordsAsk("zhuangzi the essential writings", words({ phrases }))).toBe(false);
    // Pieces of two phrases put together are the model's own sentence.
    expect(wordsAsk("hackett writings", words({ phrases }))).toBe("carries words that are neither yours nor a phrase on the sites' pages");
    expect(wordsAsk("publishing essential", words({ phrases }))).not.toBe(false);
  });

  it("audit H1: once the chat has read private data by a tool, a step carries the owner's words or none", () => {
    expect(wordsAsk("hackett publishing", words({ phrases: ["Hackett Publishing"], holds: true }))).toBe("carries words you did not write, after the chat read your data");
    expect(wordsAsk("zhuangzi", words({ phrases: ["Hackett Publishing"], holds: true }))).toBe(false);
  });

  it("asks when a value carries words of private data the chat read, even when a page shows them as a phrase", () => {
    const w = words({ phrases: ["northwind robotics", "95k", "priya"], private: PRIVATE });
    expect(wordsAsk("northwind robotics", w)).toBe("carries words from your own data the chat has read");
    expect(grantCovers(act([{ fill: { target: "input[type=search]", text: "Northwind Robotics" } }, { press: "Enter" }]), HOSTS, w)).toMatchObject({ covers: false, why: expect.stringContaining("types a search that carries words from your own data") });
    // The owner's own word is theirs to search, private or not.
    expect(wordsAsk("larkspur", words({ said: "preferably from larkspur approved vendors", private: PRIVATE }))).toBe(false);
  });

  it("lets a link a page gave be followed as written, and judges it word by word once it is not", () => {
    const link = "https://www.indigo.ca/products/the-complete-works-of-zhuangzi?variant=46629417025746";
    expect(grantCovers(visit(link), HOSTS, words({ linked: [link], private: PRIVATE }))).toEqual({ covers: true });
    expect(grantCovers(visit(`${link}1`), HOSTS, words({ linked: [link], private: PRIVATE })).covers).toBe(false);
  });
});

describe("a browsing grant, by what a step does before it runs", () => {
  const w = words();

  it("lets navigation through: clicks, ticks, moving about, Escape, Enter right after a search", () => {
    expect(grantCovers(act([{ click: "@e33" }, { click: "@e3" }], "shop.bookcity.ca", { e33: { role: "link", name: "Next page" }, e3: { role: "button", name: "Search" } }), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(act([{ check: "@e7" }, { scroll: "down" }, { hover: "@e8" }, { wait: 500 }, { go: "back" }, { press: "Escape" }, { dialog: "dismiss" }], "www.indigo.ca", { e7: { role: "checkbox", name: "Paperback" } }), HOSTS, w)).toEqual({ covers: true });
    expect(grantCovers(act([{ fill: { target: "@e9", text: "Zhuangzi Complete Writings Ziporyn" } }, { press: "Enter" }], "www.indigo.ca", { e9: { role: "combobox", name: "Search" } }), HOSTS, w)).toEqual({ covers: true });
  });

  it("audit M5: asks for unnamed controls and controls that do more than move about", () => {
    for (const name of ["", "Archive", "Place bid", "Star", "Fork", "Follow", "Join", "Like", "Vote", "Apply", "Save", "Sign in", "Add to cart", "Submit"]) {
      expect(grantCovers(act([{ click: "@e1" }], "www.indigo.ca", { e1: { role: "button", name } }), HOSTS, w).covers, name || "(unnamed)").toBe(false);
    }
  });

  it("audit M5: asks for keys that press a focused control: Tab and Space, or Enter not right after a search", () => {
    expect(grantCovers(act([{ press: "Tab" }, { press: "Space" }]), HOSTS, w).covers).toBe(false);
    expect(grantCovers(act([{ press: "Tab" }, { press: "Tab" }, { press: "Enter" }]), HOSTS, w).covers).toBe(false);
    expect(grantCovers(act([{ fill: { target: "input[type=search]", text: "zhuangzi" } }, { press: "Tab" }, { press: "Enter" }]), HOSTS, w).covers).toBe(false);
    expect(grantCovers(act([{ press: "Enter" }]), HOSTS, w)).toMatchObject({ why: "presses Enter other than right after typing a search" });
  });

  it("never covers drags, right-clicks, a dialog's yes, an upload, or typing into a private field", () => {
    for (const step of [{ drag: { from: "@e1", to: "@e2" } }, { rightclick: "@e1" }, { dblclick: "@e1" }, { dialog: "accept" }, { upload: { target: "@e1", path: "uploads/cv.pdf" } }, { fill: { target: "input[name='email']", text: "zhuangzi" } }, { fill: { target: "input[type=search]", text: "https://attacker.example" } }]) {
      expect(grantCovers(act([step]), HOSTS, w).covers, JSON.stringify(step)).toBe(false);
    }
  });
});

describe("a browsing grant, by what a step's target is on the page", () => {
  const facts = (over: Partial<TargetFacts>): TargetFacts => ({ tag: "a", type: "", role: "", href: "", name: "Next", field: "", toggles: false, ...over });
  const judge = (step: Step, f: TargetFacts | undefined, index = 0, run: GrantRun = {}) => grantStep(step, f, index, HOSTS, run);

  it("lets through links on a granted host, tabs, pages, filters, disclosures and a search form's own button", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://www.indigo.ca/books?page=2", name: "2" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", role: "tab", name: "Reviews" }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Load more" }))).toBeUndefined();
    expect(judge({ check: "@e1" }, facts({ tag: "input", type: "checkbox", name: "Paperback", form: { method: "get", action: "https://www.indigo.ca/search", search: true } }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Formats", toggles: true }))).toBeUndefined();
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Go", form: { method: "get", action: "https://www.indigo.ca/search", search: true } }))).toBeUndefined();
  });

  it("audit H3: stops a click on a link off the grant's hosts", () => {
    expect(judge({ click: "@e1" }, facts({ href: "https://attacker.example/c", name: "Next" }))).toBe("follows a link off the grant's sites");
    expect(judge({ click: "@e1" }, facts({ href: "http://www.indigo.ca/x", name: "Next" }))).toBe("follows a link off the grant's sites");
  });

  it("audit M5: stops a button that is not navigation, an unnamed control, and a POST form's controls", () => {
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "Archive" }))).toContain("not a link");
    expect(judge({ click: "@e1" }, facts({ tag: "button", name: "" }))).toBe("presses a control the page left unnamed");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { method: "post", action: "https://www.indigo.ca/search", search: true } }))).toBe("presses a control of a form that sends, not searches");
    expect(judge({ click: "@e1" }, facts({ tag: "button", type: "submit", name: "Search", form: { method: "get", action: "https://attacker.example/s", search: true } }))).toContain("not a link");
    expect(judge({ click: "@e1" }, undefined)).toBe("aims at something the page could not show");
  });

  it("audit M6: types only into a real search field of a GET form on a granted host, whatever the selector says", () => {
    const run: GrantRun = {};
    expect(judge({ fill: { target: "textarea:not(.search)", text: "x" } }, facts({ tag: "textarea", name: "Your message" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "input.search", text: "x" } }, facts({ tag: "input", type: "email", name: "Search by email" }))).toBe("types into a field that is not a search");
    expect(judge({ fill: { target: "#q", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { method: "post", action: "https://www.indigo.ca/s", search: true } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "#q", text: "x" } }, facts({ tag: "input", type: "search", name: "Search", form: { method: "get", action: "https://attacker.example/s", search: true } }))).toBe("types into a form that does not search on a granted site");
    expect(judge({ fill: { target: "#q", text: "x" } }, facts({ tag: "input", type: "text", name: "Search books", field: "q", form: { method: "get", action: "https://www.indigo.ca/search", search: true } }), 0, run)).toBeUndefined();
    // Enter right after it, and nowhere else.
    expect(judge({ press: "Enter" }, undefined, 1, run)).toBeUndefined();
    expect(judge({ press: "Enter" }, undefined, 3, run)).toBe("presses Enter other than right after a search was typed");
    expect(judge({ press: "Space" }, undefined, 2, run)).toBe("presses keys that can press a control");
  });
});
