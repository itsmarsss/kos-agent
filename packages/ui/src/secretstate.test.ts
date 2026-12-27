import { describe, expect, it } from "vitest";
import type { SecretSummary } from "@kos/shared";

import { askChangeWords, askWidens, inUse, kindCounts, lockedWords, opensByPassphrase, placeChangeWords, placesAdded, placesOf, secretShown, unlocksWords, whereWords, withSecret, type AskRule } from "./secretstate.js";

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
    expect(whereWords(none.use)).toBe("Not in use");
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

  it("names a Mac as a way in only while it is paired", () => {
    const both = { state: "locked", slots: ["passphrase", "device"], scrubbed: 0 } as const;
    expect(unlocksWords({ ...both, slots: [...both.slots], devices: [{ id: "s2", name: "Studio Mac" }] })).toBe("At login on Studio Mac, or by passphrase");
    expect(unlocksWords({ ...both, slots: [...both.slots], devices: [{ id: "s2", name: "Studio Mac", standing: "unpaired" }] })).toBe("By passphrase");
    expect(unlocksWords({ ...both, slots: [...both.slots], devices: [{ id: "s2", name: "Studio Mac", standing: "unseen" }] })).toBe("By passphrase");
  });

  it("says nothing while it only waits, and else the one thing there is to know", () => {
    expect(lockedWords({ state: "locked", slots: ["passphrase"], scrubbed: 0 })).toBeNull();
    expect(lockedWords({ state: "locked", slots: ["passphrase"], scrubbed: 0, masking: "the scrub index does not read" })).toBe("Unlock to repair masking.");
    expect(lockedWords({ state: "locked", slots: ["passphrase", "device"], scrubbed: 0, atLogin: "KOS for Mac did not open the vault (Studio Mac: it is asleep)" })).toBe("KOS for Mac did not open the vault (Studio Mac: it is asleep).");
    expect(lockedWords({ state: "locked", slots: ["keyfile"], scrubbed: 0, problem: "the key file does not open this vault" })).toBe("No passphrase is set. The key file does not open this vault.");
    expect(lockedWords({ state: "locked", slots: ["keyfile"], scrubbed: 0 })).toBe("No passphrase is set. Its key file opens it.");
    expect(lockedWords({ state: "locked", slots: [], scrubbed: 0, problem: "the vault file does not read." })).toBe("The vault file does not read.");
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
    // How a key is sent is said beside a change of hosts, not only alone.
    expect(placeChangeWords({ ...none, http: { hosts: [] } }, { ...none, http: { hosts: ["api.example.com"], as: "basic" } })).toBe("may now be used on api.example.com; sent as basic auth");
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
