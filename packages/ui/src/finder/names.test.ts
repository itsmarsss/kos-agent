import { describe, expect, it } from "vitest";

import { middleEllipsis, splitExtension } from "./names.js";

/** A line `room` characters wide: each character one unit, as a monospace font draws. */
const within = (room: number) => (text: string): boolean => text.length <= room;

describe("a name cut in the middle", () => {
  it("is the name itself when it fits", () => {
    expect(middleEllipsis("notes.md", within(8))).toBe("notes.md");
  });

  it("keeps the start, the end and a file's extension, as long as the room allows", () => {
    const name = "Early_Careers_-_Software.pdf";
    expect(middleEllipsis(name, within(20))).toBe("Early_Ca…oftware.pdf");
    expect(middleEllipsis(name, within(20)).length).toBe(20);
    expect(middleEllipsis(name, within(10))).toBe("Ear…re.pdf");
  });

  it("balances a folder's or an extensionless name's two ends", () => {
    expect(middleEllipsis("3824874585067348897", within(9), false)).toBe("3824…8897");
    expect(middleEllipsis("applications.2026", within(9), false)).toBe("appl…2026");
  });

  it("cuts between whole characters: no half of an emoji, and no accent without its letter", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    const accented = "e\u0301";
    for (const one of ["\u{1F4C4}", family, accented]) {
      const name = `${one.repeat(12)}.pdf`;
      for (let room = 6; room < name.length; room++) {
        const [start, end] = middleEllipsis(name, within(room)).replace(/\.pdf$/, "").split("…") as [string, string];
        for (const part of [start, end]) expect(part, String(room)).toBe(one.repeat(part.length / one.length));
      }
    }
  });

  it("keeps at least the ellipsis and the extension where nothing else fits", () => {
    expect(middleEllipsis("a-very-long-name.xlsx", within(2))).toBe("….xlsx");
  });

  it("reads only a short ending as an extension", () => {
    expect(splitExtension("report.final.pdf", true)).toEqual(["report.final", ".pdf"]);
    expect(splitExtension("archive.this-is-not-an-extension", true)).toEqual(["archive.this-is-not-an-extension", ""]);
    expect(splitExtension(".env", true)).toEqual([".env", ""]);
    expect(splitExtension("folder.d", false)).toEqual(["folder.d", ""]);
  });
});
