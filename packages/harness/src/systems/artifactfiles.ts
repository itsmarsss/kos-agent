import { createHash } from "node:crypto";

import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";

import { HTML_PAGE_MAX, PART_ID_RE, sheetErrors, type ArtifactKind, type PartAnchor, type SheetBook } from "@kos/shared";

/**
 * An artifact's content as files, kept by path in its own folder, and the
 * one document its kind's runtime reads, assembled from them.
 *
 * A deck is deck.json (the slides' order and their notes) and one
 * slides/<id>.html per slide; a doc is doc.json (its sections' order) and
 * one sections/<id>.html per section; a sheet is book.json, its workbook. A
 * page is index.html, with datasets/<id>.json or .csv and sources.json when
 * it shows data. Any typed kind may add <kind>.css and shell.html, the page
 * around its content (`<!--kos:content-->` marks where). One file,
 * index.html, is a whole document of any kind: every artifact from before
 * files, and every plain page.
 *
 * The files are content, never code KOS runs: what the frame shows is the
 * assembled document, held to every check a written document is, in the
 * same sandbox. Paths are a fixed set of names per kind, so none can leave
 * the folder. Each slide and section carries its id in the assembled
 * document as `data-kos-part`, a stable anchor for what points at it.
 */

export type ArtifactFiles = Record<string, string>;

/** The one file a whole document is kept in. */
export const INDEX = "index.html";
/** KOS's own index of an artifact's files, beside them. */
export const MANIFEST = "manifest.json";
/** Where a typed kind's content goes in its shell. */
export const MARKER = "<!--kos:content-->";
/** The attribute that names a slide or a section in the assembled document. */
export const PART_ATTR = "data-kos-part";
/** A dataset's script in an assembled page. */
export const DATASET_ATTR = "data-kos-dataset";

export const FILES_MAX = 200;
export const FILE_MAX = HTML_PAGE_MAX;
export const PARTS_MAX = 150;
export const NOTES_MAX = 5000;

type Typed = Exclude<ArtifactKind, "page">;
const isTyped = (kind: ArtifactKind): kind is Typed => kind !== "page";

const SEG = "[a-z0-9][a-z0-9-]{0,47}";
const PATHS: Record<ArtifactKind, RegExp> = {
  deck: new RegExp(`^(deck\\.json|deck\\.css|shell\\.html|slides/${SEG}\\.html)$`),
  doc: new RegExp(`^(doc\\.json|doc\\.css|shell\\.html|sections/${SEG}\\.html)$`),
  sheet: /^(book\.json|sheet\.css|shell\.html)$/,
  page: new RegExp(`^(index\\.html|sources\\.json|datasets/${SEG}\\.(json|csv))$`),
};

/** What each kind keeps, said to the model. */
export const LAYOUT_WORDS: Record<ArtifactKind, string> = {
  deck: "deck.json, slides/<id>.html, and deck.css or shell.html if it needs them",
  doc: "doc.json, sections/<id>.html, and doc.css or shell.html if it needs them",
  sheet: "book.json, and sheet.css or shell.html if it needs them",
  page: "index.html, datasets/<id>.json or .csv, and sources.json",
};

/** A typed kind's own JSON file, and the folder of its parts. */
const DATA_FILE: Record<Typed, string> = { deck: "deck.json", doc: "doc.json", sheet: "book.json" };
const PART_DIR = { deck: "slides", doc: "sections" } as const;
const PART_KEY = { deck: "slides", doc: "sections" } as const;

/** The element a typed kind's runtime reads, and the shell it has when none is written. */
const REGION: Record<Typed, { tag: string; attr: string; shell: string }> = {
  deck: { tag: "main", attr: "data-deck", shell: `<main data-deck>${MARKER}</main>` },
  doc: { tag: "article", attr: "data-doc", shell: `<article data-doc>${MARKER}</article>` },
  sheet: { tag: "script", attr: "data-sheet", shell: `<script type="application/json" data-sheet>${MARKER}</script>` },
};

/* ------------------------------------------------------------------ */
/* Paths and files                                                     */
/* ------------------------------------------------------------------ */

/** Whether an artifact is one whole document. */
export const isSingle = (files: ArtifactFiles): boolean => {
  const paths = Object.keys(files);
  return paths.length === 1 && paths[0] === INDEX;
};

/** Why a path is not one a kind keeps, or undefined when it is. */
export function pathRefusal(kind: ArtifactKind, path: unknown): string | undefined {
  if (typeof path !== "string" || path === "") return "a path names one of the artifact's files, such as slides/intro.html";
  if (path === MANIFEST) return "manifest.json is KOS's own index of the files, and changes with them";
  if (path === INDEX || PATHS[kind].test(path)) return undefined;
  return `${path} is not a file a ${kind} keeps: it keeps ${LAYOUT_WORDS[kind]} (an <id> is lower-case letters, digits and dashes), or one whole document as index.html`;
}

type Node = DefaultTreeAdapterMap["childNode"] | DefaultTreeAdapterMap["parentNode"];
type Element = DefaultTreeAdapterMap["element"];

const isElement = (node: Node): node is Element => "tagName" in node;
const isText = (node: Node): node is DefaultTreeAdapterMap["textNode"] => node.nodeName === "#text";
const isComment = (node: Node): boolean => node.nodeName === "#comment";
const blank = (node: Node): boolean => isComment(node) || (isText(node) && node.value.trim() === "");
const attrOf = (el: Element, name: string): string | undefined => el.attrs.find((a) => a.name === name)?.value;
const childrenOf = (node: Node): Node[] => ("childNodes" in node ? (node.childNodes as Node[]) : []);

function* elements(node: Node): Generator<Element> {
  for (const child of childrenOf(node)) {
    if (isElement(child)) yield child;
    yield* elements(child);
  }
}

const textOf = (node: Node): string => (isText(node) ? node.value : childrenOf(node).map(textOf).join(""));

const json = (text: string, path: string): { value: unknown } | { error: string } => {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (err) {
    return { error: `${path} is not JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Why a slide's file is not one slide, or undefined. */
function slideRefusal(path: string, html: string, notesBeside: boolean): string | undefined {
  const top = childrenOf(parseFragment(html, { sourceCodeLocationInfo: true }));
  const els = top.filter(isElement);
  if (els.length !== 1 || els[0]!.tagName !== "section" || top.some((n) => !isElement(n) && !blank(n))) return `${path} holds one <section>, the slide, and nothing beside it`;
  const section = els[0]!;
  if (!section.sourceCodeLocation?.endTag) return `${path}: the <section> needs its </section>`;
  if ([section, ...elements(section)].some((el) => attrOf(el, PART_ATTR) !== undefined)) return `${path}: ${PART_ATTR} is KOS's, set from the file's name`;
  if (notesBeside && [...elements(section)].some((el) => el.tagName === "aside" && /(^|\s)notes(\s|$)/.test(attrOf(el, "class") ?? ""))) {
    return `${path} has its own <aside class="notes"> and deck.json has notes for it too; keep them in deck.json`;
  }
  return undefined;
}

/** Why a section's file is not one section of a doc, or undefined. */
function sectionRefusal(path: string, html: string): string | undefined {
  const top = childrenOf(parseFragment(html)).filter((n) => !blank(n));
  if (top.length === 0) return `${path} is empty`;
  if ([...elements(parseFragment(html))].some((el) => attrOf(el, PART_ATTR) !== undefined)) return `${path}: ${PART_ATTR} is KOS's, set from the file's name`;
  if (top.slice(1).some((n) => isElement(n) && n.tagName === "h2")) return `${path} holds one section: an <h2> may only lead it; put the next <h2> in a section of its own`;
  return undefined;
}

/** What is wrong with the order file of a deck or a doc, against the parts the files hold. */
function orderErrors(kind: "deck" | "doc", files: ArtifactFiles): { ids: string[]; notes: Record<string, string>; errors: string[] } {
  const file = DATA_FILE[kind];
  const key = PART_KEY[kind];
  const dir = PART_DIR[kind];
  const none = { ids: [], notes: {} };
  if (files[file] === undefined) return { ...none, errors: [`a ${kind} kept as files has ${file}`] };
  const parsed = json(files[file], file);
  if ("error" in parsed) return { ...none, errors: [parsed.error] };
  const data = parsed.value;
  if (!isObject(data)) return { ...none, errors: [`${file} is an object`] };
  const known = kind === "deck" ? ["slides", "notes"] : ["sections"];
  const odd = Object.keys(data).filter((k) => !known.includes(k));
  if (odd.length) return { ...none, errors: [`${file} holds ${known.join(" and ")}, not ${odd.join(", ")}`] };
  const ids = data[key];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !PART_ID_RE.test(id))) return { ...none, errors: [`${file}.${key} is the list of ids in order, each lower-case letters, digits and dashes`] };
  const errors: string[] = [];
  if (new Set(ids).size !== ids.length) errors.push(`${file}.${key} names an id twice`);
  if (kind === "deck" && ids.length === 0) errors.push("a deck has at least one slide");
  if (ids.length > PARTS_MAX) errors.push(`${file}.${key} has ${ids.length}; the most is ${PARTS_MAX}`);
  for (const id of ids as string[]) if (files[`${dir}/${id}.html`] === undefined) errors.push(`${file}.${key} names ${id}, and ${dir}/${id}.html is not there`);
  for (const path of Object.keys(files)) {
    if (path.startsWith(`${dir}/`) && !(ids as string[]).includes(path.slice(dir.length + 1, -".html".length))) errors.push(`${path} is not in ${file}.${key}; add it there, or delete the file`);
  }
  const notes: Record<string, string> = {};
  if (data.notes !== undefined) {
    if (!isObject(data.notes)) errors.push("deck.json.notes maps a slide's id to what to say");
    else
      for (const [id, said] of Object.entries(data.notes)) {
        if (!(ids as string[]).includes(id)) errors.push(`deck.json.notes names ${id}, which is no slide`);
        else if (typeof said !== "string" || said.length > NOTES_MAX) errors.push(`deck.json.notes.${id} is text of at most ${NOTES_MAX} characters`);
        else notes[id] = said;
      }
  }
  return { ids: ids as string[], notes, errors };
}

/** The ids of a page's datasets, by file. */
const datasetsOf = (files: ArtifactFiles): [string, string][] =>
  Object.keys(files)
    .filter((p) => p.startsWith("datasets/"))
    .sort()
    .map((p) => [p, p.slice("datasets/".length).replace(/\.(json|csv)$/, "")]);

/**
 * What is wrong with an artifact's files, as sentences the model can act on;
 * empty when they make a whole artifact of their kind. The document they
 * assemble to is then held to every check a written one is.
 */
export function filesErrors(kind: ArtifactKind, files: ArtifactFiles): string[] {
  const paths = Object.keys(files);
  if (paths.length === 0) return ["an artifact has at least one file"];
  if (paths.length > FILES_MAX) return [`an artifact keeps at most ${FILES_MAX} files`];
  const errors: string[] = [];
  for (const path of paths) {
    const refused = pathRefusal(kind, path);
    if (refused) errors.push(refused);
    else if (typeof files[path] !== "string") errors.push(`${path} is text`);
    else if (files[path]!.length > FILE_MAX) errors.push(`${path} is ${files[path]!.length} characters; the most is ${FILE_MAX}`);
  }
  if (errors.length || isSingle(files)) return errors;
  if (isTyped(kind) && files[INDEX] !== undefined) return [`index.html is a whole ${kind} in one document; kept as files, a ${kind} is ${LAYOUT_WORDS[kind]}, without index.html`];
  if (files["shell.html"] !== undefined && files["shell.html"].split(MARKER).length !== 2) errors.push(`shell.html marks where the content goes with ${MARKER}, once`);
  const css = files[`${kind}.css`];
  if (css !== undefined && /<\/style/i.test(css)) errors.push(`${kind}.css is a stylesheet, with no </style> in it`);
  if (kind === "deck" || kind === "doc") {
    const { ids, notes, errors: order } = orderErrors(kind, files);
    errors.push(...order);
    if (order.length === 0) {
      for (const id of ids) {
        const path = `${PART_DIR[kind]}/${id}.html`;
        const refused = kind === "deck" ? slideRefusal(path, files[path]!, notes[id] !== undefined) : sectionRefusal(path, files[path]!);
        if (refused) errors.push(refused);
      }
    }
  } else if (kind === "sheet") {
    if (files["book.json"] === undefined) return ["a sheet kept as files has book.json, its workbook"];
    const parsed = json(files["book.json"], "book.json");
    if ("error" in parsed) errors.push(parsed.error);
    else errors.push(...sheetErrors(parsed.value).map((e) => `book.json: ${e}`));
  } else {
    if (files[INDEX] === undefined) return ["a page kept as files has index.html, the page itself"];
    const datasets = datasetsOf(files);
    const ids = datasets.map(([, id]) => id);
    if (new Set(ids).size !== ids.length) errors.push("two datasets have one id: keep one of its .json and .csv");
    for (const [path] of datasets) {
      if (path.endsWith(".json")) {
        const parsed = json(files[path]!, path);
        if ("error" in parsed) errors.push(parsed.error);
      }
    }
    if (files["sources.json"] !== undefined) {
      const parsed = json(files["sources.json"], "sources.json");
      if ("error" in parsed) errors.push(parsed.error);
      else if (!isObject(parsed.value) || Object.entries(parsed.value).some(([id, s]) => !ids.includes(id) || !isObject(s) || Object.values(s).some((v) => typeof v !== "string"))) {
        errors.push("sources.json maps a dataset's id to where it came from, as { field: text }");
      }
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/* Assembling the document                                             */
/* ------------------------------------------------------------------ */

const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, "&quot;");
/** JSON inside a script: a "<" only ever sits in a string, where < reads the same, so the text can never end its script. */
const scriptJson = (text: string): string => text.replace(/</g, "\\u003c");

/** Where a head's first child goes: after <head>, else after <html>, else after the doctype, else at the start. */
function headStart(html: string): number {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const root = doc.childNodes.find((n) => isElement(n) && n.tagName === "html") as Element | undefined;
  const head = root?.childNodes.find((n) => isElement(n) && n.tagName === "head") as Element | undefined;
  const at = head?.sourceCodeLocation?.startTag?.endOffset ?? root?.sourceCodeLocation?.startTag?.endOffset;
  if (at !== undefined) return at;
  const doctype = doc.childNodes.find((n) => n.nodeName === "#documentType");
  return doctype?.sourceCodeLocation?.endOffset ?? 0;
}

const insertAt = (html: string, at: number, text: string): string => html.slice(0, at) + text + html.slice(at);

/** A part with its anchor on its first element, and a slide's notes from deck.json before its end. */
function anchored(part: string, id: string, notes?: string): string {
  const first = childrenOf(parseFragment(part, { sourceCodeLocationInfo: true })).find(isElement);
  const loc = first?.sourceCodeLocation;
  if (!first || !loc?.startTag) return part;
  let out = part;
  if (notes !== undefined && loc.endTag) {
    const said = notes
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => `<p>${escapeText(l)}</p>`)
      .join("");
    out = insertAt(out, loc.endTag.startOffset, `<aside class="notes">${said}</aside>`);
  }
  return insertAt(out, loc.startTag.startOffset + 1 + first.tagName.length, ` ${PART_ATTR}="${escapeAttr(id)}"`);
}

/** The parts of a deck or a doc in order, each with its id. */
function partsOf(kind: "deck" | "doc", files: ArtifactFiles): { id: string; html: string; notes?: string }[] {
  const data = JSON.parse(files[DATA_FILE[kind]]!) as { slides?: string[]; sections?: string[]; notes?: Record<string, string> };
  return (data[PART_KEY[kind]] ?? []).map((id) => ({ id, html: files[`${PART_DIR[kind]}/${id}.html`]!, ...(data.notes?.[id] !== undefined ? { notes: data.notes[id] } : {}) }));
}

/** A typed kind's shell with its stylesheet in its head: everything of the document but its content. */
function skeletonOf(kind: Typed, files: ArtifactFiles): string {
  const shell = files["shell.html"] ?? REGION[kind].shell;
  const css = files[`${kind}.css`];
  return css === undefined ? shell : insertAt(shell, headStart(shell), `<style>\n${css}\n</style>\n`);
}

/** What goes where the shell's marker is. */
function contentOf(kind: Typed, files: ArtifactFiles, anchors: boolean): string {
  if (kind === "sheet") return scriptJson(files["book.json"]!);
  return partsOf(kind, files)
    .map((p) => (anchors ? anchored(p.html, p.id, p.notes) : p.html))
    .join("");
}

/** A page's datasets (a CSV as its columns and rows) and sources, as JSON scripts its code reads. */
function dataScripts(files: ArtifactFiles): string {
  const scripts = datasetsOf(files).map(([path, id]) => {
    const text = path.endsWith(".csv") ? JSON.stringify(csvTable(files[path]!)) : files[path]!;
    return `<script type="application/json" ${DATASET_ATTR}="${escapeAttr(id)}">${scriptJson(text)}</script>\n`;
  });
  const sources = files["sources.json"];
  return scripts.join("") + (sources === undefined ? "" : `<script type="application/json" data-kos-sources>${scriptJson(sources)}</script>\n`);
}

/**
 * The document an artifact's files make, as the frame draws it: one whole
 * document as it is; a page with its data scripts first in its head; a
 * typed kind's content in its shell. `anchors: false` leaves out the parts'
 * ids and the notes kept in deck.json: what a migration compares.
 */
export function assemble(kind: ArtifactKind, files: ArtifactFiles, { anchors = true }: { anchors?: boolean } = {}): string {
  if (isSingle(files)) return files[INDEX]!;
  if (!isTyped(kind)) {
    const page = files[INDEX]!;
    return insertAt(page, headStart(page), dataScripts(files));
  }
  const skeleton = skeletonOf(kind, files);
  const at = skeleton.indexOf(MARKER);
  return skeleton.slice(0, at) + contentOf(kind, files, anchors) + skeleton.slice(at + MARKER.length);
}

/** The one region element of a kind in a document, with where its inside starts and ends; undefined unless there is exactly one, written with both tags. */
function regionIn(kind: Typed, html: string): { el: Element; start: number; end: number } | undefined {
  const { tag, attr } = REGION[kind];
  // A sheet's data is a JSON script, never one that runs.
  const json = (el: Element): boolean => kind !== "sheet" || attrOf(el, "type")?.trim().toLowerCase() === "application/json";
  const found = [...elements(parse(html, { sourceCodeLocationInfo: true }))].filter((el) => el.tagName === tag && attrOf(el, attr) !== undefined && json(el));
  const loc = found.length === 1 ? found[0]!.sourceCodeLocation : undefined;
  return loc?.startTag && loc.endTag ? { el: found[0]!, start: loc.startTag.endOffset, end: loc.endTag.startOffset } : undefined;
}

/**
 * Why a typed kind's files do not assemble to a document its runtime reads
 * as they say, or undefined: its content sits inside its one region element
 * and ends where the shell ends it (no part closes the region early or
 * swallows the next), and every slide or section is where its id puts it.
 */
export function assemblyRefusal(kind: ArtifactKind, files: ArtifactFiles): string | undefined {
  if (!isTyped(kind) || isSingle(files)) return undefined;
  const skeleton = skeletonOf(kind, files);
  const region = REGION[kind];
  const shellRegion = regionIn(kind, skeleton);
  const at = skeleton.indexOf(MARKER);
  const where = `one <${region.tag} ${region.attr}>${kind === "sheet" ? " (type application/json)" : ""}`;
  if (!shellRegion || at < shellRegion.start || at + MARKER.length > shellRegion.end) return `shell.html holds ${where}, written with its end tag, with ${MARKER} inside it`;
  const content = contentOf(kind, files, true);
  const html = skeleton.slice(0, at) + content + skeleton.slice(at + MARKER.length);
  const built = regionIn(kind, html);
  if (!built || built.end !== shellRegion.end + content.length - MARKER.length) return `a part ends the <${region.tag}> early or leaves an element open past it; close every element a slide or section opens, and nothing else`;
  if (kind === "sheet") return undefined;
  // A part with no element (text alone) carries no anchor.
  const ids = partsOf(kind, files)
    .filter((p) => childrenOf(parseFragment(p.html)).some(isElement))
    .map((p) => p.id);
  const marked = [...elements(built.el)].filter((el) => attrOf(el, PART_ATTR) !== undefined);
  const direct = marked.filter((el) => el.parentNode === built.el).map((el) => attrOf(el, PART_ATTR));
  if (marked.length !== direct.length) return `a ${kind === "deck" ? "slide" : "section"} sits inside another: close every element a part opens`;
  const stray = kind === "deck" && childrenOf(built.el).some((n) => (isElement(n) && n.tagName !== "section") || (isText(n) && n.value.trim() !== ""));
  if (stray || direct.join(" ") !== ids.join(" ")) return kind === "deck" ? "the deck's slides are not each one <section> in deck.json's order" : "the doc's sections are not each where doc.json puts them";
  return undefined;
}

/* ------------------------------------------------------------------ */
/* From one document to files                                          */
/* ------------------------------------------------------------------ */

/** Words as an id: lower case, dashes between, at most 40 characters; empty when nothing is left. */
function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

/** The first of `wants` that is free (as given or numbered on), else `fallback` numbered on. */
function freeId(wants: (string | undefined)[], taken: Set<string>, fallback: string): string {
  const base = wants.map((w) => (w ? slug(w) : "")).find((w) => w !== "") ?? fallback;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

interface Part {
  id: string;
  html: string;
}

/**
 * A doc's article content as its sections: a section starts at each
 * top-level element that names one (`data-kos-part`, kept as its id and
 * taken off) and at each other top-level <h2>; what comes before the first
 * is a section of its own. The text between is kept exactly as written.
 */
export function docParts(inner: string): { lead: string; parts: Part[]; trail: string } {
  const top = childrenOf(parseFragment(inner, { sourceCodeLocationInfo: true }));
  const content = top.filter((n) => !blank(n) || isComment(n));
  if (content.length === 0) return { lead: inner, parts: [], trail: "" };
  const taken = new Set<string>();
  const starts: { at: number; el?: Element }[] = [];
  for (const [i, node] of content.entries()) {
    const named = isElement(node) && attrOf(node, PART_ATTR) !== undefined;
    if (i === 0 || named || (isElement(node) && node.tagName === "h2")) starts.push({ at: node.sourceCodeLocation!.startOffset, ...(isElement(node) ? { el: node } : {}) });
  }
  const end = content.at(-1)!.sourceCodeLocation!.endOffset;
  const parts = starts.map((start, i): Part => {
    let html = inner.slice(start.at, starts[i + 1]?.at ?? end);
    const el = start.el;
    const given = el ? attrOf(el, PART_ATTR) : undefined;
    const attr = el?.sourceCodeLocation?.attrs?.[PART_ATTR];
    if (attr) html = html.slice(0, attr.startOffset - start.at - 1) + html.slice(attr.endOffset - start.at);
    const heading = el ? (el.tagName === "h2" ? textOf(el) : [...elements(el)].find((e) => e.tagName === "h1" || e.tagName === "h2")) : undefined;
    const id =
      given && PART_ID_RE.test(given) && !taken.has(given)
        ? (taken.add(given), given)
        : freeId([el ? attrOf(el, "id") : undefined, typeof heading === "string" ? heading : heading ? textOf(heading) : undefined, i === 0 ? "intro" : undefined], taken, "section");
    return { id, html };
  });
  return { lead: inner.slice(0, starts[0]!.at), parts, trail: inner.slice(end) };
}

/** What a note's words may be set in to be kept as text in deck.json: inline marks, nothing that breaks a line or draws. */
const NOTE_INLINE = new Set(["strong", "em", "b", "i", "span", "code"]);

/** Words with their spaces folded, as a reader sees them. */
const folded = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A slide's own notes as text, a paragraph a line, with where they were
 * written: its one <aside class="notes">, a child of the slide, holding
 * either words alone or paragraphs alone, each of words and inline marks.
 * Anything else (a list, a line break, words beside paragraphs) would not
 * come back the same from deck.json, so those notes stay in the slide.
 */
function slideNotes(section: Element): { text: string; start: number; end: number } | undefined {
  const asides = [...elements(section)].filter((el) => el.tagName === "aside" && /(^|\s)notes(\s|$)/.test(attrOf(el, "class") ?? ""));
  const aside = asides[0];
  const loc = aside?.sourceCodeLocation;
  if (asides.length !== 1 || aside!.parentNode !== section || !loc?.endTag) return undefined;
  const inline = (node: Node): boolean => [...elements(node)].every((el) => NOTE_INLINE.has(el.tagName));
  const kids = aside!.childNodes.filter((n) => !blank(n) || isComment(n));
  const paragraphs = kids.filter((n): n is Element => isElement(n) && n.tagName === "p");
  let lines: string[];
  if (paragraphs.length && paragraphs.length === kids.length && paragraphs.every(inline)) lines = paragraphs.map((p) => folded(textOf(p)));
  else if (!paragraphs.length && kids.every((n) => !isComment(n)) && inline(aside!)) lines = [folded(textOf(aside!))];
  else return undefined;
  return lines.length && lines.every(Boolean) ? { text: lines.join("\n"), start: loc.startOffset, end: loc.endOffset } : undefined;
}

/**
 * A deck's slides as written in its <main data-deck>, or undefined when it
 * holds anything but slides between them. A slide is named by its id, else
 * by its title, else by its place; its notes move to deck.json when they are
 * words alone, taken out of the slide with the space before them.
 */
function deckParts(inner: string): { lead: string; parts: (Part & { notes?: string })[]; trail: string } | undefined {
  const top = childrenOf(parseFragment(inner, { sourceCodeLocationInfo: true }));
  if (top.some((n) => (isElement(n) && n.tagName !== "section") || (isText(n) && n.value.trim() !== ""))) return undefined;
  const sections = top.filter(isElement);
  if (sections.length === 0 || sections.some((s) => !s.sourceCodeLocation?.endTag)) return undefined;
  const taken = new Set<string>();
  const parts = sections.map((s, i): Part & { notes?: string } => {
    const start = s.sourceCodeLocation!.startOffset;
    let html = inner.slice(start, sections[i + 1]?.sourceCodeLocation!.startOffset ?? s.sourceCodeLocation!.endOffset);
    const title = [...elements(s)].find((el) => /^h[1-3]$/.test(el.tagName));
    const notes = slideNotes(s);
    if (notes) {
      const from = notes.start - start;
      const lead = /\s*$/.exec(html.slice(0, from))![0].length;
      html = html.slice(0, from - lead) + html.slice(notes.end - start);
    }
    return { id: freeId([attrOf(s, "id"), title ? textOf(title) : undefined], taken, `slide-${i + 1}`), html, ...(notes ? { notes: notes.text } : {}) };
  });
  const end = sections.at(-1)!.sourceCodeLocation!.endOffset;
  return { lead: inner.slice(0, sections[0]!.sourceCodeLocation!.startOffset), parts, trail: inner.slice(end) };
}

/**
 * An artifact kept as one document, as files of its kind: its region split
 * into its parts, everything around them its shell, byte for byte but for a
 * deck's notes, which move to deck.json and are drawn back in their slides.
 * Undefined when it cannot be so without changing it: a page (which stays
 * index.html), a document with no one region of its kind, anything between
 * a deck's slides, a sheet whose data holds a raw "<", or files that would
 * not assemble back to exactly the same document.
 */
export function decompose(kind: ArtifactKind, html: string): ArtifactFiles | undefined {
  if (!isTyped(kind) || html.includes(MARKER)) return undefined;
  const region = regionIn(kind, html);
  if (!region) return undefined;
  const inner = html.slice(region.start, region.end);
  const around = (lead: string, trail: string): string => html.slice(0, region.start) + lead + MARKER + trail + html.slice(region.end);
  let files: ArtifactFiles;
  // What the files must draw again without their anchors: the document, less the notes that moved.
  let expected = html;
  if (kind === "sheet") {
    files = { "book.json": inner, "shell.html": around("", "") };
  } else {
    const split = kind === "deck" ? deckParts(inner) : docParts(inner);
    if (!split) return undefined;
    const notes = Object.fromEntries(split.parts.flatMap((p) => ("notes" in p && p.notes !== undefined ? [[p.id, p.notes]] : [])));
    files = { [DATA_FILE[kind]]: JSON.stringify({ [PART_KEY[kind]]: split.parts.map((p) => p.id), ...(Object.keys(notes).length ? { notes } : {}) }), "shell.html": around(split.lead, split.trail) };
    for (const p of split.parts) files[`${PART_DIR[kind]}/${p.id}.html`] = p.html;
    expected = html.slice(0, region.start) + split.lead + split.parts.map((p) => p.html).join("") + split.trail + html.slice(region.end);
  }
  if (files["shell.html"] === REGION[kind].shell) delete files["shell.html"];
  const sound = filesErrors(kind, files).length === 0 && assemblyRefusal(kind, files) === undefined && assemble(kind, files, { anchors: false }) === expected;
  return sound ? files : undefined;
}

/* ------------------------------------------------------------------ */
/* The owner's edits, and what KOS keeps of the files                  */
/* ------------------------------------------------------------------ */

/** A fragment as the parser writes it back, to tell a real change from a rewriting of the same markup. */
const sameMarkup = (a: string, b: string): boolean => a === b || serialize(parseFragment(a)) === serialize(parseFragment(b));

/**
 * A doc's files with its article's content as the owner edited it (already
 * held to what a doc's text may be): its sections split again by their ids,
 * a section whose markup did not change kept as it was written.
 */
export function withDocSections(files: ArtifactFiles, inner: string): ArtifactFiles {
  const { parts } = docParts(inner);
  const out: ArtifactFiles = Object.fromEntries(Object.entries(files).filter(([p]) => !p.startsWith("sections/")));
  out["doc.json"] = JSON.stringify({ sections: parts.map((p) => p.id) });
  for (const p of parts) {
    const path = `sections/${p.id}.html`;
    const was = files[path];
    out[path] = was !== undefined && sameMarkup(was, p.html) ? was : p.html;
  }
  const was = files["doc.json"];
  if (was !== undefined && JSON.stringify((JSON.parse(was) as { sections?: unknown }).sections) === JSON.stringify(parts.map((p) => p.id))) out["doc.json"] = was;
  return out;
}

/**
 * A workbook as KOS keeps it: two spaces a level, and what holds only values
 * (a row, a column's format, a range) on one line, so a cell's change is a
 * line's change and nothing else moves.
 */
export function bookText(book: unknown): string {
  const pad = (n: number): string => "  ".repeat(n);
  const flat = (v: unknown): boolean => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []).every((x) => x === null || typeof x !== "object");
  const out = (v: unknown, n: number): string => {
    if (v === null || typeof v !== "object" || flat(v)) return JSON.stringify(v);
    const entries = Array.isArray(v) ? v.map((x) => out(x, n + 1)) : Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${out(x, n + 1)}`);
    const [open, close] = Array.isArray(v) ? ["[", "]"] : ["{", "}"];
    return `${open}\n${entries.map((e) => pad(n + 1) + e).join(",\n")}\n${pad(n)}${close}`;
  };
  return `${out(book, 0)}\n`;
}

/** Files as KOS keeps them: a sheet's workbook in its one form (bookText), each tab given an id when it has none, so a note or a range can name one. */
export function normalised(kind: ArtifactKind, files: ArtifactFiles): ArtifactFiles {
  if (kind !== "sheet" || files["book.json"] === undefined) return files;
  const book = JSON.parse(files["book.json"]) as SheetBook;
  const taken = new Set(book.sheets.flatMap((t) => (t.id ? [t.id] : [])));
  for (const tab of book.sheets) tab.id ??= freeId([tab.name], taken, "tab");
  const text = bookText(book);
  return text === files["book.json"] ? files : { ...files, "book.json": text };
}

/** A part's heading as words: its first h1, h2 or h3, cut short. */
const headingOf = (html: string | undefined): string | undefined => {
  const h = html === undefined ? undefined : [...elements(parseFragment(html))].find((el) => /^h[1-3]$/.test(el.tagName));
  const words = h ? textOf(h).replace(/\s+/g, " ").trim() : "";
  return words ? (words.length > 60 ? `${words.slice(0, 59)}…` : words) : undefined;
};

/** A JSON file's value, or undefined when it is not JSON. */
const parsed = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
};

/**
 * The parts a version changed, in words a person reads ("Slide 3",
 * "Background", "Tab Budget"), from the paths it changed and the files on
 * either side of it.
 */
export function partWords(changed: string[], before: ArtifactFiles, after: ArtifactFiles): string[] {
  const order = (files: ArtifactFiles, file: string, key: string): string[] => {
    const v = parsed(files[file]) as Record<string, unknown> | undefined;
    return Array.isArray(v?.[key]) ? (v[key] as string[]) : [];
  };
  const words = changed.flatMap((path): string[] => {
    const slide = /^slides\/(.+)\.html$/.exec(path)?.[1];
    if (slide !== undefined) {
      const at = order(after, "deck.json", "slides").indexOf(slide);
      return [at >= 0 ? `Slide ${at + 1}` : "A slide taken out"];
    }
    const section = /^sections\/(.+)\.html$/.exec(path)?.[1];
    if (section !== undefined) return [headingOf(after[path]) ?? headingOf(before[path]) ?? (section === "intro" ? "The header" : section)];
    const data = /^datasets\/(.+)\.(json|csv)$/.exec(path)?.[1];
    if (data !== undefined) return [`Data ${data}`];
    if (path === "deck.json") {
      const was = parsed(before[path]) as { slides?: unknown; notes?: unknown } | undefined;
      const is = parsed(after[path]) as { slides?: unknown; notes?: unknown } | undefined;
      return [
        ...(JSON.stringify(was?.slides) !== JSON.stringify(is?.slides) ? ["Slide order"] : []),
        ...(JSON.stringify(was?.notes) !== JSON.stringify(is?.notes) ? ["Notes"] : []),
      ];
    }
    if (path === "doc.json") return ["Section order"];
    if (path === "book.json") {
      const tabs = (files: ArtifactFiles): Map<string, string> => new Map(((parsed(files[path]) as SheetBook | undefined)?.sheets ?? []).map((t) => [t.id ?? t.name, JSON.stringify(t)]));
      const was = tabs(before);
      const is = tabs(after);
      const names = new Map(((parsed(after[path]) ?? parsed(before[path])) as SheetBook | undefined)?.sheets?.map((t) => [t.id ?? t.name, t.name]) ?? []);
      const tabsChanged = [...new Set([...was.keys(), ...is.keys()])].filter((k) => was.get(k) !== is.get(k));
      const charts = (files: ArtifactFiles): string => JSON.stringify((parsed(files[path]) as SheetBook | undefined)?.charts);
      return tabsChanged.length ? tabsChanged.map((k) => `Tab ${names.get(k) ?? k}`) : charts(before) !== charts(after) ? ["Charts"] : ["The workbook"];
    }
    if (path.endsWith(".css")) return ["Style"];
    if (path === "shell.html") return ["The page around it"];
    if (path === "sources.json") return ["Sources"];
    return ["The whole document"];
  });
  return [...new Set(words)];
}

/**
 * A place the owner points at, as KOS's own words read from the artifact's
 * files, never the frame's: a slide by its place in the deck ("Slide 3"), a
 * doc's section by its heading, a sheet's tab by its name with the range, a
 * page's element as its id in words, "orders card (page part)". The heading and the names are the
 * artifact's own words, shown to the owner as text. `present` is false once the place is gone (the
 * slide taken out, the tab deleted, the id no longer on the page): a note on
 * it is on a removed part. `path` is the file it lives in, for KOS to read
 * and patch; `index` a slide's place, for the viewer to go to.
 */
export interface AnchorView {
  label: string;
  present: boolean;
  path: string;
  index?: number;
}

/** Which way of pointing each kind has: a deck's slides and a doc's sections by part, a sheet's tabs, a page's elements. */
const ANCHOR_FOR: Record<ArtifactKind, "part" | "tab" | "el"> = { deck: "part", doc: "part", sheet: "tab", page: "el" };
export const pointsBy = (kind: ArtifactKind): "part" | "tab" | "el" => ANCHOR_FOR[kind];
/** The way a place points: by part, tab or element. */
export const wayOf = (anchor: PartAnchor): "part" | "tab" | "el" => ("part" in anchor ? "part" : "tab" in anchor ? "tab" : "el");

/**
 * Why a place cannot be pointed at in this artifact, or undefined when it
 * can: the way of pointing is the kind's own, and the place is there now.
 * The words an id carries are the artifact's own text, so a place the
 * artifact does not hold is never passed on.
 */
export function anchorRefusal(kind: ArtifactKind, files: ArtifactFiles, anchor: PartAnchor): string | undefined {
  const way = wayOf(anchor);
  if (ANCHOR_FOR[kind] !== way) return `a ${kind} is pointed at by ${ANCHOR_FOR[kind] === "part" ? (kind === "deck" ? "slide" : "section") : ANCHOR_FOR[kind] === "tab" ? "tab" : "element id"}`;
  return describeAnchor(kind, files, anchor).present ? undefined : "that part is not in this artifact";
}

export function describeAnchor(kind: ArtifactKind, files: ArtifactFiles, anchor: PartAnchor): AnchorView {
  if ("part" in anchor) {
    const deck = kind === "deck";
    const order = parsed(files[deck ? "deck.json" : "doc.json"]) as { slides?: unknown; sections?: unknown } | undefined;
    const ids = deck ? order?.slides : order?.sections;
    const at = Array.isArray(ids) ? ids.indexOf(anchor.part) : -1;
    const path = `${deck ? "slides" : "sections"}/${anchor.part}.html`;
    if (deck) return { label: at >= 0 ? `Slide ${at + 1}` : "A slide", present: at >= 0, path, ...(at >= 0 ? { index: at } : {}) };
    const label = headingOf(files[path]) ?? (at === 0 ? "The header" : `Section ${anchor.part}`);
    return { label: at >= 0 ? label : "A section", present: kind === "doc" && at >= 0, path };
  }
  if ("tab" in anchor) {
    const book = parsed(files["book.json"]) as SheetBook | undefined;
    const tab = kind === "sheet" ? book?.sheets?.find((t) => t.id === anchor.tab) : undefined;
    // A range as a sheet writes one: "Costs!B4", or "B4" on a sheet of one tab.
    const one = (book?.sheets?.length ?? 0) <= 1;
    const name = tab?.name ?? anchor.tab;
    const label = anchor.range ? (one ? anchor.range : `${name}!${anchor.range}`) : `Tab ${name}`;
    return { label, present: tab !== undefined, path: "book.json" };
  }
  const present = Object.entries(files).some(([path, text]) => path.endsWith(".html") && [...elements(parse(text))].some((el) => el.attrs.some((a) => a.name === "id" && a.value === anchor.el)));
  // An element's own id in words, with what it is: never bare, never in the shape of KOS's own "Slide 3".
  const words = anchor.el.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
  return { label: `${words} (page part)`, present: kind === "page" && present, path: INDEX };
}

/** Each file's content as a short hash: the manifest's index, and what tells one version's files from another's. */
export function fileHashes(files: ArtifactFiles): Record<string, string> {
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((p) => [p, createHash("sha256").update(files[p]!).digest("hex").slice(0, 16)]),
  );
}

/** The paths whose content differs between two sets of files, added and deleted ones included, in order. */
export function changedPaths(before: ArtifactFiles, after: ArtifactFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]).sort();
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

/** A CSV's header and rows (RFC 4180: quotes, doubled quotes, CRLF; a byte-order mark dropped), every value as text. */
export function csvTable(text: string): { columns: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [columns = [], ...rest] = rows;
  return { columns, rows: rest };
}
