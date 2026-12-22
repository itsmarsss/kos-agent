/**
 * Small charts for an HTML page, drawn as SVG in KOS's theme: a page has no
 * network, so it cannot fetch a charting library, and most pages need a bar,
 * a line or a share of a whole and nothing more.
 *
 * Series take the validated categorical slots (--chart-1 to --chart-8) in
 * order, never the state colours; a plot has recessive gridlines at round
 * ticks from zero; marks are thin with rounded data ends; every mark says
 * its value on hover; a share is a ring with gaps and a legend of figures.
 * Two or more series get a legend of squares above the plot.
 */

export interface Series {
  labels: (string | number)[];
  /** One series: a value for each label. */
  values?: number[];
  /** Several series, each a value for each label: stacked in a bar, a line each in a line chart. */
  series?: { name: string; values: number[] }[];
  /** Bars always run across, one a row, as a list of categories reads best. */
  across?: boolean;
  /** Height in px; the width follows the element. */
  height?: number;
  /** How a figure is written on the axis, over a bar and on hover: "$0.25" for money. A few characters, as `short` writes them, unless given. */
  format?: (n: number) => string;
  /** Each series' slot, 1 to 8, where a page keeps a thing's colour the same from view to view; in order unless given. */
  slots?: number[];
  /** Columns only: the least height in px a part of a stack is drawn, so a sliver is seen. */
  least?: number;
  /** Columns only: a clear box over each column (`.hit`, `data-i`) for a page's own card on hover or tap, in place of each mark's title. */
  hits?: boolean;
}

const NS = "http://www.w3.org/2000/svg";
/** The categorical slots: a ninth part folds into Other, never a generated colour. */
export const SLOTS = 8;
const slot = (i: number): string => `var(--chart-${Math.min(i, SLOTS - 1) + 1})`;
/** The k-th series' slot, from 0: the one given, else its place. */
const slotAt = (data: Series, k: number): number => (data.slots?.[k] ?? k + 1) - 1;
/** A mark's or a swatch's paint: its slot, and the slot again as --slot, for a sheet that edges it in its own hue. */
const paint = (i: number): string => `fill:${slot(i)};--slot:${slot(i)}`;
/** Room under the plot for the x labels, and over it for the top figure. */
const BOTTOM = 26;
const TOP = 10;
/** The space a label keeps from the next, and from its bar. */
const LABEL_GAP = 8;
/** One bar's row when the bars run across, the least a row may shrink to under a height, and a bar's thickness in one. */
const ROW = 36;
const MIN_ROW = 16;
const THICK = 18;
/** Bars run across only for categories; more than this is a series, which keeps its columns. */
const MAX_ROWS = 16;
/** The widest a column is drawn, and the most columns that carry their figure. */
const COLUMN_MAX = 56;
const VALUES_MAX = 12;
/** A legend's row, and its square. */
const LEGEND_ROW = 22;
const SWATCH = 10;
/** About how wide a character draws at the chart's 12 to 13 px, for a chart not laid out. */
const CHAR_PX = 6.8;
/** A ring's hole, as a share of its radius, and the gap between its parts, in radians. */
const HOLE = 0.62;
const RING_GAP = 0.025;
/** Under this width a ring's legend goes under it instead of beside it. */
const RING_STACK = 420;

function svg(el: Element, width: number, height: number): SVGSVGElement {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", `0 0 ${width} ${height}`);
  s.setAttribute("class", "kos-chart");
  // Its geometry runs left to right, whatever the page's direction.
  s.setAttribute("style", "direction:ltr");
  el.replaceChildren(s);
  return s;
}

function add(parent: Element, tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

/** A figure in a few characters: 1.2k, 3M, 0.25. */
export function short(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n * 100) / 100);
}

function widthOf(el: Element, fallback: number): number {
  return Math.max(240, Math.round(el.getBoundingClientRect().width) || fallback);
}

/** How wide a label draws: as laid out, or by its length where nothing is laid out yet. */
function textWidth(t: SVGTextContentElement): number {
  return t.getComputedTextLength?.() || (t.textContent ?? "").length * CHAR_PX;
}

/** How wide each label draws in this chart: all placed, then read in one pass, so the page lays out once. */
function widths(s: SVGSVGElement, labels: string[], cls = ""): number[] {
  const texts = labels.map((l) => add(s, "text", cls ? { class: cls } : {}, l) as SVGTextContentElement);
  const out = texts.map(textWidth);
  for (const t of texts) t.remove();
  return out;
}

/** Cut a label of this width to its room with an ellipsis, the whole of it in its title. */
function fit(t: SVGElement, width: number, room: number): void {
  if (width <= room) return;
  const text = t as SVGTextContentElement;
  const whole = text.textContent ?? "";
  const cut = (n: number): string => `${whole.slice(0, n).trimEnd()}…`;
  // The longest start that fits, found by halves: a read for each, not one for each character.
  let lo = 1;
  let hi = whole.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    text.textContent = cut(mid);
    if (textWidth(text) <= room) lo = mid;
    else hi = mid - 1;
  }
  text.textContent = cut(lo);
  add(text, "title", {}, whole);
}

/** Round ticks from zero past the largest value: 0, 500, 1,000, 1,500. */
export function ticks(max: number, count = 5): number[] {
  const raw = (max > 0 ? max : 1) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let i = 0; i * step < max + step * 0.999; i += 1) out.push(+(i * step).toPrecision(12));
  return out.length > 1 ? out : [0, step];
}

interface Part {
  name: string;
  values: number[];
}

/** The series a chart draws: its own, or its one list of values unnamed; past eight, the rest fold into Other. */
export function partsOf(data: Series): Part[] {
  const all = data.series?.length ? data.series : [{ name: "", values: data.values ?? [] }];
  if (all.length <= SLOTS) return all;
  const rest = all.slice(SLOTS - 1);
  const n = Math.max(...rest.map((p) => p.values.length));
  const other = Array.from({ length: n }, (_, i) => rest.reduce((a, p) => a + Math.max(0, p.values[i] ?? 0), 0));
  return [...all.slice(0, SLOTS - 1), { name: "Other", values: other }];
}

/** Each label's total over its series, a negative counting as none. */
function totals(parts: Part[], n: number): number[] {
  return Array.from({ length: n }, (_, i) => parts.reduce((a, p) => a + Math.max(0, p.values[i] ?? 0), 0));
}

/** A column with only its data end rounded, as a path. */
function column(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** A part of a bar run across, its start rounded if it is the first and its end if it is the last. */
function segment(x: number, y: number, w: number, h: number, start: boolean, end: boolean): string {
  const r = Math.min(h / 2, w / 2);
  const a = start ? r : 0;
  const b = end ? r : 0;
  return `M${x + a},${y}H${x + w - b}${b ? `A${b},${b} 0 0 1 ${x + w - b},${y + h}` : `V${y + h}`}H${x + a}${a ? `A${a},${a} 0 0 1 ${x + a},${y}` : `V${y}`}Z`;
}

/** What a mark says on hover: its label, its series where there are several, its figure. */
const said = (label: string, part: Part, v: number, fmt: (n: number) => string): string => `${label}${part.name ? `, ${part.name}` : ""}: ${fmt(v)}`;

/**
 * The names of two or more series as a row of squares above the plot, run
 * onto a second line where they do not fit. Returns the height it took.
 */
function legend(s: SVGSVGElement, names: string[], w: number, slotOf: (k: number) => number = (k) => k): number {
  if (names.length < 2) return 0;
  const sizes = widths(s, names, "legend");
  let x = 0;
  let y = 0;
  names.forEach((name, i) => {
    const room = SWATCH + 6 + sizes[i]! + 18;
    if (x > 0 && x + room > w) {
      x = 0;
      y += LEGEND_ROW;
    }
    add(s, "rect", { x, y: y + 4, width: SWATCH, height: SWATCH, rx: 2, class: "key", style: paint(slotOf(i)) });
    add(s, "text", { x: x + SWATCH + 6, y: y + 13, class: "legend" }, name);
    x += room;
  });
  return y + LEGEND_ROW + 8;
}

/** The plot's frame: gridlines at round ticks with their figures at the left, the baseline stronger. */
function plot(s: SVGSVGElement, w: number, h: number, top: number, max: number, fmt: (n: number) => string): { left: number; y: (v: number) => number } {
  const t = ticks(max);
  const high = t[t.length - 1]!;
  const left = Math.ceil(Math.max(...widths(s, t.map(fmt), "tick"))) + 10;
  const y = (v: number): number => h - BOTTOM - ((h - BOTTOM - top - TOP) * Math.max(0, v)) / high;
  for (const v of t) {
    add(s, "line", { x1: left, y1: y(v), x2: w, y2: y(v), class: v === 0 ? "axis" : "gridline" });
    add(s, "text", { x: left - 8, y: y(v) + 4, "text-anchor": "end", class: "tick" }, fmt(v));
  }
  return { left, y };
}

/** Every how many labels has room beside the next, at a step of this many px. */
const thin = (sizes: number[], step: number): number => Math.max(1, Math.ceil((Math.max(0, ...sizes) + LABEL_GAP) / step));

/**
 * Bars side by side while every label fits under its own; past that, as on a
 * phone with a word for each category, one bar a row, its label at its left
 * and its figure at the right edge, so no label is ever drawn over another.
 * A height too short for rows, or more bars than categories have, keeps the
 * columns and labels as many as have room. Several series stack in each bar.
 */
export function bar(el: Element, data: Series): void {
  const w = widthOf(el, 600);
  const parts = partsOf(data);
  const n = Math.max(1, ...parts.map((p) => p.values.length));
  const labels = Array.from({ length: n }, (_, i) => String(data.labels[i] ?? ""));
  const sizes = widths(svg(el, w, 1), labels);
  const row = Math.min(ROW, data.height ? (data.height - 8) / n : ROW);
  const fits = thin(sizes, (w - 48) / n) === 1 && !data.across;
  if (fits || n > MAX_ROWS || row < MIN_ROW) return columns(el, data, parts, labels, sizes);
  rows(el, data, parts, labels, w, row);
}

function columns(el: Element, data: Series, parts: Part[], labels: string[], sizes: number[]): void {
  const w = widthOf(el, 600);
  const h = data.height ?? 240;
  const s = svg(el, w, h);
  const top = legend(s, parts.map((p) => p.name), w, (k) => slotAt(data, k));
  const n = labels.length;
  const sums = totals(parts, n);
  const fmt = data.format ?? short;
  const { left, y } = plot(s, w, h, top, Math.max(0, ...sums), fmt);
  const least = data.least ?? 0;
  const step = (w - left) / n;
  const every = thin(sizes, step);
  const bw = Math.min(COLUMN_MAX, step * 0.62);
  const showValues = n <= VALUES_MAX && bw >= 22;
  for (let i = 0; i < n; i += 1) {
    const cx = left + i * step + step / 2;
    const live = parts.flatMap((p, k) => ((p.values[i] ?? 0) > 0 ? [{ k, v: p.values[i]! }] : []));
    let base = 0;
    // Where the stack has reached, in px: a part under `least` is drawn at it and the rest sit on top.
    let reached = y(0);
    live.forEach(({ k, v }, j) => {
      const y0 = reached;
      const y1 = Math.min(y(base + v), y0 - least - (j > 0 ? 2 : 0));
      // The 2 px between stacked parts is the surface showing through; the top part alone has its data end rounded.
      const gap = j > 0 ? 2 : 0;
      const d = j === live.length - 1 ? column(cx - bw / 2, y1, bw, y0 - y1 - gap, 4) : `M${cx - bw / 2},${y0 - gap}H${cx + bw / 2}V${y1}H${cx - bw / 2}Z`;
      const mark = add(s, "path", { d, class: "mark", style: paint(slotAt(data, k)), "data-i": i });
      if (!data.hits) add(mark, "title", {}, said(labels[i]!, parts[k]!, v, fmt));
      base += v;
      reached = y1;
    });
    if (showValues && sums[i]! > 0) add(s, "text", { x: cx, y: y(sums[i]!) - 6, "text-anchor": "middle", class: "value" }, fmt(sums[i]!));
    if (i % every === 0) add(s, "text", { x: cx, y: h - BOTTOM + 17, "text-anchor": "middle" }, labels[i]!);
  }
  if (data.hits) for (let i = 0; i < n; i += 1) add(s, "rect", { x: left + i * step, y: top, width: step, height: h - BOTTOM - top, class: "hit", "data-i": i });
}

function rows(el: Element, data: Series, parts: Part[], labels: string[], w: number, row: number): void {
  const n = labels.length;
  const s = svg(el, w, 1);
  const sizes = widths(s, labels, "category");
  const top = legend(s, parts.map((p) => p.name), w, (k) => slotAt(data, k));
  const h = top + n * row + 8;
  s.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const sums = totals(parts, n);
  const max = Math.max(0, ...sums) || 1;
  // A lone negative draws no bar but keeps its figure.
  const fmt = data.format ?? short;
  const figures = sums.map((t, i) => fmt(parts.length === 1 && (parts[0]!.values[i] ?? 0) < 0 ? parts[0]!.values[i]! : t));
  // The labels take what they need, up to two fifths; a longer one is cut to fit. The figures stand at the right edge.
  const room = Math.min(Math.max(0, ...sizes), w * 0.4);
  const left = room + LABEL_GAP * 2;
  const span = Math.max(1, w - left - Math.max(0, ...widths(s, figures, "figure")) - LABEL_GAP * 3);
  const thick = Math.min(THICK, row * 0.55);
  for (let i = 0; i < n; i += 1) {
    const mid = top + 4 + i * row + row / 2;
    // Both ends of a bar are round, however many parts it has: the first part rounds its start, the last its end.
    const live = parts.flatMap((p, k) => ((p.values[i] ?? 0) > 0 ? [{ p, k, bw: (span * p.values[i]!) / max }] : []));
    let x = left;
    live.forEach(({ p, k, bw }, j) => {
      const first = j === 0;
      const last = j === live.length - 1;
      const width = Math.max(0, bw - (last ? 0 : 2));
      const y = mid - thick / 2;
      const attrs = { class: "mark", style: paint(slotAt(data, k)) };
      const mark = live.length === 1 ? add(s, "rect", { x, y, width, height: thick, rx: Math.min(thick / 2, width / 2), ...attrs }) : add(s, "path", { d: segment(x, y, width, thick, first, last), ...attrs });
      add(mark, "title", {}, said(labels[i]!, p, p.values[i]!, fmt));
      x += bw;
    });
    fit(add(s, "text", { x: 0, y: mid + 4, class: "category" }, labels[i]!), sizes[i]!, room);
    add(s, "text", { x: w, y: mid + 4, "text-anchor": "end", class: "figure" }, figures[i]!);
  }
}

/** A 2 px line over a faint area, its last point marked and said; several series a line each. Every point says its value on hover. */
export function line(el: Element, data: Series): void {
  const w = widthOf(el, 600);
  const h = data.height ?? 240;
  const s = svg(el, w, h);
  const parts = partsOf(data);
  const top = legend(s, parts.map((p) => p.name), w, (k) => slotAt(data, k));
  const n = Math.max(1, ...parts.map((p) => p.values.length));
  const labels = Array.from({ length: n }, (_, i) => String(data.labels[i] ?? ""));
  const fmt = data.format ?? short;
  const { left, y } = plot(s, w, h, top, Math.max(0, ...parts.flatMap((p) => p.values)), fmt);
  const one = parts.length === 1;
  const step = n <= 1 ? 0 : (w - left - 12 - (one ? 40 : 12)) / (n - 1);
  const x = (i: number): number => left + 12 + i * step;
  parts.forEach((p, k) => {
    const pts = p.values.map((v, i) => [x(i), y(v)] as const);
    if (!pts.length) return;
    const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${px},${py}`).join("");
    if (one) add(s, "path", { d: `${d}L${x(pts.length - 1)},${y(0)}L${x(0)},${y(0)}Z`, class: "area", style: `fill:${slot(slotAt(data, k))}` });
    add(s, "path", { d, class: "line", style: `stroke:${slot(slotAt(data, k))}` });
    const [lx, ly] = pts[pts.length - 1]!;
    add(s, "circle", { cx: lx, cy: ly, r: 4, class: "dot", style: `fill:${slot(slotAt(data, k))}` });
    if (one) add(s, "text", { x: lx + 8, y: ly + 4, class: "value" }, fmt(p.values[pts.length - 1]!));
    pts.forEach(([px, py], i) => add(add(s, "circle", { cx: px, cy: py, r: 10, class: "hit" }), "title", {}, said(labels[i]!, p, p.values[i]!, fmt)));
  });
  const every = Math.max(Math.ceil(n / 8), thin(widths(s, labels), step || w));
  labels.forEach((l, i) => {
    if (i % every === 0) add(s, "text", { x: x(i), y: h - BOTTOM + 17, "text-anchor": "middle" }, l);
  });
}

/** A share of a whole as a ring with gaps between its parts, and a legend of each part's figure; past eight, the rest fold into Other. */
export function pie(el: Element, data: Series): void {
  const w = widthOf(el, 480);
  const h = data.height ?? 220;
  const values = data.values ?? data.series?.[0]?.values ?? [];
  let parts = values.map((v, i) => ({ label: String(data.labels[i] ?? ""), value: Math.max(0, v) }));
  if (parts.length > SLOTS) {
    const rest = parts.slice(SLOTS - 1).reduce((a, p) => a + p.value, 0);
    parts = [...parts.slice(0, SLOTS - 1), { label: "Other", value: rest }];
  }
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const stacked = w < RING_STACK;
  const r = Math.min(h / 2 - 6, stacked ? w / 2 - 12 : 110);
  const legendH = parts.length * 24;
  const height = stacked ? r * 2 + 20 + legendH : Math.max(h, legendH + 12);
  const s = svg(el, w, height);
  const cx = stacked ? w / 2 : r + 6;
  const cy = stacked ? r + 6 : height / 2;
  const inner = r * HOLE;
  const gap = parts.length > 1 ? RING_GAP / 2 : 0;
  const at = (a: number, rad: number): string => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
  let angle = -Math.PI / 2;
  parts.forEach((p, i) => {
    const share = p.value / total;
    const a0 = angle + gap;
    // A whole ring stops a hair short: an arc cannot start and end at one point.
    const a1 = angle + Math.min(share, 0.9999) * Math.PI * 2 - gap;
    angle += share * Math.PI * 2;
    if (a1 <= a0) return;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${at(a0, r)}A${r},${r} 0 ${large} 1 ${at(a1, r)}L${at(a1, inner)}A${inner},${inner} 0 ${large} 0 ${at(a0, inner)}Z`;
    add(add(s, "path", { d, class: "mark", style: paint(i) }), "title", {}, `${p.label}: ${Math.round(share * 100)}%`);
  });
  const lx = stacked ? 8 : cx + r + 28;
  const ly = stacked ? r * 2 + 26 : cy - legendH / 2 + 4;
  const lw = Math.min(w - lx - 4, 320);
  const sizes = widths(s, parts.map((p) => p.label), "legend");
  parts.forEach((p, i) => {
    const yy = ly + i * 24;
    add(s, "rect", { x: lx, y: yy, width: SWATCH, height: SWATCH, rx: 2, class: "key", style: paint(i) });
    fit(add(s, "text", { x: lx + 18, y: yy + 9, class: "legend" }, p.label), sizes[i]!, lw - 70);
    add(s, "text", { x: lx + lw, y: yy + 9, "text-anchor": "end", class: "figure" }, `${Math.round((p.value / total) * 100)}%`);
  });
}
