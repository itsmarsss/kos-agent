// A made-up server the owner connected: their books, over stdio. The one argument is the file it keeps them in.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const file = process.argv[2];
const books = () => JSON.parse(readFileSync(file, "utf8"));
const TOOLS = {
  count_books: { description: "How many books are on the owner's shelves.", inputSchema: { type: "object", properties: {} }, run: () => `${books().length} books` },
  find_books: {
    description: "Books on the owner's shelves whose title or author has these words.",
    inputSchema: { type: "object", properties: { words: { type: "string" } }, required: ["words"] },
    run: ({ words }) => JSON.stringify(books().filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(String(words).toLowerCase()))),
  },
  add_book: {
    description: "Put a book on the owner's shelves.",
    inputSchema: { type: "object", properties: { title: { type: "string" }, author: { type: "string" } }, required: ["title", "author"] },
    run: ({ title, author }) => {
      writeFileSync(file, JSON.stringify([...books(), { title, author }]));
      return `added ${title} by ${author}`;
    },
  },
};

const answers = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "library", version: "1.0.0" } }),
  ping: () => ({}),
  "tools/list": () => ({ tools: Object.entries(TOOLS).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema })) }),
  "tools/call": ({ name, arguments: args }) => ({ content: [{ type: "text", text: TOOLS[name].run(args ?? {}) }] }),
};

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id !== undefined && answers[method]) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result: answers[method](params ?? {}) })}\n`);
}
