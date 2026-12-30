import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { Caretaker } from "../kernel/caretaker.js";
import { safeRoute } from "../webpush/push.js";
import { few, KosNotice, notice, noticeClock, noticeMessage, noticeMoment, noticeTimeIn, places } from "./notice.js";
import { linesOf, NASTY } from "./notice.fixture.js";

const HOME = "https://kos.example";

describe("a notice", () => {
  it("is a title on the message, its facts in the card, and one button to its place", () => {
    const n = notice({ title: "Update needs you", tone: "needs-you", facts: [{ name: "Version", value: "960a107", code: true }, { name: "Reason", value: "one\ntwo", long: true }], open: places.updates("Open the steps") });
    expect(noticeMessage(n, HOME)).toEqual({
      text: "Update needs you",
      literal: true,
      card: { color: 0xf0b232, fields: [{ name: "Version", value: "960a107", code: true, inline: true }, { name: "Reason", value: "one\ntwo" }] },
      buttons: [{ label: "Open the steps", url: "https://kos.example/#/settings/system/updates" }],
    });
    expect(noticeMessage(notice({ title: "KOS reaches the model again" }), HOME)).toEqual({ text: "KOS reaches the model again", literal: true });
  });

  it("has no button where the dashboard has no address a phone could open, and names the place", () => {
    const n = notice({ title: "Update failed", open: places.updates() });
    for (const none of [undefined, "", "not an address", "http://localhost:4317", "http://127.0.0.1:4317", "javascript:alert(1)", `https://kos.example/${"x".repeat(600)}`]) {
      expect(noticeMessage(n, none)).toEqual({ text: "Update failed", literal: true, card: { fields: [{ name: "Where", value: "Settings, System", inline: true }] } });
    }
  });

  it("cuts and cleans text from outside, one line for a name and a few for an error", () => {
    for (const nasty of NASTY) {
      const n = notice({ title: { name: nasty, after: " failed" }, facts: [{ name: "Name", value: nasty }, { name: "Error", value: nasty, long: true }] });
      expect(n.title).toMatch(/ failed$/);
      expect(Array.from(n.title).length).toBeLessThanOrEqual(68);
      expect(n.title + n.facts[0]!.value).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(n.facts[1]!.value.replace(/\n/g, "")).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(n.facts[1]!.value.split("\n").length).toBeLessThanOrEqual(12);
      expect(Array.from(n.facts[1]!.value).length).toBeLessThanOrEqual(500);
      expect(n.facts.map((f) => f.value).join("")).not.toMatch(/\p{M}{3}/u);
    }
  });

  it("opens only this dashboard, whatever a place is called", () => {
    for (const nasty of [...NASTY, "../../evil", "//evil.example", "a/b?c#d", "%2e%2e", ""]) {
      for (const place of [places.schedule(nasty), places.chat(nasty), places.project(nasty)]) {
        const url = noticeMessage(notice({ title: "x", open: place }), HOME).buttons![0]!.url!;
        expect(url.length).toBeLessThanOrEqual(512);
        expect(new URL(url)).toMatchObject({ origin: HOME, pathname: "/", search: "" });
        // As a browser's notification opens it too.
        expect(safeRoute(`/${place.route}`)).toBe(`/${place.route}`);
      }
    }
    expect(places.schedule("Morning brief").route).toBe("#/schedule/Morning%20brief");
    expect(places.chat("cron:7").route).toBe("#/chats/cron%3A7");
  });

  it("leaves out a fact with nothing to say", () => {
    expect(linesOf(notice({ title: "x", facts: [{ name: "Changed", value: " \n ", long: true }] }))).toEqual(["x"]);
  });

  it("masks a secret whole, before it is cut", () => {
    const secret = "s3cr3t-value-of-a-key";
    const masked = notice({ title: { name: secret, after: " failed" }, facts: [{ name: "Error", value: `${"x".repeat(490)}${secret}`, long: true }] }).masked((t) => t.split(secret).join("***"));
    expect(linesOf(masked).join("\n")).not.toContain("s3cr");
    expect(masked.title).toBe("*** failed");
    // Across the cut of a name in a title too.
    const long = notice({ title: { name: `${"x".repeat(50)}${secret}`, after: " failed" } }).masked((t) => t.split(secret).join("***"));
    expect(long.title).toBe(`${"x".repeat(50)}*** failed`);
  });

  it("holds its outside words apart from KOS's", () => {
    const { own, outside } = notice({ title: "Morning brief failed", facts: [{ name: "Failed", value: "Once" }, { name: "Error", value: "one\ntwo", long: true, outside: true }] }).apart();
    expect(linesOf(own)).toEqual(["Morning brief failed", "Failed: Once"]);
    expect(outside).toBe("Error: one\ntwo");
  });

  it("writes a time one way, whoever's words it came in", () => {
    const at = Date.parse("2026-12-08T19:00:00Z");
    expect(noticeClock(at, "America/Toronto")).toBe("2:00 PM");
    expect(noticeMoment(at, at + 60_000, "America/Toronto")).toBe("2:00 PM");
    expect(noticeMoment(at, at - 14 * 86_400_000, "America/Toronto")).toBe("Dec 8, 2:00 PM");
    expect(["Dec 8, 2pm (UTC)", "10:30am", "12am", "12 PM", "Dec 8"].map(noticeTimeIn)).toEqual(["Dec 8, 2:00 PM (UTC)", "10:30 AM", "12:00 AM", "12:00 PM", "Dec 8"]);
  });

  it("says a list short", () => {
    expect(few(["a", "b"])).toBe("a, b");
    expect(few(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
  });
});

describe("what KOS tells the owner", () => {
  it("is a notice, never a sentence or an object like one", () => {
    const types = (caretaker: Caretaker): void => {
      // @ts-expect-error a sentence is not a notice
      caretaker.tell("KOS did a thing.");
      // @ts-expect-error nor in the note left for the owner
      caretaker.record("KOS did a thing.");
      // @ts-expect-error an object of the same shape is not one
      caretaker.tell({ title: "x", facts: [], tone: undefined, open: undefined });
      // @ts-expect-error words with nobody's name on them are KOS's own
      caretaker.say("KOS did a thing.", {});
      // @ts-expect-error made by `notice` alone
      void new KosNotice({ title: "x" });
    };
    expect(types).toBeTypeOf("function");
  });

  it("goes to the owner by the caretaker alone: nothing else in the source addresses them", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    // The two roads out: a notice's or a speaker's (caretaker.ts), and a calendar reminder's, a notice as well (boot.ts).
    const roads = new Set(["harness/src/kernel/caretaker.ts", "harness/src/kernel/boot.ts"]);
    const found = new Set<string>();
    for (const pkg of ["harness", "cli", "computer"]) {
      for (const file of readdirSync(join(root, pkg, "src"), { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
        const source = readFileSync(join(root, pkg, "src", file), "utf8");
        if (/target: \{ kind: "owner"/.test(source)) found.add(`${pkg}/src/${file.split("\\").join("/")}`);
      }
    }
    expect(found).toEqual(roads);
  });
});
