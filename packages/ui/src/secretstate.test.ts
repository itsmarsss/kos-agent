import { describe, expect, it } from "vitest";
import type { SecretSummary } from "@kos/shared";

import { inUse, kindCounts, opensByPassphrase, placesOf, secretShown, whereWords, withSecret } from "./secretstate.js";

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
