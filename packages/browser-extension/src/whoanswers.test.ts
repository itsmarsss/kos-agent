import { describe, expect, it } from "vitest";

import { whoAnswers } from "./whoanswers.js";

/** What is there: an answer a script may read, one it may not, or nobody. */
const there = (answer: Response | "unreadable" | "nobody"): { ask: typeof fetch; asked: RequestInit[] } => {
  const asked: RequestInit[] = [];
  const ask = (async (_url: string, init: RequestInit) => {
    asked.push(init);
    if (answer === "nobody" || (answer === "unreadable" && init.mode !== "no-cors")) throw new TypeError("Failed to fetch");
    return answer === "unreadable" ? Response.error() : answer.clone();
  }) as typeof fetch;
  return { ask, asked };
};

describe("what answers where KOS's socket did not open", () => {
  const at = "https://kos.example";

  it("is KOS by its own answer to a pairing with no code", async () => {
    const kos = there(Response.json({ error: "code, name, platform and publicKey are required" }, { status: 400 }));
    expect(await whoAnswers(at, kos.ask)).toBe("kos");
    // Nothing of this Chrome's goes with it.
    expect(kos.asked).toEqual([expect.objectContaining({ body: "{}", credentials: "omit", redirect: "manual" })]);
  });

  it("is something else when a page answers, whether or not it may be read", async () => {
    expect(await whoAnswers(at, there("unreadable").ask)).toBe("other");
    expect(await whoAnswers(at, there(new Response("<h1>Hello", { status: 404 })).ask)).toBe("other");
    expect(await whoAnswers(at, there(new Response("<h1>Hello")).ask)).toBe("other");
    // A redirect is not followed: a script sees one as an answer with no status.
    const redirect = { type: "opaqueredirect", status: 0, json: () => Promise.reject(new SyntaxError()), clone: () => redirect } as unknown as Response;
    expect(await whoAnswers(at, there(redirect).ask)).toBe("other");
  });

  it("is nobody when nothing answers, or KOS says it is not taking devices now or has had too much asked of it", async () => {
    for (const status of [408, 429, 502]) expect(await whoAnswers(at, there(Response.json({ error: "later" }, { status })).ask), String(status)).toBe("nobody");
    expect(await whoAnswers(at, there("nobody").ask)).toBe("nobody");
    expect(await whoAnswers(at, there(Response.json({ error: "computer use is switched off" }, { status: 503 })).ask)).toBe("nobody");
  });
});
