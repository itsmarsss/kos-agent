import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { callbackPath, deliverCallback, stateOf } from "./callback.js";

const STATE = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";
const CODE = "4/0AeanS0ZexampleCodeThatIsLongEnough_abc-123";
const SIGN_IN = `https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=123&state=${STATE}&access_type=offline`;
const PORT = 4327;
const back = (query: string, base = `http://localhost:${PORT}/oauth2callback`): string => `${base}?${query}`;
const GOOD = `state=${STATE}&code=${encodeURIComponent(CODE)}&scope=email%20openid%20https://www.googleapis.com/auth/gmail.readonly&authuser=0&prompt=consent&iss=https://accounts.google.com`;

describe("a pasted Google return address", () => {
  it("is taken as Google sends it, from localhost or 127.0.0.1, and rebuilt from its own parameters alone", () => {
    const path = callbackPath(`  ${back(GOOD)}\n`, PORT, SIGN_IN);
    expect(path.startsWith("/oauth2callback?")).toBe(true);
    const params = new URLSearchParams(path.split("?")[1]);
    expect(params.get("code")).toBe(CODE);
    expect(params.get("state")).toBe(STATE);
    expect(callbackPath(back(`${GOOD}&hd=school.edu`, `http://127.0.0.1:${PORT}/oauth2callback`), PORT, SIGN_IN)).toContain("hd=school.edu");
    expect(stateOf(SIGN_IN)).toBe(STATE);
  });

  it("is refused for another sign-in's state, or none", () => {
    expect(() => callbackPath(back(GOOD.replace(STATE, "ffffffffffffffffffffffffffffffff")), PORT, SIGN_IN)).toThrow(/another sign-in/);
    expect(() => callbackPath(back(`code=${encodeURIComponent(CODE)}`), PORT, SIGN_IN)).toThrow(/another sign-in/);
    expect(() => callbackPath(back(GOOD), PORT, "https://accounts.google.com/o/oauth2/auth?client_id=123")).toThrow(/no state/);
  });

  it("is refused on any other host, scheme, port or path", () => {
    for (const base of [
      `http://evil.example:${PORT}/oauth2callback`,
      `http://localhost.evil.example:${PORT}/oauth2callback`,
      `http://0.0.0.0:${PORT}/oauth2callback`,
      `http://[::1]:${PORT}/oauth2callback`,
      `https://localhost:${PORT}/oauth2callback`,
      `http://localhost:8000/oauth2callback`,
      `http://localhost/oauth2callback`,
      `http://user:pw@localhost:${PORT}/oauth2callback`,
    ]) {
      expect(() => callbackPath(back(GOOD, base), PORT, SIGN_IN), base).toThrow(/return address/);
    }
    for (const path of ["/oauth2callback/", "/attachments/x", "/oauth2callback/../attachments", "/OAUTH2CALLBACK", "/"]) {
      expect(() => callbackPath(back(GOOD, `http://localhost:${PORT}${path}`), PORT, SIGN_IN), path).toThrow(/return address/);
    }
    expect(() => callbackPath(`${back(GOOD)}#frag`, PORT, SIGN_IN)).toThrow(/return address/);
  });

  it("is refused with a parameter Google does not send, one named twice, or a value not of Google's shape", () => {
    expect(() => callbackPath(back(`${GOOD}&redirect=https://evil.example`), PORT, SIGN_IN)).toThrow(/does not send/);
    expect(() => callbackPath(back(`${GOOD}&code=${encodeURIComponent(CODE)}`), PORT, SIGN_IN)).toThrow(/twice/);
    expect(() => callbackPath(back(`${GOOD}&state=${STATE}`), PORT, SIGN_IN)).toThrow(/twice/);
    expect(() => callbackPath(back(GOOD.replace(encodeURIComponent(CODE), "a%0Ab<script>")), PORT, SIGN_IN)).toThrow(/code is not one Google gives/);
    expect(() => callbackPath(back(GOOD.replace("iss=https://accounts.google.com", "iss=https://evil.example")), PORT, SIGN_IN)).toThrow(/iss/);
    expect(() => callbackPath(back(`state=${STATE}`), PORT, SIGN_IN)).toThrow(/no sign-in code/);
    expect(() => callbackPath(back(`error=access_denied&state=${STATE}`), PORT, SIGN_IN)).toThrow(/did not sign you in/);
  });

  it("is refused when it is not an address, or too long, and never repeats what was pasted", () => {
    for (const pasted of [undefined, 42, "", "not a url", back(`${GOOD}&scope=${"a".repeat(5000)}`)]) {
      let said = "";
      try {
        callbackPath(pasted, PORT, SIGN_IN);
      } catch (err) {
        said = (err as Error).message;
      }
      expect(said).not.toBe("");
    }
    for (const pasted of [back(GOOD.replace(STATE, "ffffffffffffffffffffffffffffffff")), back(`${GOOD}&x=${CODE}`), back(GOOD, `http://evil.example:${PORT}/oauth2callback`)]) {
      expect(() => callbackPath(pasted, PORT, SIGN_IN)).toThrow();
      try {
        callbackPath(pasted, PORT, SIGN_IN);
      } catch (err) {
        expect((err as Error).message).not.toContain(CODE);
        expect((err as Error).message).not.toContain("4/0A");
      }
    }
  });
});

describe("delivering it", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  const listen = (answer: (req: IncomingMessage) => number): Promise<{ port: number; seen: IncomingMessage[] }> => {
    const seen: IncomingMessage[] = [];
    server = createServer((req, res) => {
      seen.push(req);
      res.statusCode = answer(req);
      res.end("<html>Authentication page</html>");
    });
    return new Promise((done) => server!.listen(0, "127.0.0.1", () => done({ port: (server!.address() as AddressInfo).port, seen })));
  };

  it("goes to 127.0.0.1 named as localhost, and says whether the server took it", async () => {
    const { port, seen } = await listen((req) => (req.url?.includes("code=") ? 200 : 400));
    const path = callbackPath(back(GOOD, `http://localhost:${port}/oauth2callback`), port, SIGN_IN);
    expect(await deliverCallback(port, path)).toEqual({ ok: true, status: 200 });
    expect(seen[0]).toMatchObject({ method: "GET", url: path, headers: { host: `localhost:${port}` } });
    expect(await deliverCallback(port, "/oauth2callback?state=x")).toEqual({ ok: false, status: 400 });
  });

  it("fails in words of its own when nothing listens", async () => {
    const { port } = await listen(() => 200);
    await new Promise<void>((done) => server!.close(() => done()));
    server = undefined;
    await expect(deliverCallback(port, `/oauth2callback?code=${encodeURIComponent(CODE)}`)).rejects.toThrow(/^the sign-in's server is not listening/);
  });
});
