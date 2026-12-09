import { describe, expect, it } from "vitest";

import { askView } from "./ask.js";
import { BROWSE_GRANT_TOOL, GRANT_COVERS, GRANT_NEVER, grantMinutes, grantSite, onGrantSite } from "./browsegrant.js";

describe("a browsing grant's sites", () => {
  it("names each site by its registrable domain, from a host or an address", () => {
    expect(grantSite("www.indigo.ca")).toEqual({ site: "indigo.ca" });
    expect(grantSite("https://shop.bookcity.ca/search?q=x")).toEqual({ site: "bookcity.ca" });
    expect(grantSite("Books.Example.co.uk")).toEqual({ site: "example.co.uk" });
    expect(grantSite("alice.github.io")).toEqual({ site: "alice.github.io" });
  });

  it("refuses what is not one public site: a suffix, an address on this machine or the LAN, a bare name", () => {
    for (const raw of ["co.uk", "github.io", "myshopify.com", "com", "localhost", "127.0.0.1", "192.168.1.10", "printer.local", "router", "http://[::1]/", "not a site"]) {
      expect("refused" in grantSite(raw), raw).toBe(true);
    }
  });

  it("covers a site's subdomains and nothing that only looks like it", () => {
    const sites = ["indigo.ca", "alice.github.io"];
    expect(onGrantSite("www.indigo.ca", sites)).toBe(true);
    expect(onGrantSite("indigo.ca", sites)).toBe(true);
    expect(onGrantSite("indigo.ca.attacker.example", sites)).toBe(false);
    expect(onGrantSite("myindigo.ca", sites)).toBe(false);
    expect(onGrantSite("bob.github.io", sites)).toBe(false);
    expect(onGrantSite("www.alice.github.io", sites)).toBe(true);
    expect(onGrantSite("127.0.0.1", ["127.0.0.1"])).toBe(false);
  });

  it("holds the minutes to one to sixty, twenty when not said", () => {
    expect(grantMinutes(undefined)).toBe(20);
    expect(grantMinutes(0)).toBe(1);
    expect(grantMinutes(600)).toBe(60);
    expect(grantMinutes(Number.NaN)).toBe(20);
  });
});

describe("a browsing grant's card", () => {
  const ask = {
    tool: BROWSE_GRANT_TOOL,
    args: { sites: ["indigo.ca", "bookcity.ca", "bmvbookshop.com", "adifferentbooklist.com"], purpose: "Compare paperback prices for the three Zhuangzi books", minutes: 20 },
    reason: "lets KOS browse these sites in this chat without asking each step",
    rule: { tool: BROWSE_GRANT_TOOL, scope: null },
  };

  it("names the sites and the time, says the purpose as KOS's words, lists what it covers and what it never does", () => {
    const view = askView(ask);
    expect(view.title).toBe("Browse indigo.ca, bookcity.ca, bmvbookshop.com and adifferentbooklist.com for 20 minutes");
    expect(view.said).toBe("Compare paperback prices for the three Zhuangzi books");
    expect(view.steps?.map((line) => line.map((p) => ("text" in p ? p.text : "")).join(""))).toEqual(GRANT_COVERS);
    expect(view.notice).toBe(GRANT_NEVER);
    expect(view.place).toBe("In this chat, in KOS's browser or your Chrome");
  });

  it("offers no remembered yes, only when it ends", () => {
    const view = askView(ask);
    expect(view.always).toBeUndefined();
    expect(view.alwaysNote).toBe("Ends in 20 minutes, or when you end it in the chat");
  });

  it("keeps what the asking turn read on the card, and shows a purpose's hidden marks", () => {
    const view = askView({ ...ask, args: { ...ask.args, purpose: "Compare prices‮moc.rekcatta" }, taint: [{ kind: "page", where: "www.indigo.ca" }] });
    expect(view.after).toBe("After reading: a page on www.indigo.ca");
    expect(view.said).not.toContain("‮");
  });
});
