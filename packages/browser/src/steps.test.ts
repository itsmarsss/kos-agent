import { describe, expect, it } from "vitest";

import { KEEP_DAYS, keptSessionCookies } from "./cookies.js";
import { urlFor } from "./address.js";
import { stepsOf } from "./hands.js";
import { parseKeys } from "./keys.js";
import { COPIED_MAX, parseStep, touchesPage, wordsAfter } from "./steps.js";

describe("a run of steps", () => {
  it("takes each gesture in its one shape, with the older selector key still read", () => {
    expect(parseStep({ click: " @e4 " }, 0)).toEqual({ click: "@e4" });
    expect(parseStep({ dblclick: "#row" }, 0)).toEqual({ dblclick: "#row" });
    expect(parseStep({ rightclick: "@e2" }, 0)).toEqual({ rightclick: "@e2" });
    expect(parseStep({ drag: { from: "@e1", to: " #bin " } }, 0)).toEqual({ drag: { from: "@e1", to: "#bin" } });
    expect(() => parseStep({ drag: { from: "@e1" } }, 0)).toThrow(/drag wants \{from, to\}/);
    expect(touchesPage({ steps: [{ drag: { from: "@e1", to: "@e2" } }] })).toBe(true);
    // A drag's end may be a place on an element, as fractions of its box; the middle when none is given.
    expect(parseStep({ drag: { from: "@e1", to: { target: "@e2", x: 0.8 } } }, 0)).toEqual({ drag: { from: "@e1", to: { target: "@e2", x: 0.8, y: 0.5 } } });
    expect(() => parseStep({ drag: { from: "@e1", to: { target: "@e2", x: 1.5, y: 0 } } }, 0)).toThrow(/x and y from 0 to 1/);
    // A key pressed several times in one step, within a bound; once is the plain press.
    expect(parseStep({ press: { key: "ArrowRight", times: 12 } }, 0)).toEqual({ press: { key: "ArrowRight", times: 12 } });
    expect(parseStep({ press: { key: "Tab" } }, 0)).toEqual({ press: "Tab" });
    for (const key of ["Shift+Tab", "Shift+ArrowDown", "Alt+ArrowLeft", "a", "Backspace"]) expect(parseStep({ press: { key, times: 2 } }, 0)).toEqual({ press: { key, times: 2 } });
    expect(() => parseStep({ press: { key: "Tab", times: 101 } }, 0)).toThrow(/times from 1 to 100/);
    expect(() => parseStep({ press: { key: "Tab", times: 2.5 } }, 0)).toThrow(/times from 1 to 100/);
    // A key that activates what has the keyboard is pressed once a step, alone or with others held: the first press may change what the next would land on.
    // So is a shortcut a page may answer wherever the keyboard is: a letter or digit with Alt, Control or Meta.
    for (const key of ["Enter", "Return", "Space", "Shift+Enter", "Meta+Enter", "Control+Space", "Alt+x", "Control+s", "Meta+Shift+k", "Alt+1"]) {
      expect(() => parseStep({ press: { key, times: 2 } }, 0)).toThrow(/pressed once a step/);
      expect(parseStep({ press: { key, times: 1 } }, 0)).toEqual({ press: key });
    }
    // A control set to a value, a number or a string; it touches the page like any other act.
    expect(parseStep({ set: { target: "@e3", value: 70 } }, 0)).toEqual({ set: { target: "@e3", value: "70" } });
    expect(parseStep({ set: { target: "#when", value: " 2027-03-14 " } }, 0)).toEqual({ set: { target: "#when", value: "2027-03-14" } });
    expect(() => parseStep({ set: { target: "@e3" } }, 0)).toThrow(/set wants \{target, value\}/);
    expect(touchesPage({ actions: [{ set: { target: "@e3", value: 70 } }] })).toBe(true);
    expect(touchesPage({ actions: [{ press: { key: "ArrowRight", times: 3 } }] })).toBe(true);
    // A read in the middle of a run: the page's text, or one part's. It only reads, so a run of moves and reads asks nobody.
    expect(parseStep({ read: true }, 0)).toEqual({ read: {} });
    expect(parseStep({ read: " table " }, 0)).toEqual({ read: { scope: "table" } });
    expect(parseStep({ scroll: "bottom" }, 0)).toEqual({ scroll: "bottom" });
    expect(touchesPage({ actions: [{ scroll: "bottom" }, { read: true }] })).toBe(false);
    expect(() => parseStep({ read: false }, 0)).toThrow(/read wants true/);
    // A run checks its steps as the call did: every step reads the same once checked.
    for (const raw of [{ read: true }, { read: "table" }, { press: { key: "ArrowRight", times: 3 } }, { set: { target: "@e1", value: 5 } }, { drag: { from: "@e1", to: { target: "@e2", x: 0.2 } } }, { wait: 500 }, { wait: { text: "Done" } }, { select: { target: "@e1", value: "a" } }]) {
      const once = parseStep(raw, 0);
      expect(parseStep(once, 0)).toEqual(once);
    }
    expect(touchesPage({ actions: [{ scroll: "down" }, { read: true }] })).toBe(false);
    expect(touchesPage({ actions: [{ click: "@e1" }, { read: true }] })).toBe(true);
    expect(parseStep({ fill: { target: "#q", text: "shoes" } }, 0)).toEqual({ fill: { target: "#q", text: "shoes" } });
    expect(parseStep({ fill: { selector: "#q", text: "" } }, 0)).toEqual({ fill: { target: "#q", text: "" } });
    expect(parseStep({ select: { target: "@e2", value: "Toronto" } }, 0)).toEqual({ select: { target: "@e2", values: ["Toronto"] } });
    expect(parseStep({ wait: { text: "Saved" } }, 0)).toEqual({ wait: { text: "Saved" } });
    // A plain pause, bounded like any wait, and the same once checked.
    expect(parseStep({ wait: { sleep: 2_000 } }, 0)).toEqual({ wait: { sleep: 2_000 } });
    expect(parseStep(parseStep({ wait: { sleep: 2_000 } }, 0), 0)).toEqual({ wait: { sleep: 2_000 } });
    expect(() => parseStep({ wait: { sleep: 60_000 } }, 0)).toThrow(/sleep: milliseconds/);
    expect(touchesPage({ actions: [{ wait: { sleep: 500 } }] })).toBe(false);
    expect(parseStep({ wait: 500 }, 0)).toEqual({ wait: 500 });
    expect(parseStep({ dialog: "accept" }, 0)).toEqual({ dialog: { accept: true } });
    expect(parseStep({ dialog: { accept: true, text: "yes" } }, 0)).toEqual({ dialog: { accept: true, text: "yes" } });
    expect(parseStep({ go: "back" }, 0)).toEqual({ go: "back" });
  });

  it("refuses a malformed step, saying which", () => {
    expect(() => parseStep({ click: "a", fill: "b" }, 2)).toThrow(/step 3: must have exactly one/);
    expect(() => parseStep({ fill: { target: "#q" } }, 0)).toThrow(/fill wants \{target, text\}/);
    expect(() => parseStep({ wait: 60_000 }, 0)).toThrow(/up to 30000/);
    expect(() => parseStep({ go: "sideways" }, 0)).toThrow(/go wants/);
    expect(() => stepsOf([])).toThrow(/steps required/);
    expect(() => stepsOf(Array.from({ length: 21 }, () => ({ wait: 1 })))).toThrow(/at most 20/);
  });

  it("asks only when a step does something to the page, and when a step cannot be read", () => {
    expect(touchesPage({ steps: [{ open: "https://a" }, { scroll: "down" }, { wait: 100 }, { hover: "@e1" }, { go: "back" }] })).toBe(false);
    expect(touchesPage({ steps: [{ wait: 100 }, { click: "@e1" }] })).toBe(true);
    expect(touchesPage({ steps: [{ wait: 100, click: "@e1" }] })).toBe(true);
    expect(touchesPage({ steps: [] })).toBe(true);
  });
});

describe("an address", () => {
  it("is made a url the way an address bar would, and kept to the web", () => {
    expect(urlFor("example.com/a")).toBe("https://example.com/a");
    expect(urlFor("localhost:4317")).toBe("http://localhost:4317");
    expect(urlFor("127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x");
    expect(urlFor("https://example.com")).toBe("https://example.com");
    expect(urlFor("about:blank")).toBe("about:blank");
    expect(() => urlFor("file:///etc/passwd")).toThrow(/file: addresses are not opened/);
    expect(() => urlFor("chrome://settings")).toThrow(/not opened/);
    expect(() => urlFor("view-source:https://example.com")).toThrow(/not opened/);
    expect(() => urlFor("best shoes")).toThrow(/not an address/);
  });
});

describe("a key press", () => {
  it("is the key Chrome wants, with its modifiers and what it types", () => {
    expect(parseKeys("Enter")).toMatchObject({ key: "Enter", keyCode: 13, text: "\r", modifiers: 0 });
    expect(parseKeys("Shift+Tab")).toMatchObject({ key: "Tab", modifiers: 8, held: [{ key: "Shift" }] });
    expect(parseKeys("a")).toMatchObject({ key: "a", code: "KeyA", keyCode: 65, text: "a" });
    expect(parseKeys("Shift+a")).toMatchObject({ key: "A", text: "A" });
    expect(parseKeys("F5")).toMatchObject({ key: "F5", keyCode: 116 });
    expect(parseKeys("Shift++")).toMatchObject({ key: "+", modifiers: 8 });
  });

  it("sends an editing shortcut as the command it is, typing nothing", () => {
    expect(parseKeys("Meta+a")).toMatchObject({ modifiers: 4, commands: ["selectAll"] });
    expect(parseKeys("Control+v").commands).toEqual(["paste"]);
    expect(parseKeys("Meta+Shift+z").commands).toEqual(["redo"]);
    expect(parseKeys("Meta+a").text).toBeUndefined();
  });

  it("refuses a key or modifier it does not know", () => {
    expect(() => parseKeys("Hyper+a")).toThrow(/unknown modifier "Hyper"/);
    expect(() => parseKeys("Launch")).toThrow(/unknown key "Launch"/);
  });
});

describe("keeping sign-ins", () => {
  it("gives each session cookie an expiry, keeping everything else about it, and leaves the rest alone", () => {
    const now = 1_800_000_000_000;
    const kept = keptSessionCookies(
      [
        { name: "sid", value: "s", domain: ".shop.example", path: "/", secure: true, httpOnly: true, session: true, sameSite: "Lax", priority: "Medium", sourceScheme: "Secure", sourcePort: 443 },
        { name: "pref", value: "p", domain: "shop.example", path: "/", secure: false, httpOnly: false, session: false },
      ],
      now,
    );
    expect(kept).toEqual([
      { name: "sid", value: "s", domain: ".shop.example", path: "/", secure: true, httpOnly: true, sameSite: "Lax", priority: "Medium", sourceScheme: "Secure", sourcePort: 443, expires: now / 1000 + KEEP_DAYS * 86_400 },
    ]);
  });
});

describe("a text selector", () => {
  it("reads the way a model writes one, and leaves CSS alone", async () => {
    const { textSelector } = await import("./page.js");
    expect(textSelector("button:has-text('High Confidence')")).toEqual({ base: "button", text: "High Confidence", exact: false });
    expect(textSelector('text="Next"')).toEqual({ base: "", text: "Next", exact: false });
    expect(textSelector("text=Next")).toEqual({ base: "", text: "Next", exact: false });
    // Playwright's other two spellings: words held, and words that are exactly the text.
    expect(textSelector("button:text('Next')")).toEqual({ base: "button", text: "Next", exact: false });
    expect(textSelector("button:text-is('18')")).toEqual({ base: "button", text: "18", exact: true });
    // One longer than a person would write is no text selector, and is quick to say so.
    const long = `${"a:text(".repeat(40_000)}'x')`;
    const start = Date.now();
    expect(textSelector(long)).toBeUndefined();
    expect(Date.now() - start).toBeLessThan(50);
    expect(textSelector("nav button")).toBeUndefined();
  });
});

describe("words copied from the page", () => {
  it("are the rest of the label's line, or the next line with words", () => {
    expect(wordsAfter("Setup\nStep 1 of 6\nCode: HAZEL\nNext", "Code:")).toBe("HAZEL");
    expect(wordsAfter("Your reference is REG-74227. Keep it.", "reference is")).toBe("REG-74227. Keep it.");
    expect(wordsAfter("Code:\n\n  OPAL  \nNext", "Code:")).toBe("OPAL");
    expect(wordsAfter("Code: A\nCode: B", "Code:")).toBe("A");
    expect(wordsAfter("x".repeat(10) + "Code: " + "y".repeat(900), "Code:")).toHaveLength(COPIED_MAX);
  });

  it("are nothing when the label is not there, or nothing follows it", () => {
    expect(wordsAfter("Step 1 of 6", "Code:")).toBeUndefined();
    expect(wordsAfter("Code:", "Code:")).toBeUndefined();
    expect(wordsAfter("Code:\n\n\n\nfar below", "Code:")).toBeUndefined();
    // The label as written: another case is another label.
    expect(wordsAfter("code: HAZEL", "Code:")).toBeUndefined();
  });

  it("are asked for by a fill or a type with after in place of text", () => {
    expect(parseStep({ fill: { target: "@e1", after: "Code:" } }, 0)).toEqual({ fill: { target: "@e1", text: "", after: "Code:" } });
    expect(parseStep({ type: { target: "#box", after: "Code:", text: "" } }, 0)).toEqual({ type: { target: "#box", text: "", after: "Code:" } });
    expect(() => parseStep({ fill: { target: "@e1", after: "Code:", text: "x" } }, 0)).toThrow(/not both/);
    expect(() => parseStep({ fill: { target: "@e1", after: "  " } }, 0)).toThrow(/label on the page/);
    expect(() => parseStep({ fill: { target: "@e1", after: 5 } }, 0)).toThrow(/label on the page/);
    expect(() => parseStep({ fill: { target: "@e1", after: "x".repeat(81) } }, 0)).toThrow(/at most 80/);
    // A copy types into the page as any fill does: it asks as one.
    expect(touchesPage({ actions: [{ fill: { target: "@e1", after: "Code:" } }] })).toBe(true);
  });
});
