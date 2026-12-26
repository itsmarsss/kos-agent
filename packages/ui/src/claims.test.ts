import { describe, expect, it } from "vitest";

import type { FactRow } from "./api.js";
import { canonicalScope, claimId, claimShown, describeSource, fromWords, groupBySubject, keyWords, placeWords, splitTags, subjectOf, trustOf, usedWords, wordDiff, type ClaimQuery } from "./claims.js";

/** The rules every place that says a claim reads it by: its group, its trust, who said it, whether a filter shows it. */

const fact = (over: Partial<FactRow> = {}): FactRow => ({ id: 1, key: "monthly_budget", value: "1200 a month", kind: "fact", scope: "global", trust: "owner", source: "dashboard", tags: [], pinned: false, updatedAt: 1, ...over });
const ALL: ClaimQuery = { filter: "all", tag: null, words: "", only: null };

describe("a claim's subject", () => {
  it("is its first tag, else its project or app, else its key's namespace, else none", () => {
    const names = new Map([["bakery", "The Bakery"]]);
    expect(subjectOf(fact({ tags: ["bakery", "pricing"] }))).toEqual({ id: "tag:bakery", title: "Bakery" });
    expect(subjectOf(fact({ scope: "project:bakery" }), names)).toEqual({ id: "scope:project:bakery", title: "The Bakery" });
    expect(subjectOf(fact({ scope: "agent:recap" }))).toEqual({ id: "scope:project:blob:recap", title: "Recap, a blob" });
    expect(subjectOf(fact({ key: "home.reno.budget" }))).toEqual({ id: "tag:home", title: "Home" });
    expect(subjectOf(fact({ key: "home_city" }))).toEqual({ id: "", title: "No subject" });
  });

  it("groups the claims, a group with a pinned claim first, then by name, the ones with none last; pinned then newest in each", () => {
    const groups = groupBySubject([
      fact({ id: 1, key: "a", tags: ["school"], updatedAt: 5 }),
      fact({ id: 2, key: "b", updatedAt: 9 }),
      fact({ id: 3, key: "c", tags: ["profile"], pinned: true, updatedAt: 1 }),
      fact({ id: 4, key: "d", tags: ["bakery"], updatedAt: 3 }),
      fact({ id: 5, key: "e", tags: ["school"], updatedAt: 7 }),
      fact({ id: 6, key: "f", tags: ["School"], pinned: true, updatedAt: 0 }),
    ]);
    expect(groups.map((g) => g.title)).toEqual(["Profile", "School", "Bakery", "No subject"]);
    expect(groups[1]!.claims.map((f) => f.key)).toEqual(["f", "e", "a"]);
  });
});

describe("a claim's trust and who said it", () => {
  it("flags every word that is not the owner's own, and says why", () => {
    expect(trustOf("owner")).toMatchObject({ word: "Yours", flagged: false });
    expect(trustOf(undefined)).toMatchObject({ word: "Yours", flagged: false });
    expect(trustOf("agent")).toMatchObject({ word: "Inferred", flagged: true });
    expect(trustOf("external")).toMatchObject({ word: "From outside", flagged: true, hint: "From outside KOS: read it with care" });
    expect(trustOf("rumour").flagged).toBe(true);
  });

  it("names a chat by its title, an app by its name, and never calls outside text the owner's", () => {
    const titles = new Map([["c-1", "Supplier emails"]]);
    expect(fromWords(fact({ source: "c-1" }), titles)).toBe("from Supplier emails");
    expect(fromWords(fact({ trust: "external", source: "caller:resume-ops" }))).toBe("from resume-ops");
    expect(fromWords(fact({ trust: "external", source: "caller:resume-ops#7" }))).toBe("from resume-ops");
    expect(fromWords(fact({ trust: "external", source: "dashboard" }))).toBe("from outside");
    expect(fromWords(fact({ trust: "agent", source: null }))).toBe("from KOS");
    expect(fromWords(fact({ source: "cron:3" }))).toBe("from a schedule");
    expect(fromWords(fact())).toBe("from you");
  });

  it("says where it came from in a sentence, never a slug or an id", () => {
    expect(["dashboard", "cron:3", "project:home_lab", "agent:plant-watcher", "discord:owner", "c-9f2", null].map(describeSource)).toEqual([
      "You added it on this page",
      "A schedule",
      "The Home lab orchestrator",
      "Plant watcher, a blob",
      "You, on Discord",
      "A chat",
      "Not known",
    ]);
  });

  it("says use in words, and nothing while never", () => {
    expect([undefined, 0, 1, 41, 1200].map(usedWords)).toEqual([null, null, "used once", "used 41 times", "used 1,200 times"]);
  });
});

describe("where a claim applies", () => {
  it("is one place under either of a blob's names, and a slug with its prefix twice is one project", () => {
    expect(canonicalScope("agent:recap")).toBe("project:blob:recap");
    expect(canonicalScope("project:project:trip")).toBe("project:trip");
    expect(canonicalScope(undefined)).toBe("global");
    expect(placeWords("global")).toBe("Everywhere");
    expect(placeWords("project:trip", new Map([["trip", "Lisbon trip"]]))).toBe("Lisbon trip");
    expect(placeWords("project:trip")).toBe("Trip");
    expect(placeWords("caller:resume-ops")).toBe("The app resume-ops");
    expect(placeWords("caller:resume-ops (2)#7")).toBe("The app resume-ops (2)");
  });

  it("keeps the id the store gave it, else its place and key", () => {
    expect(claimId(fact({ id: 42 }))).toBe("42");
    expect(claimId({ key: "city", scope: "project:project:trip" })).toBe("project:trip/city");
    expect(keyWords("bakery.hours.weekend")).toBe("Bakery hours weekend");
    expect(splitTags(" bakery, , pricing,bakery ")).toEqual(["bakery", "pricing"]);
  });
});

describe("what a filter shows", () => {
  it("narrows by pinned, preference, a tag, words over key, value and tags, and the claims an address names", () => {
    const pinned = fact({ id: 1, pinned: true });
    const pref = fact({ id: 2, kind: "preference", tags: ["profile"], value: "Short replies" });
    expect(claimShown(pinned, { ...ALL, filter: "pinned" })).toBe(true);
    expect(claimShown(pref, { ...ALL, filter: "pinned" })).toBe(false);
    expect(claimShown(pref, { ...ALL, filter: "preference" })).toBe(true);
    expect(claimShown(pref, { ...ALL, tag: "profile" })).toBe(true);
    expect(claimShown(pinned, { ...ALL, tag: "profile" })).toBe(false);
    expect(claimShown(pref, { ...ALL, words: "SHORT" })).toBe(true);
    expect(claimShown(pref, { ...ALL, words: "prof" })).toBe(true);
    expect(claimShown(pinned, { ...ALL, words: "budget" })).toBe(true);
    expect(claimShown(pinned, { ...ALL, only: new Set([2]) })).toBe(false);
    expect(claimShown(fact({ id: undefined }), { ...ALL, only: new Set([1]) })).toBe(false);
  });

  it("shows no claims under To decide: its questions stand alone", () => {
    expect(claimShown(fact(), { ...ALL, filter: "decide" })).toBe(false);
  });
});

describe("a change, as words", () => {
  it("cuts what both say to an ellipsis and keeps a couple of words before the change", () => {
    expect(wordDiff("Butter and milk come from Valley Dairy; order by Friday.", "Butter and milk come from Valley Dairy; order by Thursday noon.")).toEqual({ was: "…order by Friday.", now: "…order by Thursday noon." });
    expect(wordDiff("Open 8 to 2 on weekends.", "Open 8 to 3 on weekends.")).toEqual({ was: "…8 to 2…", now: "…8 to 3…" });
    expect(wordDiff("Lisbon", "Porto")).toEqual({ was: "Lisbon", now: "Porto" });
  });
});
