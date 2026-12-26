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
  ["bank", "83649217"],
  ["wifi", "bluebird77"],
];
/** What is known by its shape alone, stored or not. */
const SHAPED = ["4242 4242 4242 4242", "4242-4242-4242-4242", "4242424242424242", "sk-abcdefghijklmnopqrstuvwx", "ghp_abcdefghijklmnopqrstuvwx"];
/** What stands between two values in a sentence, a list or an address. */
const BETWEEN = [" ", "  ", "-", " - ", "/", " / ", ", ", ".", "_", "+", "%20", "%26", "\n", ": "];
const WORDS = "The stew is on; 48 minutes at 180 degrees, so back by 4. Take the Tr\u00e9mie road (route 42), s'il te pla\u00eet \u{1F389}, and call the clinic at 555-0142 about K7. ";

/** Runs of letters, digits and escapes longer than any word: an address in another's query, base64, a sentence with no spaces. */
const RUNS = [encodeURIComponent(`https://clinic.example/in?next=${"/book/a_b/42".repeat(8)}&code=`), `data${"Zm9vYmFy0a9".repeat(9)}`, "\u6211\u4eec\u4e0b\u5348\u56db\u70b9\u56de\u6765\u4e00\u8d77\u505a\u996d".repeat(7)];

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

/** Values one after another with little between them, in words: what stands beside one may be another, masked or not. */
function neighbours(roll: (n: number) => number): string {
  const value = (): string => {
    if (roll(2)) return SHAPED[roll(SHAPED.length)]!;
    const forms = written(SECRETS[roll(SECRETS.length)]!);
    return forms[roll(forms.length)]!;
  };
  let text = WORDS.slice(0, roll(20)) + " " + value();
  for (let i = roll(4); i >= 0; i--) text += BETWEEN[roll(BETWEEN.length)]! + value();
  return text + BETWEEN[roll(BETWEEN.length)]! + WORDS.slice(0, roll(20));
}

/** Every stored value beside and against each card and key, in either order. */
const besides = (stored: string[]): string[] =>
  SHAPED.flatMap((shaped) => stored.flatMap((value) => BETWEEN.flatMap((gap) => [`It is ${shaped}${gap}${value} on file.`, `It is ${value}${gap}${shaped} on file.`])));

/** Words with values among them: whole, or only begun and gone on from as something else; beside words, or run into them, or at the end of a long run. */
function madeUp(roll: (n: number) => number): string {
  let text = "";
  for (let i = 0; i < 6; i++) {
    const forms = written(SECRETS[roll(SECRETS.length)]!);
    const form = forms[roll(forms.length)]!;
    text += WORDS.slice(roll(60), 60 + roll(80)) + (roll(4) ? "" : RUNS[roll(RUNS.length)]!) + (roll(4) ? form : form.slice(0, 1 + roll(form.length))) + (roll(2) ? " " : roll(2) ? "%26" : "");
  }
  return text + (roll(2) ? "." : "");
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
    for (let seed = 1; seed <= 800; seed++) {
      const roll = dice(seed);
      const text = seed % 2 ? madeUp(roll) : neighbours(roll);
      const whole = scrub(text);
      const { out, after } = streamed(cutUp(text, roll, seed % 3 ? 7 : 60), looks, scrub);
      for (const a of after) expect(whole.startsWith(a.out), `seed ${seed}: ${JSON.stringify(a.out.slice(-60))}`).toBe(true);
      expect(out, `seed ${seed}`).toBe(whole);
    }
  });

  it("masks a card and a key beside another value as it goes, whatever is between them, at every size of piece", () => {
    for (const text of besides(["83649217", "bluebird77", "481926"])) {
      const whole = scrub(text);
      for (let n = 1; n <= 20; n++) {
        const { out, after } = streamed(cutUp(text, () => n - 1, n), looks, scrub);
        for (const a of after) expect(whole.startsWith(a.out), `${JSON.stringify(text)}, ${String(n)} at a time: ${JSON.stringify(a.out)}`).toBe(true);
        expect(out).toBe(whole);
      }
    }
  });

  it("keeps a code at the end of a long encoded address, wherever the address is cut", () => {
    const text = `see ${RUNS[0]!}481926%26lang%3Den now`;
    for (let n = 1; n <= 90; n++) expect(streamed(cutUp(text, () => n - 1, n), looks, scrub).out, `${String(n)} at a time`).toBe(text.replace("481926", "[secret otp]"));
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

  it("says at every cut only what the whole text says scrubbed, however it is cut", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const roll = dice(seed);
      const text = madeUp(roll);
      const whole = scrub(text);
      const { out, after } = streamed(cutUp(text, roll, seed % 3 ? 7 : 60), looks, scrub);
      for (const a of after) expect(whole.startsWith(a.out), `seed ${String(seed)}: ${JSON.stringify(a.out.slice(-60))}`).toBe(true);
      expect(out, `seed ${String(seed)}`).toBe(whole);
    }
  });

  it("shows nothing of values one after another that the whole text scrubbed does not", () => {
    // Not held to its very words: a masked card's quotes in JSON are only known at the end.
    const parts = (t: string): number => t.match(/4242|abcdefgh|83649217|bluebird|481926|tr0ub4|K7Q2/g)?.length ?? 0;
    for (let seed = 1; seed <= 800; seed++) {
      const roll = dice(seed);
      const text = neighbours(roll);
      const { out } = streamed(cutUp(text, roll, seed % 3 ? 7 : 60), looks, scrub);
      const unlabelled = (t: string): string => t.replaceAll("••4242]", "]");
      expect(parts(unlabelled(out)), `seed ${String(seed)}: ${JSON.stringify([text, out])}`).toBeLessThanOrEqual(parts(unlabelled(scrub(text))));
    }
  });

  it("masks every card in a run as it goes, at every size of piece", () => {
    for (const [text, masked] of [
      ["Cards 4242 4242 4242 4242 5555 5555 5555 4444 on file.", "Cards [secret card ••4242] [secret card ••4444] on file."],
      ["3. 4242 4242 4242 4242 12/27 123\n4. 3782 822463 10005 / 5555-5555-5555-4444 01/28", "3. [secret card ••4242] 12/27 123\n4. [secret card ••0005] / [secret card ••4444] 01/28"],
      ["1 4242424242424242 5555%205555%205555%204444 7 3782-822463-10005 9", "1 [secret card ••4242] [secret card ••4444] 7 [secret card ••0005] 9"],
    ] as const) {
      for (let n = 1; n <= 60; n++) {
        const { out, after } = streamed(cutUp(text, () => n - 1, n), looks, scrub);
        for (const a of after) expect(masked.startsWith(a.out), `${String(n)} at a time: ${a.out}`).toBe(true);
        expect(out).toBe(masked);
      }
    }
  });

  it("never cuts inside an escape a number begins in: a live code before the number stays masked", () => {
    const live = new Scrubber([["code", "770133", "code"], ["pct", "winter-100%"]]);
    const both = [(t: string) => live.sight(t), ...looks];
    const all = (t: string): string => scrub(live.scrub(t));
    for (const [text, masked] of [
      ["go?a=1%26770133/4242 4242 4242 4242 ok", "go?a=1%26[secret code]/[secret card ••4242] ok"],
      // A value that ends in a percent sign is not cut for looking like an escape.
      ["it is winter-100%71 4242 4242 4242 4242 ok", "it is [secret pct]71 [secret card ••4242] ok"],
    ] as const) {
      expect(all(text)).toBe(masked);
      for (let n = 1; n <= 40; n++) expect(streamed(cutUp(text, () => n - 1, n), both, all).out, `${String(n)} at a time`).toBe(masked);
    }
  });

  it("masks a card and a key beside another value as it goes, whatever is between them, at every size of piece", () => {
    for (const text of besides(["83649217", "bluebird77", "481926"])) {
      const whole = scrub(text);
      for (let n = 1; n <= 20; n++) {
        const { out, after } = streamed(cutUp(text, () => n - 1, n), looks, scrub);
        for (const a of after) expect(whole.startsWith(a.out), `${JSON.stringify(text)}, ${String(n)} at a time: ${JSON.stringify(a.out)}`).toBe(true);
        expect(out).toBe(whole);
      }
    }
    const line = "Card 4242 4242 4242 4242 83649217 on file.";
    expect(streamed([...line], looks, scrub).out).toBe("Card [secret card ••4242] [secret bank] on file.");
    // Numbers on both sides of it, one a value.
    expect(streamed([..."Room 48 4242 4242 4242 4242 83649217 on file."], looks, scrub).out).toBe("Room 48 [secret card ••4242] [secret bank] on file.");
  });

  it("lets nothing of a card or a key known by its shape go before it is whole", () => {
    for (const form of ["4242 4242 4242 4242", "4242%204242%204242%204242", "sk-abcdefghijklmnopqrstuvwx", "ghp_abcdefghijklmnopqrstuvwx", "xoxb-1234567890-abc", "AKIAABCDEFGHIJKLMNOP"]) {
      const { out, after } = streamed(["key: ", ...form, " ok"], looks, scrub);
      expect("key: ".startsWith(after.at(-2)!.out), form).toBe(true);
      expect(out, form).toMatch(/^key: \[secret (?:card ••4242|key)\] ok$/);
    }
  });
});
