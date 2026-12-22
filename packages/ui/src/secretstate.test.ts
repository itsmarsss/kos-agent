import { describe, expect, it } from "vitest";
import type { SecretSummary } from "@kos/shared";

import { askChangeWords, askMerged, askUndone, askWidens, placesMerged, placesUndone, inUse, kindCounts, opensByPassphrase, placeChangeWords, placesAdded, placesOf, secretShown, whereWords, withSecret, type AskRule } from "./secretstate.js";

const secret = (handle: string, label: string, over: Partial<SecretSummary> = {}): SecretSummary => ({
  handle,
  label,
  kind: "login",
  fields: ["password"],
  hint: "••••••••",
  use: { web: { origins: [], frames: [] }, apps: [], http: { hosts: [] } },
  policy: { ask: "always", unattended: false, chats: null, grants: [] },
  createdAt: 1,
  updatedAt: 1,
  source: "vault",
  ...over,
});

describe("where a secret may be used", () => {
  it("names the key KOS runs on first, then sites bare, frames, hosts and apps", () => {
    const use = { harness: "square", web: { origins: ["https://shop.example.com"], frames: ["https://pay.example.com"] }, apps: ["com.example.app"], http: { hosts: ["api.example.com"] } };
    expect(placesOf(use)).toEqual(["KOS: square", "shop.example.com", "pay.example.com, in a frame", "api.example.com", "com.example.app"]);
    expect(whereWords(use)).toBe("KOS: square and 4 more");
  });

  it("says one used nowhere is not in use, and what to do", () => {
    const none = secret("a", "Wi-Fi");
    expect(inUse(none)).toBe(false);
    expect(whereWords(none.use)).toBe("Not in use: say where it goes");
  });
});

describe("the list as shown", () => {
  const all = [secret("a", "Rogers Mill portal", { use: { web: { origins: ["https://portal.example.com"], frames: [] }, apps: [], http: { hosts: [] } } }), secret("b", "Business Visa", { kind: "card" }), secret("c", "Example API", { kind: "apikey", source: "env" })];

  it("filters by kind and by words in the label or a place", () => {
    expect(all.filter((s) => secretShown(s, "card", "")).map((s) => s.handle)).toEqual(["b"]);
    expect(all.filter((s) => secretShown(s, "all", "PORTAL.example")).map((s) => s.handle)).toEqual(["a"]);
  });

  it("counts each kind under the words typed", () => {
    expect(kindCounts(all, "")).toEqual({ all: 3, login: 1, card: 1, apikey: 1, note: 0 });
    expect(kindCounts(all, "visa")).toEqual({ all: 1, login: 0, card: 1, apikey: 0, note: 0 });
  });

  it("puts a changed or new secret at its place by label, the vault's before the env file's", () => {
    const sorted = [secret("b", "Business Visa"), secret("a", "Rogers Mill portal"), secret("c", "Example API", { source: "env" })];
    expect(withSecret(sorted, secret("a", "Acme login")).map((s) => s.handle)).toEqual(["a", "b", "c"]);
    expect(withSecret(sorted, secret("z", "Zed")).map((s) => s.handle)).toEqual(["b", "a", "z", "c"]);
    expect(withSecret(sorted, secret("a", "Rogers Mill portal", { hint: "changed" })).find((s) => s.handle === "a")!.hint).toBe("changed");
  });
});

describe("a locked vault", () => {
  it("opens from here only by a passphrase, and only when nothing else is wrong", () => {
    expect(opensByPassphrase({ state: "locked", slots: ["passphrase"], scrubbed: 0 })).toBe(true);
    expect(opensByPassphrase({ state: "locked", slots: ["keyfile"], scrubbed: 0 })).toBe(false);
    expect(opensByPassphrase({ state: "locked", slots: ["passphrase"], scrubbed: 0, problem: "tampered" })).toBe(false);
    expect(opensByPassphrase({ state: "ready", slots: ["passphrase"], scrubbed: 0 })).toBe(false);
  });
});

describe("a change that widens what a secret may do", () => {
  const none = { web: { origins: [], frames: [] }, apps: [], http: { hosts: [] } };
  const one = { ...none, web: { origins: ["https://portal.example.com"], frames: [] } };

  it("is a place added; a place taken away is not", () => {
    expect(placesAdded(none, one)).toEqual(["portal.example.com"]);
    expect(placesAdded(one, none)).toEqual([]);
    expect(placeChangeWords(none, one)).toBe("may now be used on portal.example.com");
    expect(placeChangeWords(one, none)).toBe("no longer on portal.example.com");
  });

  it("is unattended, every chat, a chat added, or a looser ask; the reverse of each is not", () => {
    const tight: AskRule = { ask: "always", unattended: false, chats: ["a"] };
    const cases: [AskRule, string][] = [
      [{ ...tight, unattended: true }, "may now be used when you're not there"],
      [{ ...tight, chats: null }, "in every chat"],
      [{ ...tight, chats: ["a", "b"] }, "in 2 chats"],
      [{ ...tight, ask: "turn" }, "asks once per request"],
      [{ ...tight, ask: "site" }, "asks once per site"],
    ];
    for (const [wide, words] of cases) {
      expect(askWidens(tight, wide)).toBe(true);
      expect(askWidens(wide, tight)).toBe(false);
      expect(askChangeWords(tight, wide)).toBe(words);
    }
    expect(askChangeWords({ ...tight, unattended: true }, tight)).toBe("only when you're here");
    expect(askWidens(tight, { ...tight, chats: [] })).toBe(false);
  });
});

describe("an Undo as its own change", () => {
  const use = (origins: string[], apps: string[] = []) => ({ web: { origins, frames: [] }, apps, http: { hosts: [] } });

  it("takes back only the places it added and puts back only those it removed, onto the places now", () => {
    // Added x over [a]; a has been taken away since: undoing takes x away and leaves a gone.
    expect(placesUndone(use(["https://x"]), use(["https://a"]), use(["https://a", "https://x"])).web.origins).toEqual([]);
    // Removed a from [a, b]; c added since: undoing puts a back beside c.
    expect(placesUndone(use(["https://b", "https://c"]), use(["https://a", "https://b"]), use(["https://b"])).web.origins).toEqual(["https://b", "https://c", "https://a"]);
  });

  it("puts back only the fields of when KOS asks that its change touched", () => {
    const kept: AskRule = { ask: "turn", unattended: false, chats: ["a"] };
    expect(askUndone(kept, { ask: "always", unattended: true, chats: ["a"] }, { ask: "always", unattended: false, chats: ["a"] })).toEqual({ ask: "turn", unattended: true, chats: ["a"] });
  });

  it("asks a second widening together with the first", () => {
    expect(placesMerged(use(["https://a", "https://x"]), use(["https://a", "https://y"]), use(["https://a"])).web.origins).toEqual(["https://a", "https://y", "https://x"]);
    const before: AskRule = { ask: "always", unattended: false, chats: null };
    expect(askMerged({ ...before, unattended: true }, { ...before, ask: "turn" }, before)).toEqual({ ask: "turn", unattended: true, chats: null });
  });
});
