/** Whether the window asks for no motion (or cannot say): what moves by script, not by CSS, checks this; kit.css stops the rest. */
export function motionStill(): boolean {
  return typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
