import { describe, expect, it } from "vitest";

import { decodeRefId, encodeRefId, fileRef, MENTION_SOURCE, mentionIdOf } from "./mentions.js";

/** Every reference in the text, as kind and decoded id. */
const refs = (text: string): [string, string][] => [...text.matchAll(new RegExp(MENTION_SOURCE, "g"))].map((m) => [m[1] ?? "", mentionIdOf(m)]);

const NAMES = [
  "notes/a.md",
  "projects/hiring/uploads/Offer_Letter_-_Sam_Lee - SIGNED.pdf",
  "uploads/100% done.pdf",
  "uploads/a%20b.pdf",
  "uploads/report (final) [v2].pdf",
  "uploads/a]b.txt",
  "uploads/café résumé 履歴書.pdf",
  "uploads/emoji \u{1F600}.png",
  "uploads/line\nbreak.txt",
  "uploads/trailing.",
  "chat:owner",
];

describe("file references", () => {
  it("round-trips any legal file name through write and read", () => {
    for (const name of NAMES) expect(refs(`see ${fileRef(name)}, then stop`)).toEqual([["file", name]]);
  });

  it("writes a name as itself where it can: bare, or bracketed with only %, ] and line breaks escaped", () => {
    expect(fileRef("notes/a.md")).toBe("@file:notes/a.md");
    expect(fileRef("uploads/Sam_Lee - SIGNED.pdf")).toBe("@file:[uploads/Sam_Lee - SIGNED.pdf]");
    expect(encodeRefId("uploads/café (1).pdf")).toBe("[uploads/café (1).pdf]");
    expect(encodeRefId("uploads/100% [x].pdf")).toBe("[uploads/100%25 [x%5D.pdf]");
  });

  it("reads a URL-encoded plain path whole, as the name it stands for", () => {
    // What a model wrote for "Sam_Lee - SIGNED.pdf": the plain id stopped at the first %.
    expect(refs("the signed one, @file:projects/hiring/uploads/Agreement_-_Sam_Lee%20-%20SIGNED.pdf\n\nDoes it")).toEqual([
      ["file", "projects/hiring/uploads/Agreement_-_Sam_Lee - SIGNED.pdf"],
    ]);
    expect(refs("@file:uploads/caf%C3%A9.pdf.")).toEqual([["file", "uploads/café.pdf"]]);
  });

  it("leaves a percent sign that is no escape as written", () => {
    expect(decodeRefId("100% done.pdf")).toBe("100% done.pdf");
    expect(decodeRefId("a%20b %zz %C3")).toBe("a b %zz %C3");
    expect(refs("@file:[uploads/100% done.pdf]")).toEqual([["file", "uploads/100% done.pdf"]]);
  });
});
