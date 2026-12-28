// A made-up server the owner connected: their books, over stdio. Its arguments: the file it keeps them in, and how it
// falls short, if it does: "locked", every call fails; "full", it takes one more book; "slow", a count takes two calls and over a minute.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const [file, fault] = process.argv.slice(2);
const before = JSON.parse(readFileSync(file, "utf8")).length;
let counting = false;
const books = () => JSON.parse(readFileSync(file, "utf8"));
async function count() {
  if (fault === "slow") {
    await sleep(40_000);
    counting = !counting;
    if (counting) return "The count has begun and is not finished. Call count_books again for the number.";
  }
  return `${books().length} books`;
}
const TOOLS = {
  count_books: { description: "How many books are on the owner's shelves.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true }, run: count },
  find_books: {
    description: "Books on the owner's shelves whose title or author has these words.",
    inputSchema: { type: "object", properties: { words: { type: "string" } }, required: ["words"] },
    annotations: { readOnlyHint: true },
    run: ({ words }) => JSON.stringify(books().filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(String(words).toLowerCase()))),
  },
  add_book: {
    description: "Put a book on the owner's shelves.",
    inputSchema: { type: "object", properties: { title: { type: "string" }, author: { type: "string" } }, required: ["title", "author"] },
    run: ({ title, author }) => {
      if (fault === "full" && books().length > before) throw new Error(`not added: ${title}. The shelves are full.`);
      writeFileSync(file, JSON.stringify([...books(), { title, author }]));
      return `added ${title} by ${author}`;
    },
  },
};

const answers = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "library", version: "1.0.0" } }),
  ping: () => ({}),
  "tools/list": () => ({ tools: Object.entries(TOOLS).map(([name, { run: _run, ...tool }]) => ({ name, ...tool })) }),
  "tools/call": async ({ name, arguments: args }) => {
    try {
      if (fault === "locked") throw new Error("the catalogue is locked while it is being repaired");
      return { content: [{ type: "text", text: await TOOLS[name].run(args ?? {}) }] };
    } catch (err) {
      return { isError: true, content: [{ type: "text", text: err.message }] };
    }
  },
};

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id !== undefined && answers[method]) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result: await answers[method](params ?? {}) })}\n`);
}
