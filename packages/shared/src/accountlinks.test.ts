import { describe, expect, it } from "vitest";

import { adminConsentUrl, deviceLoginUrl, googleSignInUrl, outlookEventUrl, signInUrlOf } from "./accountlinks.js";

const JUNK = ["javascript:alert(1)", "-a Calculator", "not a url", undefined, 42];

describe("a Google sign-in address", () => {
  it("is https on accounts.google.com, and nothing else", () => {
    const ok = "https://accounts.google.com/o/oauth2/auth?client_id=1&state=s";
    expect(googleSignInUrl(ok)).toBe(ok);
    for (const bad of [
      "http://accounts.google.com/o/oauth2/auth",
      "https://accounts.google.com.evil.example/o/oauth2/auth",
      "https://evil.example/?u=https://accounts.google.com/",
      "https://user:pw@accounts.google.com/",
      "https://accounts.google.com:8443/",
      ...JUNK,
    ])
      expect(googleSignInUrl(bad)).toBeUndefined();
  });
});

describe("Microsoft's device login", () => {
  it("is microsoft.com/devicelogin or login.microsoft.com/device, and nothing else", () => {
    for (const ok of ["https://microsoft.com/devicelogin", "https://www.microsoft.com/devicelogin", "https://login.microsoft.com/device"]) expect(deviceLoginUrl(ok)).toBe(ok);
    for (const bad of [
      "http://microsoft.com/devicelogin",
      "https://microsoft.com/devicelogin/evil",
      "https://microsoft.com.evil.example/devicelogin",
      "https://evil.example/devicelogin",
      "https://a:b@microsoft.com/devicelogin",
      "https://login.microsoft.com/other",
      ...JUNK,
    ])
      expect(deviceLoginUrl(bad)).toBeUndefined();
  });

  it("is told apart by provider: a Google page is never Microsoft's sign-in", () => {
    expect(signInUrlOf("microsoft", "https://accounts.google.com/o/oauth2/auth")).toBeUndefined();
    expect(signInUrlOf("google", "https://microsoft.com/devicelogin")).toBeUndefined();
    expect(signInUrlOf("microsoft", "https://microsoft.com/devicelogin")).toBe("https://microsoft.com/devicelogin");
  });
});

describe("an admin-consent address", () => {
  it("is Microsoft's own adminconsent page", () => {
    const ok = "https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=1&scope=x";
    expect(adminConsentUrl(ok)).toBe(ok);
    expect(adminConsentUrl("https://login.microsoftonline.com/3f9a0c12-de00-4b1a-9c3d-0123456789ab/v2.0/adminconsent?client_id=1")).toBeDefined();
    for (const bad of ["https://login.microsoftonline.com/common/oauth2/authorize", "https://evil.example/organizations/v2.0/adminconsent", "http://login.microsoftonline.com/organizations/v2.0/adminconsent", ...JUNK])
      expect(adminConsentUrl(bad)).toBeUndefined();
  });
});

describe("an Outlook event's link", () => {
  it("is on Outlook's own web hosts, and nothing else", () => {
    for (const ok of ["https://outlook.live.com/calendar/item/AAMk", "https://outlook.office.com/calendar/item/AAMk", "https://outlook.office365.com/owa/?itemid=AAMk"]) expect(outlookEventUrl(ok)).toBe(ok);
    for (const bad of ["http://outlook.live.com/calendar", "https://outlook.live.com.evil.example/", "https://evil.example/?u=outlook.live.com", "https://u:p@outlook.office.com/", "https://teams.microsoft.com/l/meetup-join/x", ...JUNK])
      expect(outlookEventUrl(bad)).toBeUndefined();
  });
});
