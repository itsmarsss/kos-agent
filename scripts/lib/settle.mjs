// The picture after an action, once the screen has stopped changing, as KOS for Mac takes it
// (packages/device-shared, Settle.swift): the fake Macs settle their pictures the same way, so a
// look costs here what it does there and KOS does not wait a fixed time on its own side.

/** The gap between two looks, and how long a screen that has not changed is given before it is taken as settled. */
const BEAT_MS = 50;
const MINIMUM_MS = 120;
/** The longest a settle runs, whatever is asked (docs/computer.md, screen.capture). */
const LIMIT_MS = 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Takes pictures until two in a row are the same, once the screen has been seen to change or
 * the minimum has passed, or until the limit; answers the last.
 *
 * @param {number} limitMs what KOS asked for (`settle`)
 * @param {() => Promise<string>} take one picture
 */
export async function settledPicture(limitMs, take) {
  const start = Date.now();
  const end = start + Math.min(limitMs, LIMIT_MS);
  let last = await take();
  let changed = false;
  while (Date.now() < end) {
    await sleep(BEAT_MS);
    const next = await take();
    if (next === last) {
      if (changed || Date.now() - start >= MINIMUM_MS) return next;
    } else changed = true;
    last = next;
  }
  return last;
}
