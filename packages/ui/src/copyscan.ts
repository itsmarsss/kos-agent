import ts from "typescript";

/**
 * The words a source file draws as description: what sits under a label, a
 * title or a field rather than in one. Counted so a page's prose has a
 * ceiling (`copy.test.ts`). A toast's words, a confirm's line and a long
 * placeholder are counted too: read on the screen they are sentences like
 * the rest. Labels, values and errors are not.
 */

/** Props and object keys that hold a line of description. */
const SLOTS = new Set(["description", "about", "sub", "subtitle", "hint", "note", "detail", "foot", "help", "caption", "why", "tail", "held", "howTo", "blurb"]);
/** Props that hold a sentence only on some elements: a confirm's line, a field's example. Counted past four words. */
const LONG_SLOTS = new Set(["text", "placeholder", "confirmText", "body", "message"]);
/** Elements whose children are a line of description. */
const TAGS = new Set(["EmptyState", "Hint", "HowTo", "figcaption"]);
/** Classes whose element holds a line of description. */
const CLASSES = /(?:^|\s)(?:hint|muted|footnote|caption|kos-ask-bar|[\w-]+-(?:hint|sub|note|desc|about|blurb|steps|text|line|warn|tail|notice|detached|keys|reads|said|intro|why|context))(?:\s|$)/;
/** Attributes whose words are a name or are not drawn on the page: a label, a tooltip, a screen reader's line. */
const UNSEEN = /^(?:title|alt|className|keywords|label|field|name|aria-[\w-]+|data-[\w-]+)$/;
/** Calls whose words are said for a moment: a toast. Counted as one line each, past four words. */
const TOAST = /^toast(?:\.\w+)?$/;
/** Calls whose words are a save's own toast or a screen reader's line, built from a setting's name: not drawn as description. */
const SPOKEN = /^(?:useInstantSetting|useRetention|useBehaviour|announce)$/;

export interface Prose {
  line: number;
  slot: string;
  text: string;
  words: number;
}

/** Mostly plain words: a sentence, not markup, a selector or a path. */
function isSentence(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  const plain = tokens.filter((t) => /^[“"'(]?[A-Za-z][A-Za-z'’-]*[”"')]?[.,;:?!…]?$/.test(t)).length;
  return plain >= 6 && plain / tokens.length >= 0.8;
}

const wordsOf = (text: string): number => text.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;

/** Every string a node draws: literals, template parts and JSX text, in order. Attribute values other than a nested slot's are not words drawn here. */
function textOf(node: ts.Node, out: string[]): void {
  if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) out.push(node.text);
  else if (ts.isTemplateExpression(node)) {
    out.push(node.head.text);
    for (const span of node.templateSpans) {
      textOf(span.expression, out);
      out.push(span.literal.text);
    }
    return;
  } else if (ts.isJsxAttribute(node)) return;
  else if (ts.isCallExpression(node) && node.arguments.length === 0) return;
  ts.forEachChild(node, (child) => textOf(child, out));
}

const classOf = (el: ts.JsxOpeningLikeElement): string => {
  for (const attr of el.attributes.properties) {
    if (ts.isJsxAttribute(attr) && attr.name.getText() === "className" && attr.initializer) {
      const parts: string[] = [];
      textOf(attr.initializer, parts);
      return parts.join(" ");
    }
  }
  return "";
};

/** A file's description lines, each with where it is and how many words it runs to. */
export function proseOf(file: string, source: string): Prose[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Prose[] = [];
  const take = (node: ts.Node, slot: string, over = 2, plain = false): void => {
    const parts: string[] = [];
    textOf(node, parts);
    const text = parts.join(" ").replace(/\s+/g, " ").trim();
    const words = wordsOf(text);
    // Found loose, only what reads as a sentence counts: not a selector, a path's data or a query.
    if (plain && !isSentence(text)) return;
    // One or two words are a value or a state, not a sentence.
    if (words > over) found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, slot, text, words });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && SLOTS.has(node.name.getText()) && node.initializer) return take(node.initializer, node.name.getText());
    if (ts.isJsxAttribute(node) && LONG_SLOTS.has(node.name.getText()) && node.initializer) return take(node.initializer, node.name.getText(), 4);
    if (ts.isCallExpression(node) && SPOKEN.test(node.expression.getText(sf))) return;
    if (ts.isCallExpression(node) && TOAST.test(node.expression.getText(sf))) {
      for (const arg of node.arguments) take(arg, "toast", 4);
      return;
    }
    // A pane's danger row: the words beside its button.
    if (ts.isJsxAttribute(node) && node.name.getText() === "danger" && node.initializer) {
      const words = (n: ts.Node): void => {
        if (ts.isJsxElement(n) && n.openingElement.tagName.getText(sf) === "span") for (const child of n.children) take(child, "danger");
        else ts.forEachChild(n, words);
      };
      words(node.initializer);
    }
    if (ts.isPropertyAssignment(node) && SLOTS.has(node.name.getText(sf))) return take(node.initializer, node.name.getText(sf));
    // Words a search matches on, never drawn.
    if (ts.isPropertyAssignment(node) && /^(?:words|keywords)$/.test(node.name.getText(sf))) return;
    // An option's line: [id, label, "what it does"].
    if (ts.isArrayLiteralExpression(node) && node.elements.length >= 3 && node.elements.slice(0, 3).every(ts.isStringLiteralLike)) {
      take(node.elements[2]!, "option", 3);
      return;
    }
    // Not drawn on the page: a tooltip, a screen reader's name, an error thrown, a log's line.
    if (ts.isJsxAttribute(node) && UNSEEN.test(node.name.getText())) return;
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && /^(?:\w*Error|console\.\w+|describe|it|test)$/.test(node.expression.getText(sf))) return;
    // A sentence anywhere else: in a constant, a function's answer, an element's own words.
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateExpression(node)) return take(node, "loose", 6, true);
    if (ts.isJsxElement(node)) {
      const open = node.openingElement;
      const tag = open.tagName.getText(sf);
      if (TAGS.has(tag) || CLASSES.test(classOf(open))) {
        for (const child of node.children) take(child, tag === "EmptyState" ? "empty" : classOf(open).trim().split(/\s+/)[0] || tag);
        // Its attributes may hold slots of their own.
        ts.forEachChild(open, visit);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
