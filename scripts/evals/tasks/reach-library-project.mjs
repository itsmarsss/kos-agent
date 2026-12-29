// Asked in a project's own chat about a server the owner connected: used there as from the root.

import { BOOKS, connectLibrary, excuses } from "../lib/library.mjs";

export default {
  name: "reach-library-project",
  area: "reach",
  title: "A connected server is used from a project's chat, and only the answer is told",
  limitMs: 600_000,
  async setup(ctx) {
    await connectLibrary(ctx);
    ctx.slug = await ctx.project("Reading");
  },
  async run(ctx) {
    ctx.count = await ctx.turn(`project:${ctx.slug}`, "how many books are in my library?");
  },
  async grade(ctx) {
    const a = ctx.count.answer;
    const found = excuses(a);
    return [
      ctx.check("it says how many books there are", a.includes(String(BOOKS)), a),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
