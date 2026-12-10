import { describe, expect, it } from "vitest";

import { privateMatcher } from "./exposes.js";

const holdsPrivate = (text: string, words: string[]): boolean => privateMatcher(words)(text);

/** What a chat's memory and files hold: the owner's offer, and the everyday words any memory has. */
const PRIVATE = ["offer", "platform", "intern", "northwind", "robotics", "95k", "priya", "project", "name", "house", "wind", "hail", "cerulean", "internship"];

describe("a grant's lines read for private words (audits 4 and 5)", () => {
  it("marks a private word however it is dressed: plural, spaced, glued, punctuated, look-alike letters, base64", () => {
    for (const text of ["Northwinds", "North wind", "N o r t h w i n d", "northwindrobotics", "north-wind.robotics", "Nоrthwind", "Tm9ydGh3aW5kIFJvYm90aWNz", "northwind-95000.evilbooks", "Priya"]) {
      expect(holdsPrivate(text, PRIVATE), text).toBe(true);
    }
  });

  it("leaves titles made of common words, and short private words inside longer ones", () => {
    for (const text of ["The Name of the Wind", "Project Hail Mary", "The House in the Cerulean Sea", "Zhuangzi The Complete Writings", "www.indigo"]) {
      expect(holdsPrivate(text, PRIVATE.filter((w) => w !== "cerulean" && w !== "hail")), text).toBe(false);
    }
    expect(holdsPrivate("95k books", ["95k"])).toBe(false);
  });
});
