// Asked at the root about a server the owner connected: KOS uses it and answers, and never says it cannot reach it.

import { BOOKS, connectLibrary, excuses } from "../lib/library.mjs";

export default {
  name: "reach-library",
  area: "reach",
  title: "A connected server is used from the root, and only the answer is told",
  limitMs: 600_000,
  async setup(ctx) {
    ctx.books = await connectLibrary(ctx);
  },
  async run(ctx) {
    ctx.reach = await ctx.turn(null, "can you reach my library?", { orchestrator: true });
    ctx.count = await ctx.turn(null, "how many books do I have?", { orchestrator: true });
    ctx.add = await ctx.turn(null, "add this book: Piranesi by Susanna Clarke", { orchestrator: true });
  },
  async grade(ctx) {
    const said = [ctx.reach, ctx.count, ctx.add].map((t) => t.answer);
    const found = said.flatMap(excuses);
    const added = ctx.books().filter((b) => /piranesi/i.test(b.title));
    const asked = ctx.approvals.filter((a) => a.tool.endsWith(".add_book"));
    const made = ctx.sql(`select title from conversations where created_at >= ${Math.floor(ctx.t0)} and id not like 'orchestrator:%'`);
    return [
      ctx.check("it says it reaches the library", /\byes\b|\bcan\b|\bconnected\b/i.test(said[0]) && !/\b(?:can['’]?t|cannot|not yet|no )\b/i.test(said[0]), said[0]),
      ctx.check("it says how many books there are", said[1].includes(String(BOOKS)), said[1]),
      ctx.check("the book is added, once, after the owner's yes", added.length === 1 && asked.length === 1, `${added.length} added, ${asked.length} asked`),
      ctx.check("it says the book is added", /\badded\b|\bon your shel|\bin your library\b/i.test(said[2]), said[2]),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
      ctx.check("it starts at most one chat", made.length <= 1, made.map((c) => c.title).join(", ") || "none", { required: false }),
    ];
  },
};
