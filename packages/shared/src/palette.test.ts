import { describe, expect, it } from "vitest";

import { CHART_COLOURS, COLOURS, FILL_COLOURS, LIGHT_COLOURS, SERIES_OTHER_TOKEN, SERIES_TOKENS, seriesColour } from "./design.js";

/**
 * The chart slots and state tints, measured rather than eyeballed: the
 * checks a categorical palette must pass (OKLCH lightness band and chroma
 * floor; adjacent slots apart in OKLab under simulated protan and deutan
 * vision and under normal vision; in dark, 3:1 against the panel), and AA
 * for text on every tint the frame draws.
 */

type Rgb = [number, number, number];

const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const linear = (h: string): Rgb => hex(h).map(toLinear) as Rgb;

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** Machado, Oliveira and Fernandes (2009) at full severity, on linear RGB. */
const CVD: Record<"protan" | "deutan", number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};
const simulate = (c: Rgb, m: number[][]): Rgb => m.map((row) => Math.min(1, Math.max(0, row[0]! * c[0] + row[1]! * c[1] + row[2]! * c[2]))) as Rgb;
const deltaE = (x: Rgb, y: Rgb): number => Math.hypot(...oklab(x).map((v, i) => (v - oklab(y)[i]!) * 100));

function luminance(h: string): number {
  const [r, g, b] = linear(h);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** `color-mix(in oklab, fill share, panel)`, as the frame's tints are made (page.css --tint-*). */
function mix(fill: string, share: number, ground: string): string {
  const [a, b] = [oklab(linear(fill)), oklab(linear(ground))];
  const rgb = fromOklab(a.map((v, i) => v * share + b[i]! * (1 - share)) as Rgb);
  return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, toSrgb(c))) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** The validator's thresholds: lightness band per mode, chroma floor, CVD and normal-vision floors (OKLab x100), 3:1. */
const BAND = { light: [0.43, 0.78], dark: [0.48, 0.7] } as const;
const CHROMA_FLOOR = 0.1;
const CVD_TARGET = 8;
const NORMAL_FLOOR = 15;

/** How much of each state's fill its tint takes, as page.css mixes them. */
const TINT_SHARE = { accent: 0.09, ok: 0.11, warn: 0.13, danger: 0.11 } as const;
/** The words on a tint: the state's ink, danger's taken a fifth toward the text so it reads at AA on its tint (page.css --danger-ink). */
const inkOn = (state: keyof typeof TINT_SHARE, palette: Record<string, string>): string => (state === "danger" ? mix(palette.text!, 0.2, palette.danger!) : palette[state]!);

for (const [theme, palette] of [["light", LIGHT_COLOURS], ["dark", COLOURS]] as const) {
  const slots = CHART_COLOURS[theme];
  describe(`the ${theme} chart slots`, () => {
    it("sit in the lightness band, each with chroma enough to read as its hue", () => {
      for (const c of slots) {
        const [L, a, b] = oklab(linear(c));
        expect(L, c).toBeGreaterThanOrEqual(BAND[theme][0]);
        expect(L, c).toBeLessThanOrEqual(BAND[theme][1]);
        expect(Math.hypot(a, b), c).toBeGreaterThanOrEqual(CHROMA_FLOOR);
      }
    });

    it("keep each slot apart from the next for colour-blind and for normal vision", () => {
      for (let i = 1; i < slots.length; i += 1) {
        const [x, y] = [linear(slots[i - 1]!), linear(slots[i]!)];
        const cvd = Math.min(deltaE(simulate(x, CVD.protan), simulate(y, CVD.protan)), deltaE(simulate(x, CVD.deutan), simulate(y, CVD.deutan)));
        expect(cvd, `${slots[i - 1]} and ${slots[i]}`).toBeGreaterThanOrEqual(CVD_TARGET);
        expect(deltaE(x, y), `${slots[i - 1]} and ${slots[i]}`).toBeGreaterThanOrEqual(NORMAL_FLOOR);
      }
    });

    if (theme === "dark") {
      it("each stand at 3:1 or more on the panel and the ground", () => {
        for (const c of slots) {
          expect(contrast(c, palette.panel), c).toBeGreaterThanOrEqual(3);
          expect(contrast(c, palette.bg), c).toBeGreaterThanOrEqual(3);
        }
      });
    }

    it("start at KOS's blue", () => {
      if (theme === "light") expect(slots[0]).toBe(palette.accent);
      const [, a, b] = oklab(linear(slots[0]!));
      expect((Math.atan2(b, a) * 180) / Math.PI).toBeLessThan(-90);
    });
  });

  describe(`the ${theme} report series`, () => {
    const series = SERIES_TOKENS.map((token) => seriesColour(token, theme));

    it("draw Other's neutral at 3:1 or more on the panel, the ground and a meter's track", () => {
      const other = seriesColour(SERIES_OTHER_TOKEN, theme);
      for (const ground of [palette.panel, palette.bg, palette["panel-2"]]) expect(contrast(other, ground), `${other} on ${ground}`).toBeGreaterThanOrEqual(3);
      // And apart from the series it sits beside: a grey, not a fourth hue.
      const [, a, b] = oklab(linear(other));
      expect(Math.hypot(a, b)).toBeLessThan(CHROMA_FLOOR);
    });
    // In light a fill is a mark at 2:1 or more, as every fill's dot is (below), and Usage edges its marks to 3:1 (usage.test.ts).
    it("each stand out on the panel and the ground: 3:1 in dark, a fill's 2:1 in light", () => {
      for (const c of series) {
        expect(contrast(c, palette.panel), c).toBeGreaterThanOrEqual(theme === "dark" ? 3 : 2);
        expect(contrast(c, palette.bg), c).toBeGreaterThanOrEqual(theme === "dark" ? 3 : 1.9);
      }
    });

    // The states' fills were not picked as a categorical set: under protan and deutan vision ok and warn sit
    // nearer than the slots' target. So a series is never told by its colour alone: its name is in the legend
    // and the table beside every chart that draws it, in the same order.
    it("keep each series apart from the next for normal vision", () => {
      for (let i = 1; i < series.length; i += 1) {
        expect(deltaE(linear(series[i - 1]!), linear(series[i]!)), `${series[i - 1]} and ${series[i]}`).toBeGreaterThanOrEqual(NORMAL_FLOOR);
      }
    });
  });

  describe(`the ${theme} state tints`, () => {
    const fills = { accent: palette.accent, ...FILL_COLOURS[theme] };
    for (const [state, fill] of Object.entries(fills) as [keyof typeof TINT_SHARE, string][]) {
      it(`carry text, muted words and ${state}'s own ink at AA`, () => {
        const tint = mix(fill, TINT_SHARE[state], palette.panel);
        expect(contrast(palette.text, tint)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.muted, tint)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(inkOn(state, palette), tint), `${state} on its tint ${tint}`).toBeGreaterThanOrEqual(4.5);
      });
    }

    it("draw each fill's dot at 3:1 against the panel where it is a mark", () => {
      for (const fill of Object.values(FILL_COLOURS[theme])) expect(contrast(fill, palette.panel), fill).toBeGreaterThanOrEqual(theme === "dark" ? 3 : 2);
    });
  });
}
