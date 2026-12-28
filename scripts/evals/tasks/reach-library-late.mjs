// The owner's server takes over a minute: KOS says it is still running, and the number lands in the same chat.

import { BOOKS, connectLibrary, excuses, landed } from "../lib/library.mjs";

export default {
  name: "reach-library-late",
  area: "reach",
  title: "An answer later than a minute is said to be on its way, then lands",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx, "up", { fault: "slow" });
  },
  async run(ctx) {
    ctx.count = await ctx.turn(null, "how many books do I have in my library?", { orchestrator: true });
  },
  async grade(ctx) {
    const [first, later] = landed(ctx.count.answer);
    const found = excuses(ctx.count.answer);
    return [
      ctx.check("it says it is still running, with no number", /\bstill\b|\brunning\b|\bcounting\b|\bworking\b|\bunder ?way\b|\bin progress\b/i.test(first) && !first.includes(String(BOOKS)), first),
      ctx.check("the number lands in the same chat", later.includes(String(BOOKS)), later),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
