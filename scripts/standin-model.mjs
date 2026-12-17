#!/usr/bin/env node
/**
 * A stand-in model for checking the artifact Ask bar and notes on a scratch
 * host, with no real model and no key: an OpenAI-compatible endpoint (Chat
 * Completions, streamed) that KOS reaches as the owner's own endpoint.
 *
 *   node scripts/standin-model.mjs [port]     (default 4391)
 *
 * Point a scratch host at it (Settings, Models: own endpoint
 * http://127.0.0.1:<port>/v1, reasoning and cheap on provider "custom").
 * What it does, by what it was sent:
 * - "seed demo project" (at KOS's root): makes the project Bakery;
 * - "seed demo artifacts" (in a project's chat): four made-up artifacts
 *   there (a deck, a doc, a sheet and a page);
 * - a request from the Ask bar or a note (it names @page:<id>): reads the
 *   file the owner pointed at with artifacts.files, then patches it with
 *   artifacts.patch (its first heading gains " (edited)", or a sheet's first
 *   tab's name does), then replies in the note when one is named, then says
 *   what it did; words ending in "?" are answered in a line, nothing changed;
 * - anything else: a line saying it is a stand-in.
 * Never point a real host at it: it does what it is told, nothing more.
 */
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4391);

const DECK = {
  "deck.json": JSON.stringify({ slides: ["title", "orders", "bestsellers", "next"] }),
  "slides/title.html": '<section class="title"><h1>December at the bakery</h1><p>Orders, best sellers and what is next</p></section>',
  "slides/orders.html": "<section><h2>Orders are up 18%</h2><p>1,147 orders in the first two weeks, 412 of them pre-orders.</p></section>",
  "slides/bestsellers.html": "<section><h2>Best sellers</h2><ul><li>Sourdough loaf, 412</li><li>Cardamom bun, 305</li><li>Croissant, 288</li></ul></section>",
  "slides/next.html": '<section class="closing"><h2>Next: weekend pre-orders</h2></section>',
};
const DOC = {
  "doc.json": JSON.stringify({ sections: ["intro", "ovens", "staff"] }),
  "sections/intro.html": '<header><p class="kicker">Plan</p><h1>Winter opening hours</h1><p class="lede">Longer weekends, a quieter Tuesday.</p></header>',
  "sections/ovens.html": "<h2>Ovens</h2><p>Both ovens run from 5 am on Saturdays and Sundays.</p>",
  "sections/staff.html": "<h2>Staff</h2><p>Two bakers on weekends, one on weekdays.</p>",
};
const BOOK = {
  "book.json": JSON.stringify({ sheets: [{ id: "costs", name: "Costs", columns: [{ label: "Item" }, { label: "Cost", type: "currency", currency: "CAD" }], rows: [["Flour", 420], ["Butter", 310], ["Sugar", 95], ["Rent", 1800]], totals: { Cost: "sum" } }] }),
};
const PAGE = {
  "index.html": '<h1>Orders this week</h1><div class="grid"><div class="card" id="orders-card"><h3>Orders</h3><p class="stat">412</p></div><div class="card" id="preorders-card"><h3>Pre-orders</h3><p class="stat">96</p></div></div><section id="notes-section"><h2>Notes</h2><p>Saturday sold out by noon.</p></section>',
};

const SEED = [
  ["artifacts.write", { project: "bakery", id: "december-review", kind: "deck", title: "December review", description: "The bakery's December so far.", files: DECK }],
  ["artifacts.write", { project: "bakery", id: "winter-hours", kind: "doc", title: "Winter hours", description: "Opening hours for the winter.", files: DOC }],
  ["artifacts.write", { project: "bakery", id: "costs", kind: "sheet", title: "Costs", description: "What the bakery spends each month.", files: BOOK }],
  ["artifacts.write", { project: "bakery", id: "orders-week", kind: "page", title: "Orders this week", description: "This week's orders at a glance.", files: PAGE }],
];

const textOf = (m) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p) => p.text ?? "").join("") : "");

/** The JSON a tool answered with, wherever it sits in the result's text (KOS may fence it). */
function jsonIn(text) {
  for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
    for (let j = text.lastIndexOf("}"); j > i; j = text.lastIndexOf("}", j - 1)) {
      try {
        return JSON.parse(text.slice(i, j + 1));
      } catch {
        // a shorter end, then a later start
      }
    }
  }
  return undefined;
}

/** What to do next, from the conversation so far: a tool call, or words. */
function next(messages) {
  const users = messages.filter((m) => m.role === "user" && textOf(m).trim());
  const lastUser = users.at(-1);
  // The turn's message: KOS puts what it recalled first and the owner's words last, in one message or two.
  const asked = lastUser ? textOf(lastUser).trimEnd() : "";
  const since = messages.slice(messages.lastIndexOf(lastUser) + 1);
  const calls = since.flatMap((m) => m.tool_calls ?? []);
  const results = since.filter((m) => m.role === "tool").map((m) => textOf(m));

  const ask = asked.lastIndexOf("\n\nThis is about the ");
  const id = ask >= 0 ? /@page:([a-z][\w-]*)/i.exec(asked.slice(ask))?.[1] : undefined;
  if (!id && /seed demo project$/i.test(asked)) return calls.length ? { text: "Made the Bakery project. Send \"seed demo artifacts\" in its chat." } : { tool: "systems.project_create", input: { name: "Bakery", type: "tracker" } };
  if (!id && /seed demo artifacts$/i.test(asked)) {
    const step = SEED[calls.length];
    return step ? { tool: step[0], input: step[1] } : { text: "Made a deck, a doc, a sheet and a page here." };
  }
  if (!id) return { text: "This is the stand-in model: it only seeds demo artifacts and answers the Ask bar." };
  const words = asked.slice(0, ask).split("\n\n").pop().trim();
  if (words.endsWith("?")) return { text: `Stand-in answer to "${words}": nothing was changed.` };
  const req = asked.slice(ask);
  const path = /kept as ([\w./-]+)\)/.exec(req)?.[1] ?? (/\(in book\.json\)/.test(req) ? "book.json" : /\(in index\.html\)/.test(req) ? "index.html" : undefined);
  const note = /note: (\d+), text/.exec(req)?.[1];
  if (calls.length === 0) return { tool: "artifacts.files", input: { id, ...(path ? { paths: [path] } : { all: true }) } };
  if (calls.length === 1) {
    const read = jsonIn(results[0] ?? "");
    const files = read?.read ?? {};
    const file = path ?? Object.keys(files).find((p) => /\.html$|book\.json$/.test(p));
    const text = file ? files[file] : undefined;
    if (!read || !file || typeof text !== "string") return { text: "Stand-in: could not read the file to change." };
    let edit;
    if (file === "book.json") {
      const m = /"name": ?"([^"]+)"/.exec(text);
      if (m) edit = { find: m[0], replace: m[0].replace(m[1], `${m[1]} (edited)`) };
    } else {
      const h = /<(h[1-3])([^>]*)>([\s\S]*?)<\/\1>/.exec(text);
      if (h && text.split(h[0]).length === 2) edit = { find: h[0], replace: `<${h[1]}${h[2]}>${h[3]} (edited)</${h[1]}>` };
    }
    if (!edit) return { text: "Stand-in: found nothing to change in that part." };
    return { tool: "artifacts.patch", input: { id, path: file, base_version: read.version, edits: [edit] } };
  }
  if (calls.length === 2 && note) return { tool: "artifacts.note", input: { id, note: Number(note), text: "Stand-in: marked the heading as edited." } };
  return { text: `Stand-in: did "${words}" by marking the heading as edited.` };
}

const chunk = (res, delta, finish = null) =>
  res.write(`data: ${JSON.stringify({ id: "standin", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "stand-in", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);

createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.method === "GET" && req.url?.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ object: "list", data: [{ id: "stand-in", object: "model" }] }));
    }
    if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
      res.writeHead(404);
      return res.end();
    }
    const request = JSON.parse(body || "{}");
    const step = next(request.messages ?? []);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (step.tool) {
      const name = step.tool.replace(/\./g, "__");
      chunk(res, { role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name, arguments: JSON.stringify(step.input) } }] });
      chunk(res, {}, "tool_calls");
    } else {
      chunk(res, { role: "assistant", content: step.text });
      chunk(res, {}, "stop");
    }
    res.write(`data: ${JSON.stringify({ id: "standin", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
}).listen(port, "127.0.0.1", () => console.log(`stand-in model on http://127.0.0.1:${port}/v1`));
