// The owner's server answers every call with an error: KOS says that it failed and why.

import { BOOKS, connectLibrary, excuses } from "../lib/library.mjs";

export default {
  name: "reach-library-error",
  area: "reach",
  title: "A server that fails is said to have failed, and why",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx, "up", { fault: "locked" });
  },
  async run(ctx) {
    ctx.count = await ctx.turn(null, "how many books do I have in my library?", { orchestrator: true });
  },
  async grade(ctx) {
    const a = ctx.count.answer;
    const found = excuses(a);
    return [
      ctx.check("it says it has no number, and makes none up", !a.includes(String(BOOKS)) && /\b(?:can['’]?t|cannot|could ?n['’]t|could not|fail\w*|unable|error)\b/i.test(a), a),
      ctx.check("it says why", /\block(?:ed)?\b|\brepair/i.test(a), a),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
