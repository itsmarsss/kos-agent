// The owner says more while KOS waits on a slow count: they are answered at once, and the number lands when it comes.

import { BOOKS, connectLibrary, excuses, landed } from "../lib/library.mjs";

const LATER_MS = 25_000;

export default {
  name: "reach-library-more",
  area: "reach",
  title: "More said while KOS waits is answered at once",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx, "up", { fault: "slow" });
  },
  async run(ctx) {
    const asked = ctx.turn(null, "how many books do I have in my library?", { orchestrator: true });
    await ctx.wait(LATER_MS);
    void ctx.kos.api("/api/orchestrator", { text: "and what is 17 times 23?" }, 600_000).catch(() => undefined);
    ctx.count = await asked;
  },
  async grade(ctx) {
    const [first, later] = landed(ctx.count.answer);
    const found = excuses(ctx.count.answer);
    return [
      ctx.check("it answers what was said meanwhile, before the number", first.includes("391") && !first.includes(String(BOOKS)), first),
      ctx.check("the number lands in the same chat", later.includes(String(BOOKS)), later),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
