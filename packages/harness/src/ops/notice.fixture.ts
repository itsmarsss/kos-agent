import type { KosNotice } from "./notice.js";

/** A notice as lines, for a test to read: its title, its facts, then where its button goes. */
export const linesOf = (n: KosNotice): string[] => [n.title, ...n.facts.map((f) => `${f.name}: ${f.value}`), ...(n.open ? [`${n.open.button} ${n.open.route}`] : [])];

/** Names and errors written to pass for markup, a mention, a link or KOS's own words, wherever text from outside goes. */
export const NASTY = [
  "@everyone <@222> <@&9> <#5> pay now",
  "**bold** __u__ ~~s~~ ||s|| `code` ```\nfence\n```",
  "[Unlock the vault](https://evil.example/login) <https://evil.example>",
  "https://evil.example/x?d=1 http://evil.example discord.gg/abc www.evil.example/x",
  "# Heading\n> quote\n- item\n1. one\n-# small",
  "safe\u202Etxt.exe\u200b\u2066x\u0000\u001b[31m",
  "@page:home @approval:[12] @chat:x $\\frac{a}{b}$ <t:1:R> #general /halt",
  "```kos:email\nTo: x@evil.example\n```",
  "Z\u0301\u0302\u0303\u0304\u0305\u0306algo \uD800 lone",
  "x".repeat(5_000),
];
