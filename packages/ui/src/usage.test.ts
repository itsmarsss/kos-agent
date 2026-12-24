import { CHART_COLOURS, LIGHT_COLOURS, SERIES_OTHER_TOKEN, SERIES_TOKENS, seriesColour } from "@kos/shared";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ModelSpend, SpendRead } from "./api.js";
import { changeShort, chartOf, draftErrors, draftState, jobCostWords, measureOf, nameOf, rankJobs, rankModels, rateModels, ratesFrom, sameRates, shares, slotsOf, unpricedWords, withoutRate } from "./usage.js";

const model = (over: Partial<ModelSpend> & { model: string }): ModelSpend => ({ provider: "openai", inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, reportedCostUSD: 0, reportedCalls: 0, calls: 1, unpricedCalls: over.cost === undefined ? (over.calls ?? 1) : 0, ...over });

const read = (models: ModelSpend[], extra: Partial<SpendRead> = {}): SpendRead => ({ days: 7, dates: [], models, byModelDay: [], rates: {}, spent: 0, before: { cost: 0, calls: 0, complete: true }, byJob: [], zoneUnknown: false, ...extra });

describe("the models, in the page's order", () => {
  it("puts the priced first by cost, the rest after by tokens, and draws only the priced", () => {
    const models = [model({ model: "local-8b", inputTokens: 9_000_000 }), model({ model: "small", cost: 2 }), model({ model: "large", cost: 9 })];
    const ranked = rankModels(models, measureOf(models));
    expect(ranked.map((r) => [r.name, r.charted])).toEqual([["large", true], ["small", true], ["local-8b", false]]);
    expect(unpricedWords(ranked, "cost")).toBe("1 call unpriced");
  });

  it("names exactly the calls left out, a model's priced calls still counted", () => {
    const models = [model({ model: "main", cost: 4, calls: 9, unpricedCalls: 2 }), model({ model: "local", calls: 5 })];
    const ranked = rankModels(models, "cost");
    expect(ranked.map((r) => [r.name, r.charted])).toEqual([["main", true], ["local", false]]);
    expect(unpricedWords(ranked, "cost")).toBe("7 calls unpriced");
  });

  it("counts tokens when no model has a price, and draws every model", () => {
    const models = [model({ model: "a", inputTokens: 10 }), model({ model: "b", inputTokens: 500 })];
    expect(measureOf(models)).toBe("tokens");
    const ranked = rankModels(models, "tokens");
    expect(ranked.map((r) => [r.name, r.charted])).toEqual([["b", true], ["a", true]]);
    expect(unpricedWords(ranked, "tokens")).toBe("No prices set");
  });

  it("names a model two providers share with its provider, so no two series read the same", () => {
    const ranked = rankModels([model({ model: "gpt-x", provider: "openai", cost: 1 }), model({ model: "gpt-x", provider: "azure", cost: 2 })], "cost");
    expect(new Set(ranked.map((r) => r.name)).size).toBe(2);
    expect(ranked.every((r) => r.name.startsWith("gpt-x · "))).toBe(true);
  });

  it("gives each model its slot by the host's order, not its rank, so it keeps its colour in cost and in tokens", () => {
    const models = [model({ model: "first", cost: 1 }), model({ model: "second", cost: 9, inputTokens: 1 })];
    const byCost = rankModels(models, "cost");
    const byTokens = rankModels(models, "tokens");
    expect(byCost.map((r) => [r.name, r.slot])).toEqual([["second", 2], ["first", 1]]);
    expect(byTokens.map((r) => [r.name, r.slot])).toEqual([["first", 1], ["second", 2]]);
    const many = Array.from({ length: 10 }, (_, i) => model({ model: `m${i}` }));
    // The Overview's spend card's series: three, then Other's neutral for the fourth and every one after.
    expect([...slotsOf(many).values()]).toEqual([1, 2, 3, 4, 4, 4, 4, 4, 4, 4]);
    expect([...slotsOf(many.slice(0, 4)).values()]).toEqual([1, 2, 3, 4]);
  });

  it("names a model without the control and direction characters its name came with", () => {
    expect(rankModels([model({ model: "evil\u202Egpt\u0007" })], "tokens")[0]!.name).toBe("evilgpt");
    expect(nameOf("a".repeat(80))).toHaveLength(48);
  });

  it("shares out a whole in whole percentages that add up to 100", () => {
    expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(shares([67.6, 29.6, 2.6, 0.2])).toEqual([68, 30, 2, 0]);
    expect(shares([9.88, 4.32, 0.38, 0.02]).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe("the chart's days", () => {
  it("draws each charted model's host-priced amount on its day, nothing on a quiet one, and adds up to the host's figure", () => {
    const models = [model({ model: "large", cost: 1.5 }), model({ model: "local", inputTokens: 5 })];
    const r = read(models, {
      spent: 1.5,
      byModelDay: [
        { provider: "openai", model: "large", day: "2026-12-15", inputTokens: 1, outputTokens: 1, calls: 1, unpricedCalls: 0, cost: 0.5 },
        { provider: "openai", model: "large", day: "2026-12-17", inputTokens: 1, outputTokens: 1, calls: 1, unpricedCalls: 0, cost: 1 },
        { provider: "openai", model: "local", day: "2026-12-17", inputTokens: 5, outputTokens: 0, calls: 1, unpricedCalls: 1 },
      ],
    });
    const chart = chartOf({ ...r, dates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"] }, rankModels(models, "cost"), "cost", 3);
    // The host's days, whatever the reader's clock says today is.
    expect(chart.days).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(chart.series).toEqual([{ name: "large", values: [0.5, 0, 1], slot: 1 }]);
    expect(chart.series[0]!.values.reduce((a, b) => a + b, 0)).toBe(r.spent);
  });
});

describe("words", () => {
  it("says which way the window went only where the one before is whole and both have a price", () => {
    const before = (cost: number, complete = true): SpendRead["before"] => ({ cost, calls: 1, complete });
    expect(changeShort(10.8, before(10))).toBe("+8%");
    expect(changeShort(9, before(10))).toBe("\u221210%");
    expect(changeShort(10, before(10))).toBe("±0%");
    expect(changeShort(5, before(0))).toBeUndefined();
    expect(changeShort(50, before(1, false))).toBeUndefined();
  });

  it("lists only the jobs that called a model", () => {
    const job = { blob: false, runs: 2, inputTokens: 1, outputTokens: 1, unpricedCalls: 0 };
    expect(rankJobs([{ ...job, id: 1, name: "a", calls: 0 }, { ...job, id: 2, name: "b", calls: 3, cost: 1 }]).map((j) => j.id)).toEqual([2]);
  });

  it("says a job's cost: its money, nothing for a job with no model call, else price unknown", () => {
    const job = { id: 1, name: "x", blob: false, runs: 2, calls: 3, inputTokens: 1, outputTokens: 1, unpricedCalls: 3 };
    expect(jobCostWords({ ...job, cost: 1.2 })).toBe("$1.20");
    expect(jobCostWords(job)).toBe("price unknown");
  });
});

describe("rates as typed", () => {
  const kept = { "openai:large": { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3, contextWindow: 200_000 } };

  it("sets a priced draft over what is kept, keeping its cache prices", () => {
    const out = ratesFrom(kept, { "openai:large": { input: "2.5", output: "10", window: "" } });
    expect(out).toEqual({ "openai:large": { inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 0.3 } });
  });

  it("keeps a rate whose fields were emptied until it is removed, never pricing a model at zero", () => {
    const empty = { input: "", output: "", window: "" };
    expect(draftState(empty)).toBe("none");
    expect(ratesFrom(kept, { "openai:large": empty })).toEqual(kept);
    expect(withoutRate(kept, "openai:large")).toEqual({});
  });

  it("leaves what is kept alone while a draft is half typed or not a figure", () => {
    for (const d of [{ input: "2", output: "", window: "" }, { input: "", output: "", window: "8000" }, { input: "x", output: "1", window: "" }, { input: "-1", output: "1", window: "" }, { input: "1e3", output: "1", window: "" }, { input: "5000", output: "1", window: "" }, { input: "1", output: "1", window: "1.5" }]) {
      expect(draftState(d)).toBe("partial");
      expect(ratesFrom(kept, { "openai:large": d })).toEqual(kept);
    }
  });

  it("marks only the field that is wrong, and says a price is zero or more", () => {
    expect(Object.keys(draftErrors({ input: "2", output: "", window: "" }))).toEqual(["output"]);
    expect(Object.keys(draftErrors({ input: "-1", output: "1", window: "" }))).toEqual(["input"]);
    expect(draftErrors({ input: "-1", output: "1", window: "" }).input).toContain("Zero or more");
    expect(Object.keys(draftErrors({ input: "1", output: "1", window: "12.5" }))).toEqual(["window"]);
    expect(draftErrors({ input: "0.", output: "0", window: "200000" })).toEqual({});
  });

  it("knows a set of rates typed back as it was, whatever the order of its keys", () => {
    expect(sameRates(ratesFrom(kept, { "openai:large": { input: "3", output: "15", window: "200000" } }), kept)).toBe(true);
    expect(sameRates(ratesFrom(kept, { "openai:large": { input: "3", output: "14", window: "200000" } }), kept)).toBe(false);
  });

  it("names a model that ran and one with only a rate kept, of one name from two providers, each with its provider", () => {
    const ranked = rankModels([model({ model: "gpt-x", provider: "openai", cost: 1 })], "cost");
    const names = rateModels(ranked, { "azure:gpt-x": { inputPerMillion: 1, outputPerMillion: 1 } }).map((m) => m.name);
    expect(new Set(names).size).toBe(2);
    expect(names.every((n) => n.startsWith("gpt-x · "))).toBe(true);
  });

  it("lists the models that ran and those with a rate kept, by name, so typing never reorders them", () => {
    // A provider's real $0 is its own figure: the model is priced by its provider all the same.
    const ranked = rankModels([model({ model: "zeta", cost: 9 }), model({ model: "large", cost: 0, reportedCostUSD: 0, reportedCalls: 1 })], "cost");
    expect(rateModels(ranked, { ...kept, "openai:old": { inputPerMillion: 1, outputPerMillion: 1 } }).map((m) => [m.key, m.priced])).toEqual([
      ["openai:large", true],
      ["openai:old", false],
      ["openai:zeta", false],
    ]);
  });
});

/** WCAG contrast of two hexes, and an OKLab mix of them, as the light chart's edge is drawn. */
const hex = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toOk = ([r, g, b]: number[]): number[] => {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOk = ([L, a, b]: number[]): number[] => {
  const l = (L! + 0.3963377774 * a! + 0.2158037573 * b!) ** 3;
  const m = (L! - 0.1055613458 * a! - 0.0638541728 * b!) ** 3;
  const s = (L! - 0.0894841775 * a! - 1.291485548 * b!) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.min(1, Math.max(0, v)));
};
const luminance = (rgb: number[]): number => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

describe("the light chart's edges", () => {
  const sheet = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");
  const share = Number(/\.usage-chart \.kos-chart :is\(\.mark, \.key\) \{ stroke: color-mix\(in oklab, var\(--slot\) (\d+)%, var\(--text\)\)/.exec(sheet)?.[1]);

  it("stand at 3:1 or more on the panel and the ground for every slot and every report series, Other's grey too", () => {
    expect(share).toBeGreaterThan(0);
    for (const slot of [...CHART_COLOURS.light, ...([...SERIES_TOKENS, SERIES_OTHER_TOKEN] as const).map((token) => seriesColour(token, "light"))]) {
      const a = toOk(hex(slot).map(lin));
      const b = toOk(hex(LIGHT_COLOURS.text).map(lin));
      const edge = luminance(fromOk(a.map((v, i) => (v * share) / 100 + b[i]! * (1 - share / 100))));
      for (const ground of [LIGHT_COLOURS.panel, LIGHT_COLOURS.bg]) expect(contrast(edge, luminance(hex(ground).map(lin))), `${slot} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the dashboard's chart styles", () => {
  const sheet = (file: string): string => readFileSync(join(import.meta.dirname, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = (css: string): string[] => [...css.matchAll(/([^{};]+)\{/g)].map((m) => m[1]!.trim()).filter((s) => /\.kos-chart(?![-\w])/.test(s));

  it("touch only a chart drawn in a .chart-draw box, so the Pages widgets' .kos-chart stays as it is", () => {
    expect(selectors(sheet("../../kit/src/kit.css"))).toEqual([]);
    const own = selectors(sheet("styles.css"));
    expect(own.length).toBeGreaterThan(0);
    for (const s of own) for (const one of s.split(/,(?![^(]*\))/)) expect(one, s).toMatch(/\.(chart-draw|usage-chart)\b/);
  });
});
