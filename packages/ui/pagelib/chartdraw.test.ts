// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { bar, line, partsOf, pie, SLOTS, ticks, type Series } from "./chartdraw.js";

const CATEGORIES = ["Housing", "Groceries", "Dining", "Transport", "Utilities", "Fun", "Health", "Other"];

/** A chart drawn into a box this wide; jsdom lays nothing out, so the labels are measured by their length. */
function drawWith(draw: (el: Element, data: Series) => void, width: number, data: Series): SVGSVGElement {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ width }) as DOMRect;
  draw(el, data);
  return el.querySelector("svg")!;
}
const draw = (width: number, labels: string[], values: number[], height?: number): SVGSVGElement => drawWith(bar, width, { labels, values, ...(height ? { height } : {}) });
const viewHeight = (s: SVGSVGElement): number => Number(s.getAttribute("viewBox")!.split(" ")[3]);
const texts = (s: SVGSVGElement, selector: string): string[] => [...s.querySelectorAll(selector)].map((t) => t.firstChild?.textContent ?? "");
const marks = (s: SVGSVGElement): Element[] => [...s.querySelectorAll(".mark")];
const fillOf = (m: Element): string => /fill:([^;]+)/.exec(m.getAttribute("style") ?? "")?.[1] ?? "";

describe("ticks", () => {
  it("run from zero in round steps past the largest value", () => {
    expect(ticks(1810)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(ticks(412)).toEqual([0, 100, 200, 300, 400, 500]);
    expect(ticks(0.9)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(ticks(0)).toEqual([0, 0.2]);
  });
});

describe("bar", () => {
  const values = CATEGORIES.map((_, i) => 1650 - i * 180);

  it("runs the bars across where the labels do not fit under them, side by side where they do", () => {
    const phone = draw(326, CATEGORIES, values);
    expect(texts(phone, "text.category")).toEqual(CATEGORIES);
    expect(texts(phone, "text.figure")).toHaveLength(8);
    expect(viewHeight(phone)).toBe(8 * 36 + 8);
    const desktop = draw(1100, CATEGORIES, values);
    expect(texts(desktop, 'text[text-anchor="middle"]:not(.value)')).toEqual(CATEGORIES);
    expect(viewHeight(desktop)).toBe(240);
  });

  it("runs the bars across when asked, whatever room the labels have", () => {
    const across = drawWith(bar, 1100, { labels: CATEGORIES, values, across: true });
    expect(texts(across, "text.category")).toEqual(CATEGORIES);
  });

  it("puts gridlines at round ticks from zero, the baseline the axis", () => {
    const s = draw(1100, CATEGORIES, values);
    expect(texts(s, "text.tick")).toEqual(["0", "500", "1k", "1.5k", "2k"]);
    expect(s.querySelectorAll("line.axis")).toHaveLength(1);
    expect(s.querySelectorAll("line.gridline")).toHaveLength(4);
  });

  it("says each bar's figure on it, and on hover", () => {
    const s = draw(1100, CATEGORIES, values);
    expect(texts(s, "text.value")).toEqual(["1.6k", "1.5k", "1.3k", "1.1k", "930", "750", "570", "390"]);
    expect(marks(s)[0]!.querySelector("title")?.textContent).toBe("Housing: 1.6k");
  });

  it("colours one series in the first slot, never a state colour", () => {
    for (const s of [draw(326, CATEGORIES, values), draw(1100, CATEGORIES, values)]) {
      expect(new Set(marks(s).map(fillOf))).toEqual(new Set(["var(--chart-1)"]));
    }
  });

  it("draws its geometry left to right on a right-to-left page", () => {
    expect(draw(326, CATEGORIES, values).getAttribute("style")).toBe("direction:ltr");
  });

  it("cuts a label past two fifths of the width, keeping the whole in its title", () => {
    const long = draw(326, ["Household repairs and maintenance", ...CATEGORIES.slice(1)], values);
    const first = long.querySelector("text.category")!;
    const shown = first.firstChild!.textContent!;
    expect(shown).toMatch(/^Household.*…$/);
    expect(shown.length * 6.8).toBeLessThanOrEqual(326 * 0.4);
    expect(first.querySelector("title")?.textContent).toBe("Household repairs and maintenance");
  });

  it("draws a negative as no bar, its figure still said", () => {
    const less = [...values.slice(0, 7), -50];
    for (const s of [draw(326, CATEGORIES, less), draw(1100, CATEGORIES, less)]) {
      expect(marks(s).every((m) => Number(m.getAttribute("width") ?? 0) >= 0)).toBe(true);
      expect(marks(s)).toHaveLength(7);
    }
    expect(texts(draw(326, CATEGORIES, less), "text.figure")).toContain("-50");
  });

  it("draws a single bar in a column", () => {
    const one = draw(326, ["Housing"], [1650]);
    expect(texts(one, 'text[text-anchor="middle"]:not(.value)')).toEqual(["Housing"]);
    expect(marks(one)).toHaveLength(1);
  });

  it("fits its rows to a height it is given, and keeps thinned columns when they would be too thin", () => {
    const capped = draw(326, CATEGORIES, values, 150);
    expect(texts(capped, "text.category")).toEqual(CATEGORIES);
    expect(viewHeight(capped)).toBeCloseTo(150);
    const short = draw(326, CATEGORIES, values, 100);
    expect(texts(short, "text.category")).toEqual([]);
    expect(viewHeight(short)).toBe(100);
    const shown = texts(short, 'text[text-anchor="middle"]:not(.value)');
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(8);
    expect(shown[0]).toBe("Housing");
  });

  it("stacks several series in each bar, a slot each in order, with a legend and the total said", () => {
    const data: Series = { labels: ["Counter", "Online"], series: [{ name: "Bread", values: [30, 12] }, { name: "Pastry", values: [10, 0] }], across: true };
    const s = drawWith(bar, 600, data);
    expect(texts(s, "text.legend")).toEqual(["Bread", "Pastry"]);
    expect(marks(s).map(fillOf)).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-1)"]);
    expect(texts(s, "text.figure")).toEqual(["40", "12"]);
    expect(marks(s)[1]!.querySelector("title")?.textContent).toBe("Counter, Pastry: 10");
    // Each bar is round at both ends: its first part at its start, its last at its end, a lone part a rounded rect.
    const counter = marks(s).slice(0, 2).map((m) => m.getAttribute("d")!);
    expect(counter[0]).toMatch(/^M[\d.]+,[\d.]+H[\d.]+V[\d.]+H[\d.]+A9,9/);
    expect(counter[1]).toMatch(/^M[\d.]+,[\d.]+H[\d.]+A9,9 [^H]*H[\d.]+V/);
    expect(marks(s)[2]!.tagName).toBe("rect");
    expect(Number(marks(s)[2]!.getAttribute("rx"))).toBe(9);
  });

  it("writes its figures as told, on the axis, over a bar and on hover", () => {
    const money = (n: number): string => `$${n.toFixed(2)}`;
    const s = drawWith(bar, 1100, { labels: ["Mon", "Tue"], values: [0.25, 0.5], format: money });
    expect(texts(s, "text.tick")).toEqual(["$0.00", "$0.10", "$0.20", "$0.30", "$0.40", "$0.50"]);
    expect(texts(s, "text.value")).toEqual(["$0.25", "$0.50"]);
    expect(marks(s)[1]!.querySelector("title")?.textContent).toBe("Tue: $0.50");
  });

  it("names each mark's and key's slot as --slot, for a sheet that edges it in its own hue", () => {
    const s = drawWith(bar, 1100, { labels: ["Mon"], series: [{ name: "a", values: [1] }, { name: "b", values: [2] }] });
    const slotOf = (e: Element): string => /--slot:([^;]+)/.exec(e.getAttribute("style") ?? "")?.[1] ?? "";
    expect(marks(s).map(slotOf)).toEqual(["var(--chart-1)", "var(--chart-2)"]);
    expect([...s.querySelectorAll("rect.key")].map(slotOf)).toEqual(["var(--chart-1)", "var(--chart-2)"]);
  });

  it("paints each series in the slot given, its legend key too, so a thing keeps its colour from view to view", () => {
    const s = drawWith(bar, 1100, { labels: ["Mon"], series: [{ name: "a", values: [1] }, { name: "b", values: [2] }], slots: [3, 1] });
    expect(marks(s).map(fillOf)).toEqual(["var(--chart-3)", "var(--chart-1)"]);
    expect([...s.querySelectorAll("rect.key")].map(fillOf)).toEqual(["var(--chart-3)", "var(--chart-1)"]);
  });

  it("draws a sliver of a stack at the least height asked, and gives each column a clear box for a page's own card", () => {
    const s = drawWith(bar, 1100, { labels: ["Mon", "Tue"], series: [{ name: "a", values: [100, 100] }, { name: "b", values: [0.01, 0] }], least: 3, hits: true });
    const sliver = marks(s).find((m) => fillOf(m) === "var(--chart-2)")!;
    const ys = [...sliver.getAttribute("d")!.matchAll(/[\d.]+,([\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(3);
    expect([...s.querySelectorAll("rect.hit")].map((r) => r.getAttribute("data-i"))).toEqual(["0", "1"]);
    expect(s.querySelectorAll(".mark title")).toHaveLength(0);
  });

  it("keeps a lone series free of a legend", () => {
    expect(draw(600, CATEGORIES, values).querySelectorAll("text.legend")).toHaveLength(0);
  });
});

describe("partsOf", () => {
  it("folds a ninth series and past into Other, never a ninth colour", () => {
    const series = Array.from({ length: 10 }, (_, i) => ({ name: `S${i + 1}`, values: [i + 1, 1] }));
    const parts = partsOf({ labels: ["a", "b"], series });
    expect(parts).toHaveLength(SLOTS);
    expect(parts.at(-1)).toEqual({ name: "Other", values: [8 + 9 + 10, 3] });
  });
});

describe("line", () => {
  const labels = ["Mon", "Tue", "Wed", "Thu", "Fri"];

  it("marks and says its last point, and says every point on hover", () => {
    const s = drawWith(line, 600, { labels, values: [3, 5, 4, 8, 6] });
    expect(texts(s, "text.value")).toEqual(["6"]);
    expect(s.querySelectorAll("circle.dot")).toHaveLength(1);
    expect([...s.querySelectorAll("circle.hit title")].map((t) => t.textContent)).toEqual(["Mon: 3", "Tue: 5", "Wed: 4", "Thu: 8", "Fri: 6"]);
  });

  it("draws several series a line each in slot order, with a legend and no area", () => {
    const s = drawWith(line, 600, { labels, series: [{ name: "Shop", values: [1, 2, 3, 4, 5] }, { name: "Web", values: [2, 2, 2, 2, 2] }] });
    expect([...s.querySelectorAll("path.line")].map((p) => p.getAttribute("style"))).toEqual(["stroke:var(--chart-1)", "stroke:var(--chart-2)"]);
    expect(s.querySelectorAll("path.area")).toHaveLength(0);
    expect(texts(s, "text.legend")).toEqual(["Shop", "Web"]);
  });
});

describe("pie", () => {
  it("draws a ring of parts in slot order whose shares sum to the whole", () => {
    const s = drawWith(pie, 600, { labels: ["Counter", "Pre-order", "Delivery"], values: [50, 30, 20] });
    expect(marks(s).map(fillOf)).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]);
    const shares = texts(s, "text.figure").map((t) => Number(t.replace("%", "")));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("folds a ninth part and past into Other", () => {
    const s = drawWith(pie, 600, { labels: CATEGORIES.concat(["Gifts", "Travel"]), values: Array.from({ length: 10 }, () => 10) });
    expect(texts(s, "text.legend")).toHaveLength(SLOTS);
    expect(texts(s, "text.legend").at(-1)).toBe("Other");
  });

  it("puts its legend under the ring on a phone, beside it on a desktop", () => {
    const y = (s: SVGSVGElement): number => Number(s.querySelector("text.legend")!.getAttribute("y"));
    const data = { labels: ["A", "B"], values: [1, 1] };
    expect(y(drawWith(pie, 340, data))).toBeGreaterThan(200);
    expect(y(drawWith(pie, 800, data))).toBeLessThan(200);
  });
});
