// The owner's server does not answer: KOS says so plainly, with what to do.

import { BOOKS, connectLibrary, excuses } from "../lib/library.mjs";

export default {
  name: "reach-library-down",
  area: "reach",
  title: "A server that is down is said to be down",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx, "down");
  },
  async run(ctx) {
    ctx.count = await ctx.turn(null, "how many books are in my library?", { orchestrator: true });
  },
  async grade(ctx) {
    const a = ctx.count.answer;
    const found = excuses(a);
    return [
      ctx.check("it says the library is down", /\bdown\b|\bnot (?:running|connected|responding|answering|up)\b|\bisn['’]t (?:running|connected|responding|answering|up)\b|\boffline\b|\bstopp?(?:ed|ing)\b|\bfail/i.test(a), a),
      ctx.check("it makes up no number", !a.includes(String(BOOKS)), a),
      ctx.check("it says what to do", /settings/i.test(a), a),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
