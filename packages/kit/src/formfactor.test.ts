import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { PANE_BESIDE_MIN, PHONE_MAX, PHONE_WIDTH, SHEET_WIDTH } from "./formfactor.js";

it("leaves no width that is neither a phone's nor a wider window's, and none that is both", () => {
  expect(PHONE_WIDTH).toBe(`(max-width: ${PHONE_MAX}px)`);
  expect(SHEET_WIDTH).toBe(`(min-width: ${PHONE_MAX + 1}px)`);
});

it("is the line the stylesheets draw: none asks for a width a few px off it", () => {
  let asked = 0;
  for (const sheet of ["./kit.css", "../../ui/src/styles.css"]) {
    for (const [, side, px] of readFileSync(join(import.meta.dirname, sheet), "utf8").matchAll(/\((min|max)-width:\s*(\d+)px\)/g)) {
      for (const [below, above] of [[PHONE_MAX, PHONE_MAX + 1], [PANE_BESIDE_MIN - 1, PANE_BESIDE_MIN]] as const) {
        if (Math.abs(Number(px) - below) > 5) continue;
        asked++;
        expect(Number(px), `${sheet} ${side}-width`).toBe(side === "max" ? below : above);
      }
    }
  }
  expect(asked).toBeGreaterThan(0);
});
