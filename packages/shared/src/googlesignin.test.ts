import { describe, expect, it } from "vitest";

import { googleSignInUrl } from "./googlesignin.js";

describe("a Google sign-in address", () => {
  it("is https on accounts.google.com, and nothing else", () => {
    const ok = "https://accounts.google.com/o/oauth2/auth?client_id=1&state=s";
    expect(googleSignInUrl(ok)).toBe(ok);
    for (const bad of [
      "http://accounts.google.com/o/oauth2/auth",
      "https://accounts.google.com.evil.example/o/oauth2/auth",
      "https://evil.example/?u=https://accounts.google.com/",
      "https://user:pw@accounts.google.com/",
      "javascript:alert(1)",
      "-a Calculator",
      "not a url",
      undefined,
      42,
    ])
      expect(googleSignInUrl(bad)).toBeUndefined();
  });
});
