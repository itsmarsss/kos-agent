import { describe, expect, it } from "vitest";

import { GUARD_SCRIPT, HISTORY_GUARD, RTC_GUARD, pageDocument, splitHtml, wrapperDocument } from "./artifactdoc.js";

describe("a page's own head and body", () => {
  it("splits a whole document and passes a fragment through", () => {
    expect(splitHtml('<!doctype html><html lang="en"><head><style>p{}</style></head><body class="x"><p>a</p></body></html>')).toEqual({ head: "<style>p{}</style>", body: "<p>a</p>" });
    expect(splitHtml("<h1>Hi</h1><p>a</p>")).toEqual({ head: "", body: "<h1>Hi</h1><p>a</p>" });
    expect(splitHtml("<header><h1>Hi</h1></header><body><p>a</p>")).toEqual({ head: "", body: "<p>a</p>" });
  });

  it("reads no tag inside a script, a style or a comment", () => {
    const script = '<script>var t = "<head></head><body>x</body></html>";</script>';
    expect(splitHtml(`<h1>Hi</h1>${script}<p>after</p>`)).toEqual({ head: "", body: `<h1>Hi</h1>${script}<p>after</p>` });
    expect(splitHtml(`<head><script>document.write("</head><body>")</script></head><body><p>a</p></body>`)).toEqual({ head: '<script>document.write("</head><body>")</script>', body: "<p>a</p>" });
    expect(splitHtml(`<!-- <body>not</body> --><style>a::after{content:"<html>"}</style><p>b</p>`)).toEqual({ head: "", body: `<!-- <body>not</body> --><style>a::after{content:"<html>"}</style><p>b</p>` });
  });
});

describe("WebRTC, taken away", () => {
  it("whatever else the browser has, and for good", () => {
    const fake: Record<string, unknown> = { RTCPeerConnection: class {}, webkitRTCPeerConnection: class {}, RTCDataChannel: class {} };
    new Function("window", RTC_GUARD)(fake);
    expect(fake.RTCPeerConnection).toBeUndefined();
    expect(fake.webkitRTCPeerConnection).toBeUndefined();
    expect(() => (fake.RTCPeerConnection = class {})).toThrow(/read only/);
    expect(fake.RTCPeerConnection).toBeUndefined();
  });

  it("before the guard in every frame the dashboard builds", () => {
    const doc = pageDocument({ html: "<p>a</p>", tokens: {}, mode: "dark", css: "", libraries: [] });
    expect(doc.indexOf(RTC_GUARD)).toBeGreaterThan(0);
    expect(doc.indexOf(RTC_GUARD)).toBeLessThan(doc.indexOf(GUARD_SCRIPT));
  });
});

describe("the page's history, kept to itself", () => {
  it("turns a push into a replace and takes back, forward and go away, for good", () => {
    const calls: string[] = [];
    class History {
      replaceState(_s: unknown, _t: string, u?: string): void {
        calls.push(`replace ${u ?? ""}`);
      }
      pushState(..._args: unknown[]): void {
        calls.push("push");
      }
      back(): void {
        calls.push("back");
      }
      forward(): void {
        calls.push("forward");
      }
      go(): void {
        calls.push("go");
      }
    }
    new Function("History", HISTORY_GUARD)(History);
    const h = new History();
    h.pushState(null, "", "#tab2");
    h.back();
    h.forward();
    h.go();
    expect(calls).toEqual(["replace #tab2"]);
    expect(() => {
      History.prototype.pushState = () => calls.push("push");
    }).toThrow(/read only/);
  });

  it("before the page's own code, in every page", () => {
    const doc = pageDocument({ html: "<script>history.pushState(1, '')</script>", tokens: {}, mode: "dark", css: "", libraries: [] });
    expect(doc.indexOf(HISTORY_GUARD)).toBeGreaterThan(0);
    expect(doc.indexOf(HISTORY_GUARD)).toBeLessThan(doc.indexOf("history.pushState(1"));
  });
});

describe("the bridge's own helpers", () => {
  it("binds the colour reader to the name the bridge calls, whatever a minified build names the function", () => {
    const doc = pageDocument({ html: "<p>x</p>", tokens: {}, mode: "dark", css: "", libraries: [] });
    expect(doc).toMatch(/var colourOf=function/);
    expect(doc).toContain("colourOf(bs.backgroundColor)");
  });
});

describe("the wrapper's colour scheme", () => {
  it("is the page's, so no white backdrop shows in the page's scrollbar lane, and follows the shell's theme", () => {
    expect(wrapperDocument("<p>x</p>", "dark")).toContain("<style>html{color-scheme:dark}");
    expect(wrapperDocument("<p>x</p>")).toContain("<style>html{color-scheme:light}");
    const script = /<script>([\s\S]*?)<\/script>/.exec(wrapperDocument("<p>x</p>", "dark"))![1]!;
    let listener: ((e: { source: unknown; data: unknown }) => void) | undefined;
    const top = {};
    const root = { style: { colorScheme: "dark" } };
    const frame = { addEventListener: () => undefined };
    new Function("document", "addEventListener", "top", script)(
      { querySelector: () => frame, documentElement: root },
      (_: string, f: typeof listener) => (listener = f),
      top,
    );
    listener!({ source: {}, data: { __kos: "theme", mode: "light" } });
    expect(root.style.colorScheme).toBe("dark");
    listener!({ source: top, data: { __kos: "theme", mode: "red;}" } });
    expect(root.style.colorScheme).toBe("dark");
    listener!({ source: top, data: { __kos: "theme", mode: "light" } });
    expect(root.style.colorScheme).toBe("light");
  });
});
