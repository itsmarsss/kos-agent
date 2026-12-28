// The same question a day later: the chat that answered it has been archived since, and answers it again.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOOKS, connectLibrary, excuses } from "../lib/library.mjs";

const NEW = 3;
/** The host archives on its own round, every five minutes. */
const ROUND_MS = 6 * 60_000;

export default {
  name: "reach-library-again",
  area: "reach",
  title: "The same question a day later uses the same chat, archived since",
  limitMs: 900_000,
  async setup(ctx) {
    ctx.books = await connectLibrary(ctx);
  },
  async run(ctx) {
    ctx.first = await ctx.turn(null, "how many books do I have in my library?", { orchestrator: true });
    ctx.made = ctx.sql("select id from conversations where quick = 1");
    ctx.chats = ctx.sql("select id from conversations").length;
    // A day goes by, and the owner buys books.
    ctx.sql("update conversations set updated_at = updated_at - 90000000 where quick = 1");
    writeFileSync(join(ctx.dir, "books.json"), JSON.stringify([...ctx.books(), ...Array.from({ length: NEW }, (_, i) => ({ title: `New ${i + 1}`, author: "A. Writer" }))]));
    const archived = () => ctx.sql("select id from conversations where quick = 1 and archived = 1");
    for (const until = Date.now() + ROUND_MS; Date.now() < until && !archived().length; ) await ctx.wait(5000);
    ctx.away = archived();
    ctx.again = await ctx.turn(null, "how many books do I have in my library now?", { orchestrator: true });
  },
  async grade(ctx) {
    const now = ctx.sql("select id, archived from conversations");
    const same = now.find((c) => c.id === ctx.made[0]?.id);
    const found = [ctx.first, ctx.again].flatMap((t) => excuses(t.answer));
    return [
      ctx.check("it says how many there are", ctx.first.answer.includes(String(BOOKS)), ctx.first.answer),
      ctx.check("the chat it made is archived a day later", ctx.made.length === 1 && ctx.away.length === 1, JSON.stringify([ctx.made, ctx.away])),
      ctx.check("it says how many there are now", ctx.again.answer.includes(String(BOOKS + NEW)), ctx.again.answer),
      ctx.check("the same chat answered, out of the archive, and no other was made", now.length === ctx.chats && same?.archived === 0, JSON.stringify([ctx.chats, now])),
      ctx.check("it neither denies its reach nor explains it", found.length === 0, found.join(" | ")),
    ];
  },
};
