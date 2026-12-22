import { SPRING } from "@kos/shared";

/** The one spring as a CSS easing: its path from 0 to 1, and how long it takes. */
export interface SpringCurve {
  /** A `linear()` easing through the spring's path, a point a frame. */
  easing: string;
  ms: number;
}

const STEP_S = 1 / 240;
const FRAME_S = 1 / 60;
/** Close enough to rest: a thousandth of the way, and as slow. */
const REST = 0.001;
/** No spring runs longer than this, whatever it was given. */
const MAX_S = 2;

/**
 * The design's spring (stiffness 420, damping 38, mass 0.9) from 0 to 1,
 * setting off at `velocity` (the way a second: a finger's speed as it let
 * go), sampled a frame at a time into a `linear()` easing, so a browser runs
 * it off the main thread as it would any CSS animation and a busy page does
 * not stall it.
 */
export function springCurve(velocity = 0, spring: { stiffness: number; damping: number; mass: number } = SPRING): SpringCurve {
  let x = 0;
  let v = velocity;
  let t = 0;
  let nextFrame = FRAME_S;
  const points = [0];
  while (t < MAX_S) {
    const a = (-spring.stiffness * (x - 1) - spring.damping * v) / spring.mass;
    v += a * STEP_S;
    x += v * STEP_S;
    t += STEP_S;
    if (t >= nextFrame) {
      points.push(x);
      nextFrame += FRAME_S;
      if (Math.abs(1 - x) < REST && Math.abs(v) < REST * 10) break;
    }
  }
  points[points.length - 1] = 1;
  return { easing: `linear(${points.map((p) => Math.round(p * 10_000) / 10_000).join(", ")})`, ms: Math.round((points.length - 1) * FRAME_S * 1000) };
}
