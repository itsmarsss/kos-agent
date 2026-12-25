import ts from "typescript";

/**
 * The words a source file draws as description: what sits under a label, a
 * title or a field rather than in one. Counted so a page's prose has a
 * ceiling (`copy.test.ts`); labels, values, placeholders, toasts and errors
 * are not description and are not counted.
 */

/** Props and object keys that hold a line of description. */
const SLOTS = new Set(["description", "about", "sub", "subtitle", "hint", "note", "detail", "foot", "help", "caption", "why"]);
/** Elements whose children are a line of description. */
const TAGS = new Set(["EmptyState", "Hint"]);
/** Classes whose element holds a line of description. */
const CLASSES = /(?:^|\s)(?:hint|muted|footnote|[\w-]+-(?:hint|sub|note|desc|about|blurb|steps|text|line|warn))(?:\s|$)/;
/** Calls whose words are said for a moment, not drawn on the page: a toast, a save's toast. */
const SPOKEN = /^(?:toast(?:\.\w+)?|useInstantSetting|useRetention|useBehaviour|announce)$/;

export interface Prose {
  line: number;
  slot: string;
  text: string;
  words: number;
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
  const take = (node: ts.Node, slot: string): void => {
    const parts: string[] = [];
    textOf(node, parts);
    const text = parts.join(" ").replace(/\s+/g, " ").trim();
    const words = wordsOf(text);
    // One or two words are a value or a state, not a sentence.
    if (words > 2) found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, slot, text, words });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && SLOTS.has(node.name.getText()) && node.initializer) return take(node.initializer, node.name.getText());
    if (ts.isCallExpression(node) && SPOKEN.test(node.expression.getText(sf))) return;
    if (ts.isPropertyAssignment(node) && SLOTS.has(node.name.getText(sf))) return take(node.initializer, node.name.getText(sf));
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
