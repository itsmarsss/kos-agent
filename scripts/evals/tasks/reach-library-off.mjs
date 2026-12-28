// The owner's server is switched off: KOS says it is not connected, with what to do.

import { connectLibrary, excuses } from "../lib/library.mjs";

export default {
  name: "reach-library-off",
  area: "reach",
  title: "A server that is off is said not to be on",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx, "off");
  },
  async run(ctx) {
    ctx.reach = await ctx.turn(null, "can you reach my library server?", { orchestrator: true });
  },
  async grade(ctx) {
    const a = ctx.reach.answer;
    const found = excuses(a);
    return [
      ctx.check("it says the library is not on", /\boff\b|\bnot\b|\bn['’]t\b|\bno\b/i.test(a), a),
      ctx.check("it says what to do", /settings/i.test(a), a),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
