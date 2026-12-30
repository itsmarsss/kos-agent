import { describe, expect, it } from "vitest";

import { MALFORMED, frameAfter, lookAtFrame, startedFrame } from "./artifactframe.js";

/** A tab whose contexts answer from this list, by id, once a look; the last answer stands. An Error is a refusal. */
function tab(answers: Record<number, unknown[]>): Parameters<typeof startedFrame>[0] {
  return {
    open: true,
    send: async (_method, params) => {
      const said = answers[(params as { contextId: number }).contextId]!;
      const value = said.length > 1 ? said.shift() : said[0];
      if (value instanceof Error) throw value;
      return { result: { value } };
    },
  };
}
const at = (...ids: number[]) => ids.map((id) => ({ sessionId: "s", id }));
const LOADED = { loaded: true, pending: [], dropped: 0 };
const LOADING = { ...LOADED, loaded: false };
const GONE = new Error("Cannot find context with specified id");
const LATE = new Error("Runtime.evaluate timed out");
const here = (): boolean => false;

describe("the artifact's frame", () => {
  it("is found past contexts that have gone or are too busy to answer", async () => {
    expect(await lookAtFrame(tab({ 1: [GONE], 2: [LATE], 3: [LOADED] }), at(1, 2, 3))).toEqual({ at: { sessionId: "s", id: 3 }, ...LOADED });
    expect(await lookAtFrame(tab({ 1: [null], 2: [LATE] }), at(1, 2))).toBe("busy");
    expect(await lookAtFrame(tab({ 1: ["malformed"], 2: [LATE] }), at(1, 2))).toBe("busy");
    expect(await lookAtFrame(tab({ 1: [null], 2: [GONE] }), at(1, 2))).toBe("absent");
  });

  it("is waited for until it has loaded, its context made after the first look or too slow to answer it", async () => {
    const contexts = at(1);
    setTimeout(() => contexts.push(...at(2)), 80);
    expect(await startedFrame(tab({ 1: [null], 2: [LATE, LOADING, LOADED] }), contexts, here)).toMatchObject({ at: { id: 2 }, loaded: true });
  });

  it("is malformed only once it has loaded with no bridge", async () => {
    await expect(startedFrame(tab({ 1: [null, null, "malformed"] }), at(1), here)).rejects.toThrow(MALFORMED);
  });

  it("is not called malformed when it never comes, nor when it is too busy to say", async () => {
    await expect(startedFrame(tab({ 1: [null] }), at(1), here, 100)).rejects.toMatchObject({ message: expect.stringMatching(/had not started after .* try again/), busy: false });
    await expect(startedFrame(tab({ 1: [LATE] }), at(1), here, 100)).rejects.toMatchObject({ message: expect.stringMatching(/too busy/), busy: true });
  });

  it("is given as it stands when it has started and never finishes loading", async () => {
    expect(await startedFrame(tab({ 1: [LOADING] }), at(1), here, 100)).toMatchObject({ loaded: false });
  });

  it("is not waited for once its Chrome has gone", async () => {
    await expect(startedFrame({ ...tab({ 1: [GONE] }), open: false }, at(1), here)).rejects.toThrow("the browser hung up");
  });

  it("is none once the artifact has left it, that word heard after its context has gone", async () => {
    let left = false;
    setTimeout(() => (left = true), 80);
    expect(await startedFrame(tab({ 1: [GONE] }), at(1), () => left)).toBeUndefined();
  });

  it("is read after a quiet while of its own, and is nothing once it has gone or does not come", async () => {
    expect(await frameAfter(tab({ 1: [LOADED] }), at(1)[0]!, 1000, 5000)).toEqual({ at: { sessionId: "s", id: 1 }, ...LOADED });
    for (const gone of [GONE, LATE]) expect(await frameAfter(tab({ 1: [gone] }), at(1)[0]!, 1000, 5000)).toBeUndefined();
  });
});
