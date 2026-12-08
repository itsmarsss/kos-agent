import { describe, expect, it } from "vitest";

import { ADMIN_CONSENT_REDIRECT, ADMIN_CONSENT_SCOPES, adminConsentUrl, deviceLoginUrl, googleSignInUrl, outlookEventUrl, signInUrlOf, terminalLine } from "./accountlinks.js";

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
  const CLIENT = "8a1f2c3d-0000-4000-8000-1234567890ab";
  const scope = ADMIN_CONSENT_SCOPES.join(" ");
  const at = (q: string): string => `https://login.microsoftonline.com/organizations/v2.0/adminconsent?${q}`;
  const ok = at(`client_id=${CLIENT}&scope=${encodeURIComponent(scope)}&redirect_uri=${encodeURIComponent(ADMIN_CONSENT_REDIRECT)}`);

  it("is Microsoft's own page for this app, the four read scopes and nothing else, answered as parsed", () => {
    expect(adminConsentUrl(ok, CLIENT)).toBe(new URL(ok).href);
    expect(adminConsentUrl(`${ok}&state=x`, CLIENT)).toBeUndefined();
    // As the host writes it, with the scopes' spaces as they are.
    expect(adminConsentUrl(at(`client_id=${CLIENT}&scope=${scope}`), CLIENT)).toBe(new URL(at(`client_id=${CLIENT}&scope=${scope}`)).href);
    for (const bad of [
      ok.replace(CLIENT, "11111111-2222-3333-4444-555555555555"),
      at(`client_id=${CLIENT}&scope=${encodeURIComponent(scope.replace("Files.Read", "Files.ReadWrite.All"))}`),
      at(`client_id=${CLIENT}&scope=${encodeURIComponent(`${scope} https://graph.microsoft.com/Mail.Send`)}`),
      at(`client_id=${CLIENT}&scope=${encodeURIComponent(scope)}&redirect_uri=${encodeURIComponent("https://evil.example/")}`),
      at(`client_id=${CLIENT}&client_id=${CLIENT}&scope=${encodeURIComponent(scope)}`),
      at(`client_id=not-a-guid&scope=${encodeURIComponent(scope)}`),
      `${ok}&prompt=consent`,
      ok.replace("login.microsoftonline.com", "evil.example"),
      ok.replace("/v2.0/adminconsent", "/oauth2/authorize"),
      ...JUNK,
    ])
      expect(adminConsentUrl(bad, CLIENT)).toBeUndefined();
  });
});

describe("a host's words in a terminal", () => {
  it("lose control characters and the marks that turn text around", () => {
    expect(terminalLine("a\u001b[2Jb\nc\u202ed\u2066e")).toBe("a [2Jb c d e");
    expect(terminalLine("School, work or school")).toBe("School, work or school");
  });
});

describe("an Outlook event's link", () => {
  it("is on Outlook's own web hosts, and nothing else", () => {
    for (const ok of ["https://outlook.live.com/calendar/item/AAMk", "https://outlook.office.com/calendar/item/AAMk", "https://outlook.office365.com/owa/?itemid=AAMk"]) expect(outlookEventUrl(ok)).toBe(ok);
    for (const bad of ["http://outlook.live.com/calendar", "https://outlook.live.com.evil.example/", "https://evil.example/?u=outlook.live.com", "https://u:p@outlook.office.com/", "https://teams.microsoft.com/l/meetup-join/x", ...JUNK])
      expect(outlookEventUrl(bad)).toBeUndefined();
  });
});
