/**
 * What a chat has used of its model, and how every surface says it:
 * packages/shared/fixtures/chattokens.json is the contract. What was read
 * again from the provider's cache is never counted as new, so a long chat's
 * millions do not read as spent afresh.
 */

/** What was used. Whole numbers of tokens. */
export interface TokenUse {
  /** What the model was sent that no cache held, what was written to one included. */
  input: number;
  /** What it was sent from the cache. */
  cached: number;
  output: number;
  /** Of `input` and `output`, what the turn's sub-agents used. */
  agents: number;
}

/** A chat's use as KOS tells it: whole figures each time, never a difference, so one missed or heard twice changes nothing. */
export interface ChatTokens {
  chat: TokenUse;
  /** Its newest turn's, running or done; none in a chat from before turns were counted. */
  turn?: TokenUse;
  /** What the newest model message was sent, and the most its model takes; none where either is unknown. */
  window?: { used: number; of: number };
}

/** The window is nearly full from this share of it. */
export const TOKENS_NEARLY_FULL = 0.85;

export const TOKEN_WORDS = {
  title: "Tokens",
  turn: "This turn",
  chat: "This chat",
  new: "New",
  input: "Input",
  output: "Output",
  cached: "Cached",
  share: "Cached share",
  agents: "New by sub-agents",
  window: "Context window",
  uncached: "None reported",
  compact: "Compact this chat",
} as const;

/** CSS px or points at the standard text size: the head's figure (its two lines, size over line height, and what a finger presses) and its ring. */
export const TOKENS_LOOK = { new: { size: 13, height: 20 }, cached: { size: 12, height: 18 }, tap: 44, ring: 16 } as const;

export const newTokens = (use: TokenUse): number => use.input + use.output;

/** 912, 38.2k, 612k, 4.0M: at most four characters and a unit. */
export function tokenCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 99_950) return `${(n / 1000).toFixed(1)}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return n < 99_950_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1_000_000)}M`;
}

/** The same, as a screen reader says it. */
const said = (n: number): string => tokenCount(n).replace(/k$/, " thousand").replace(/M$/, " million");

/** A share of a whole in whole percent, 100 only for all of it. */
const percent = (part: number, whole: number): number => (part >= whole ? 100 : Math.min(99, Math.round((part / whole) * 100)));

export interface TokenFigure {
  /** "38.2k new", or the count alone where no cache was read. */
  count: string;
  /** "new", or nothing: `count`'s own word, drawn with it. */
  word: string;
  /** "612k cached", or "tokens". */
  under: string;
  /** The whole of it for a screen reader. */
  said: string;
}

/** A turn's or a chat's use in its two parts; none before anything was used. */
export function tokenFigure(use: TokenUse): TokenFigure | null {
  const fresh = newTokens(use);
  if (fresh + use.cached === 0) return null;
  return use.cached === 0
    ? { count: tokenCount(fresh), word: "", under: "tokens", said: `${said(fresh)} tokens` }
    : { count: tokenCount(fresh), word: "new", under: `${tokenCount(use.cached)} cached`, said: `${said(fresh)} new tokens, ${said(use.cached)} cached` };
}

/** How full the model's window is; null where that is unknown. */
export function tokenWindow({ window }: ChatTokens): { words: string; percent: number; nearlyFull: boolean } | null {
  if (!window || window.of <= 0) return null;
  const at = percent(window.used, window.of);
  return { words: `${tokenCount(window.used)} of ${tokenCount(window.of)} · ${at}%`, percent: at, nearlyFull: window.used >= window.of * TOKENS_NEARLY_FULL };
}

export interface TokenRow {
  label: string;
  /** Null where the chat's turns were not counted. */
  turn: string | null;
  chat: string;
  /** `lead`: a sum. `part`: of the sum over it. */
  as: "lead" | "part" | "plain";
}

/** The rows of the figure once opened, from the top down. */
export function tokenRows({ chat, turn }: ChatTokens): TokenRow[] {
  const row = (label: string, as: TokenRow["as"], of: (use: TokenUse) => string): TokenRow => ({ label, turn: turn ? of(turn) : null, chat: of(chat), as });
  const share = (use: TokenUse): string => (use.input + use.cached === 0 ? "0%" : `${percent(use.cached, use.input + use.cached)}%`);
  return [
    row(TOKEN_WORDS.new, "lead", (u) => tokenCount(newTokens(u))),
    row(TOKEN_WORDS.input, "part", (u) => tokenCount(u.input)),
    row(TOKEN_WORDS.output, "part", (u) => tokenCount(u.output)),
    ...(chat.cached === 0
      ? [{ label: TOKEN_WORDS.cached, turn: null, chat: TOKEN_WORDS.uncached, as: "lead" as const }]
      : [row(TOKEN_WORDS.cached, "lead", (u) => tokenCount(u.cached)), row(TOKEN_WORDS.share, "plain", share)]),
    ...(chat.agents > 0 ? [row(TOKEN_WORDS.agents, "plain", (u) => tokenCount(u.agents))] : []),
  ];
}
