import { describe, expect, it } from "vitest";

import { askView } from "./ask.js";
import { approvedSearch, BROWSE_GRANT_TOOL, GRANT_COVERS, GRANT_NEVER, grantMinutes, grantSearch, grantSite, onGrantSite } from "./browsegrant.js";

describe("a browsing grant's sites", () => {
  it("names each host exactly, from a host or an address (audit H2, M8)", () => {
    expect(grantSite("www.indigo.ca")).toEqual({ site: "www.indigo.ca" });
    expect(grantSite("https://shop.bookcity.ca/search?q=x")).toEqual({ site: "shop.bookcity.ca" });
    expect(grantSite("Books.Example.co.uk")).toEqual({ site: "books.example.co.uk" });
    expect(grantSite("alice.github.io")).toEqual({ site: "alice.github.io" });
  });

  it("keeps books and research sites, which name no account place (audit 4's false refusals)", () => {
    for (const raw of [
      "www.indigo.ca", "shop.bookcity.ca", "www.google.com", "en.wikipedia.org", "www.reddit.com",
      "plato.stanford.edu", "iep.utm.edu", "www.press.uchicago.edu", "library.utoronto.ca", "id.wikipedia.org", "id.loc.gov", "learn.microsoft.com", "data.worldbank.org", "bankstreetbooks.com",
    ]) {
      expect("site" in grantSite(raw), raw).toBe(true);
    }
  });

  it("refuses a host where the owner signs in, reads mail or pays (audit M7)", () => {
    for (const raw of [
      "mail.google.com", "accounts.google.com", "myaccount.google.com", "login.microsoftonline.com", "console.aws.amazon.com", "outlook.live.com", "www.paypal.com", "checkout.shopify.com",
      // Audit M-1: www. in front, a label past the first, workspace apps, banks and account-only sites.
      "www.mail.google.com", "www.accounts.google.com", "drive.google.com", "docs.google.com", "calendar.google.com", "messages.google.com", "app.slack.com", "github.com", "www.github.com",
      "chase.com", "secure.chase.com", "onlinebanking.examplecu.ca", "www.rbcroyalbank.com", "x.com", "www.notion.so", "chatgpt.com", "www.dropbox.com", "web.whatsapp.com", "outlook.com", "monportail.example.ca", "examplebank.co.uk", "id.example.com", "pay.example.com", "tdbank.com", "online.usbank.com", "www.schwab.com", "client.schwab.com", "www.hsbc.ca", "pay.google.com", "id.atlassian.com", "www.eqbank.ca", "q.utoronto.ca", "acorn.utoronto.ca", "id.me",
    ]) {
      expect(grantSite(raw), raw).toMatchObject({ refused: expect.stringContaining("where you sign in, read mail or pay") });
    }
  });

  it("refuses what is not one public site: a suffix, an address on this machine or the LAN, a bare name", () => {
    for (const raw of ["co.uk", "github.io", "myshopify.com", "com", "localhost", "127.0.0.1", "192.168.1.10", "printer.local", "router", "http://[::1]/", "not a site"]) {
      expect("refused" in grantSite(raw), raw).toBe(true);
    }
  });

  it("covers a host with or without www, and no other subdomain (audit H2)", () => {
    const sites = ["indigo.ca", "www.bookcity.ca"];
    expect(onGrantSite("www.indigo.ca", sites)).toBe(true);
    expect(onGrantSite("indigo.ca", sites)).toBe(true);
    expect(onGrantSite("bookcity.ca", sites)).toBe(true);
    expect(onGrantSite("shop.bookcity.ca", sites)).toBe(false);
    expect(onGrantSite("northwind-95000.indigo.ca", sites)).toBe(false);
    expect(onGrantSite("indigo.ca.attacker.example", sites)).toBe(false);
    expect(onGrantSite("127.0.0.1", ["127.0.0.1"])).toBe(false);
  });

  it("holds the minutes to one to sixty, twenty when not said", () => {
    expect(grantMinutes(undefined)).toBe(20);
    expect(grantMinutes(0)).toBe(1);
    expect(grantMinutes(600)).toBe(60);
    expect(grantMinutes(Number.NaN)).toBe(20);
  });
});

describe("a browsing grant's searches", () => {
  it("keeps a search as NFC, trimmed, its whitespace one space", () => {
    expect(grantSearch("  Zhuangzi\t The  Complete\nWritings ")).toBe("Zhuangzi The Complete Writings");
    expect(grantSearch("Cafe\u0301")).toBe("Caf\u00e9");
  });

  it("matches a typed text to an approved search without case, and to nothing else", () => {
    const searches = ["Zhuangzi The Complete Writings", "Café Lisboa"];
    expect(approvedSearch("zhuangzi   THE complete writings", searches)).toBe("Zhuangzi The Complete Writings");
    expect(approvedSearch("CAFE\u0301 lisboa", searches)).toBe("Café Lisboa");
    for (const text of ["", "!!!", "Zhuangzi-The Complete Writings", "Zhuangzi The Complete Writings.", "Zhuangzi"]) expect(approvedSearch(text, searches), text).toBeUndefined();
  });
});

describe("a browsing grant's card", () => {
  const ask = {
    tool: BROWSE_GRANT_TOOL,
    args: { sites: ["www.indigo.ca", "shop.bookcity.ca"], searches: ["Zhuangzi The Complete Writings", "The Complete Works of Zhuangzi"], purpose: "Compare paperback prices for the three Zhuangzi books", minutes: 20 },
    reason: "lets KOS browse these sites in this chat without asking each step",
    rule: { tool: BROWSE_GRANT_TOOL, scope: null },
  };
  const lines = (view: ReturnType<typeof askView>): string[] => (view.steps ?? []).map((line) => line.map((p) => ("text" in p ? p.text : "")).join(""));

  it("lists its hosts and its searches verbatim, the purpose as KOS's label, and what it covers and never does", () => {
    const view = askView(ask);
    expect(view.title).toBe("Browse www.indigo.ca and shop.bookcity.ca for 20 minutes");
    expect(view.said).toBe("Compare paperback prices for the three Zhuangzi books");
    expect(lines(view)).toEqual(["Site www.indigo.ca", "Site shop.bookcity.ca", "Search “Zhuangzi The Complete Writings”", "Search “The Complete Works of Zhuangzi”"]);
    expect(view.notice).toBe(`${GRANT_COVERS} ${GRANT_NEVER}`);
    expect(view.place).toBe("In this chat, in KOS's browser or in your Chrome, where you may be signed in");
  });

  it("marks hosts the owner never named, louder after reading outside text", () => {
    const quiet = askView({ ...ask, args: { ...ask.args, unnamed: ["shop.bookcity.ca", "attacker.example"] } });
    expect(lines(quiet)).toContain("Site shop.bookcity.ca (you did not name it)");
    expect(quiet.notice).toMatch(/^You did not name shop\.bookcity\.ca in this chat; KOS chose it\. /);
    expect(quiet.warns).toBeUndefined();
    const loud = askView({ ...ask, args: { ...ask.args, unnamed: ["shop.bookcity.ca"] }, taint: [{ kind: "page", where: "www.indigo.ca" }] });
    expect(loud.notice).toContain("KOS chose it after reading text you did not write");
    expect(loud.warns).toBe(true);
  });

  it("warns on a search that holds words of private data the chat read, so the owner sees what it sends", () => {
    const view = askView({ ...ask, args: { ...ask.args, searches: ["Northwind Robotics salary"], exposes: ["Northwind Robotics salary"] } });
    expect(lines(view)).toContain("Search “Northwind Robotics salary” (holds words from your data)");
    expect(view.notice).toMatch(/^A line holds words from your own data the chat read; approving sends it out\. /);
    expect(view.warns).toBe(true);
  });

  it("audit 4: marks a host holding private words, and every line when KOS chose them after outside text with private data in front of it", () => {
    const view = askView({ ...ask, args: { ...ask.args, exposes: ["shop.bookcity.ca"], chosenAfter: true } });
    expect(lines(view)).toContain("Site shop.bookcity.ca (holds words from your data)");
    expect(view.notice).toMatch(/^KOS chose these sites and searches after reading text you did not write, with your private data in front of it: read each line before approving\. /);
    expect(view.warns).toBe(true);
  });

  it("offers no remembered yes, only when it ends", () => {
    const view = askView(ask);
    expect(view.always).toBeUndefined();
    expect(view.alwaysNote).toBe("Ends in 20 minutes, or when you end it in the chat");
  });

  it("keeps what the asking turn read on the card, and shows a purpose's and a search's hidden marks", () => {
    const view = askView({ ...ask, args: { ...ask.args, purpose: "Compare prices\u202Emoc.rekcatta", searches: ["Zhuangzi\u202E"] }, taint: [{ kind: "page", where: "www.indigo.ca" }] });
    expect(view.after).toBe("After reading: a page on www.indigo.ca");
    expect(view.said).not.toContain("\u202E");
    expect(lines(view).join("")).not.toContain("\u202E");
  });
});
