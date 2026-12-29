import type { KeyPlatform } from "@kos/shared";

/** Whose keyboard this page is read on: keys are said as its caps. */
export function viewerKeys(): KeyPlatform {
  if (typeof navigator === "undefined") return "mac";
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "mac" : "other";
}
