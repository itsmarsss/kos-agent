/**
 * The bounds a model's rate is held to, the same in the Usage page's fields
 * and on the host that keeps them: a price per million tokens from 0 to
 * this, and a context window a whole number of tokens up to this. Past
 * either is a slip of the keys, not a price.
 */
export const RATE_PRICE_MAX = 1000;
export const RATE_WINDOW_MAX = 100_000_000;
