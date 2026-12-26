import { describe, expect, it } from "vitest";

import { needlesOf, Scrubber, type Watched } from "./scrub.js";
import { buildIndex, ScrubIndex } from "./scrubindex.js";
import { scrubShapes, sightShapes } from "./shapes.js";
import { settled, type Sighting } from "./sight.js";

/** Made-up secrets, short and long, of every kind the scrubber looks for. */
const LONG = `sk-made-up-${"aB3_x".repeat(20)}`;
const PEM = `-----BEGIN KEY-----\n${"Qm9ndXM/+y".repeat(30)}\n-----END KEY-----`;
const SECRETS: Watched[] = [
  ["pin", "tr0ub4dor"],
  ["phrase", "correct horse é 🐎 staple"],
  ["api", LONG],
  ["pem", PEM],
  ["overlap", "4dor-and-more"],
  ["visa", "4242424242424242", "digits"],
  ["otp", "481926", "code"],
  ["otp2", "K7Q2-9XPA", "code"],
];
const WORDS = "The stew is on; 48 minutes at 180 degrees, so back by 4. Take the Tr\u00e9mie road (route 42), s'il te pla\u00eet \u{1F389}, and call the clinic at 555-0142 about K7. ";

/** A made-up generator, seeded: the same cuts each run. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

/** What of a stream has gone out after each piece, as ProgressBus passes it on. */
function streamed(pieces: string[], looks: ((t: string) => Sighting)[], scrub: (t: string) => string): { out: string; after: { out: string; held: string }[] } {
  let held = "";
  let out = "";
  const after: { out: string; held: string }[] = [];
  for (const p of pieces) {
    held += p;
    const cut = settled(held, looks);
    out += scrub(held.slice(0, cut));
    held = held.slice(cut);
    after.push({ out, held });
  }
  return { out: out + scrub(held), after };
}

function cutUp(text: string, roll: (n: number) => number, most: number): string[] {
  const pieces: string[] = [];
  for (let at = 0; at < text.length; ) {
    const n = 1 + roll(most);
    pieces.push(text.slice(at, at + n));
    at += n;
  }
  return pieces;
}

const written = ([, value, mode]: Watched): string[] => {
  const spaced = mode === "digits" ? [value.replace(/(.{4})(?=.)/g, "$1 "), value.replace(/(.{4})(?=.)/g, "$1%20"), value.replace(/(.{4})(?=.)/g, "$1 - ")] : [];
  const code = mode === "code" ? [value.toLowerCase(), value.replace(/-/g, " "), [...value.replace("-", "")].join(" "), value.replace(/\d/g, (d) => `%3${d}`)] : [];
  return [value, ...needlesOf(value), ...spaced, ...code];
};

describe("a stream with secrets in it", () => {
  const scrubber = new Scrubber(SECRETS);
  const looks = [(t: string) => scrubber.sight(t)];
  const scrub = (t: string): string => scrubber.scrub(t);

  it("says at every cut only what the whole text says scrubbed, however it is cut", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed);
      let text = "";
      for (let i = 0; i < 6; i++) {
        const forms = written(SECRETS[roll(SECRETS.length)]!);
        const form = forms[roll(forms.length)]!;
        // Whole, or only begun and gone on from as something else; beside words, or run into them.
        text += WORDS.slice(roll(60), 60 + roll(80)) + (roll(4) ? form : form.slice(0, 1 + roll(form.length))) + (roll(2) ? " " : "");
      }
      text += roll(2) ? "." : "";
      const whole = scrub(text);
      const { out, after } = streamed(cutUp(text, roll, seed % 3 ? 7 : 60), looks, scrub);
      for (const a of after) expect(whole.startsWith(a.out), `seed ${seed}: ${JSON.stringify(a.out.slice(-60))}`).toBe(true);
      expect(out, `seed ${seed}`).toBe(whole);
    }
  });

  it("lets nothing of a value go before it is whole, in any form, a character at a time", () => {
    for (const secret of SECRETS) {
      for (const form of written(secret)) {
        const { after } = streamed(["key: ", ...form.match(/[\s\S]/gu)!], looks, scrub);
        // What has gone by the last character but one is the words before it.
        expect(after.at(-2)!.out, form.slice(0, 40)).toBe("key: ");
      }
    }
  });

  it("holds no more of ordinary words than could begin a value: a few characters, with a hundred secrets stored", () => {
    const roll = dice(7);
    const token = (n: number): string => Array.from({ length: n }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"[roll(64)]).join("");
    const many = new Scrubber([...SECRETS, ...Array.from({ length: 100 }, (_, i): Watched => [`k${i}`, token(12 + roll(200))])]);
    const words = WORDS.repeat(20);
    const { after } = streamed(cutUp(words, roll, 6), [(t) => many.sight(t)], (t) => many.scrub(t));
    const held = after.map((a) => a.held.length);
    expect(Math.max(...held)).toBeLessThanOrEqual(12);
    expect(held.reduce((a, b) => a + b, 0) / held.length).toBeLessThan(3);
  });
});

describe("a stream while the vault is locked", () => {
  const key = Buffer.alloc(32, 7);
  const index = new ScrubIndex(key, buildIndex(key, SECRETS));
  const looks = [(t: string) => index.sight(t), sightShapes];
  const scrub = (t: string): string => scrubShapes(index.found(t).text).text;

  it("lets nothing of a value go before it is whole, and holds little of ordinary words", () => {
    for (const secret of SECRETS.filter(([, , mode]) => mode !== "digits")) {
      for (const form of needlesOf(secret[1])) {
        const { out, after } = streamed(["key: ", ...form.match(/[\s\S]/gu)!, " and that is all"], looks, scrub);
        expect("key: ".startsWith(after.at(-3)!.out), form.slice(0, 40)).toBe(true);
        expect(out).toBe(`key: [secret ${secret[0]}] and that is all`);
      }
    }
    const words = "Back by four, so the stew can go on now and simmer. ".repeat(10);
    for (const a of streamed(cutUp(words, dice(3), 5), looks, scrub).after) expect(a.held.length).toBeLessThanOrEqual(12);
  });

  it("lets nothing of a card or a key known by its shape go before it is whole", () => {
    for (const form of ["4242 4242 4242 4242", "4242%204242%204242%204242", "sk-abcdefghijklmnopqrstuvwx", "ghp_abcdefghijklmnopqrstuvwx", "xoxb-1234567890-abc", "AKIAABCDEFGHIJKLMNOP"]) {
      const { out, after } = streamed(["key: ", ...form, " ok"], looks, scrub);
      expect("key: ".startsWith(after.at(-2)!.out), form).toBe(true);
      expect(out, form).toMatch(/^key: \[secret (?:card ••4242|key)\] ok$/);
    }
  });
});
