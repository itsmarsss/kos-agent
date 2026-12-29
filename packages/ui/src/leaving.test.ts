import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * What is over the page is opened and shut by its `open` (docs/design.md,
 * Motion). Drawn by its caller only while there is something to show, it is
 * taken out with its own way out never run, and vanishes; drawn always open,
 * only its caller can take it out. Read from the JSX, so neither an `open`
 * beside the condition nor a name of its own hides it.
 */

const HERE = import.meta.dirname;
const KIT = join(HERE, "../../kit/src");
/** The ones every other is made of. */
const OVERS = ["Drawer", "Modal", "Menu", "AnimatePresence"];

/** The ones that may, each by its whole fault, condition and all, so it excuses that one alone. */
const MAY: Record<string, string> = {
  "ArtifactsPage.tsx: ArtifactViewer > Drawer, drawn only if record": "the versions of an artifact, once there is one",
  "ArtifactsPage.tsx: ArtifactsPage > NewArtifactDialog, drawn only if onAsked": "a place with no way to make one",
  "ChatHead.tsx: ChatHead > AnimatePresence, drawn only if not who": "a line of the head, not over the page",
  "ChatsPage.tsx: ChatsPage > AnimatePresence, drawn only if narrow && !agent && !project": "the chats as a sheet, where the list has no room; not mended yet: a project chosen in it swaps the whole page, and the sheet goes with it at once",
  'ChatsPage.tsx: ChatsPage > Modal, drawn only if not !active, not !active && (project || agent), not !active && stray === "gone", not !active && loading && (activeId || project || agent)': "an open chat's, gone with the chat",
  "ChatsPage.tsx: ChatsPage > NewProjectDialog, drawn only if onCreateProject": "a place with no way to make one",
  'ChatsPage.tsx: ChatsPage > UndoSheet, drawn only if not !active, not !active && (project || agent), not !active && stray === "gone", not !active && loading && (activeId || project || agent)': "an open chat's, gone with the chat",
  "DraftDrawer.tsx: DraftDrawer > Collapse, drawn only if verbs === null, not isNew || verbs === undefined": "a sheet's foot, not over the page, and one kind of it for as long as the sheet is there",
  "Inspector.tsx: Inspector > Drawer, always open": "it draws the same drawer shut when it has nothing to show",
  "PageBar.tsx: PageBar > DetailsCard, drawn only if props.titleStill && details": "a page with no details",
  "PageBar.tsx: Title > DetailsCard, drawn only if details": "a page with no details",
  "ProjectsPage.tsx: ProjectsPage > NewProjectDialog, drawn only if onCreate": "a place with no way to make one",
  "ValueRows.tsx: ValueRow > Editor, drawn only if opens": "a part of its row, not over the page",
};
/** Backdrops whose `Leaves` is their caller's. */
const LEFT_BY_CALLER = ["AgentTerminal"];

type Element = ts.JsxElement | ts.JsxSelfClosingElement;
const isElement = (n: ts.Node): n is Element => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
const head = (e: Element): ts.JsxOpeningLikeElement => (ts.isJsxElement(e) ? e.openingElement : e);
const tagOf = (e: Element): string => head(e).tagName.getText();
const attrOf = (e: Element, name: string): ts.JsxAttribute | undefined => head(e).attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
const isFunction = (n: ts.Node): n is ts.FunctionLikeDeclaration => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);
const bare = (n: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) ? bare(n.expression) : n);
const nothing = (n: ts.Expression): boolean => ["null", "undefined", "false"].includes(bare(n).getText());

/** The component a node is in: the nearest function around it with a component's name. */
function componentOf(node: ts.Node): { name: string; fn: ts.FunctionLikeDeclaration } | undefined {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (!isFunction(n)) continue;
    const name = n.name?.getText() ?? (ts.isVariableDeclaration(n.parent) ? n.parent.name.getText() : "");
    if (/^[A-Z]/.test(name)) return { name, fn: n };
  }
  return undefined;
}

/** What a component returns, each return of it, past its inner functions. */
function returnsOf(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [bare(fn.body)];
  const out: ts.Expression[] = [];
  const walk = (n: ts.Node): void => {
    if (isFunction(n)) return;
    if (ts.isReturnStatement(n) && n.expression) out.push(bare(n.expression));
    ts.forEachChild(n, walk);
  };
  walk(fn.body);
  return out;
}

/** The elements an expression may draw at its root: through a portal, a fragment of one, a condition's branches. */
function rootsOf(e: ts.Expression): Element[] {
  const n = bare(e);
  if (isElement(n)) return [n];
  if (ts.isJsxFragment(n)) {
    const kids = n.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
    return kids.length === 1 && isElement(kids[0]!) ? [kids[0]] : [];
  }
  if (ts.isCallExpression(n) && n.expression.getText().endsWith("createPortal")) return rootsOf(n.arguments[0]!);
  if (ts.isConditionalExpression(n)) return [...rootsOf(n.whenTrue), ...rootsOf(n.whenFalse)];
  if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) return rootsOf(n.right);
  return [];
}

/** The conditions an element is drawn on: up to the element that holds it, or the return. */
function conditionsOf(e: ts.Node): string[] {
  const out: string[] = [];
  const say = (n: ts.Node): string => n.getText().replace(/\s+/g, " ");
  for (let n = e, up = e.parent; up && !isElement(up) && !isFunction(up) && !ts.isReturnStatement(up); n = up, up = up.parent) {
    if (ts.isConditionalExpression(up) && up.condition !== n) out.push(up.whenTrue === n ? say(up.condition) : `not ${say(up.condition)}`);
    if (ts.isBinaryExpression(up) && up.right === n) out.push(say(up.left));
  }
  return out;
}

interface Source {
  name: string;
  file: ts.SourceFile;
}

/** Every fault in these files, each as "file: Component > Tag, what". */
function faults(files: Source[]): string[] {
  const all: { source: Source; el: Element }[] = [];
  const components = new Map<string, ts.FunctionLikeDeclaration>();
  /** A name a file gave an import: `Modal as Dialog`. */
  const named = new Map<string, string>();
  for (const source of files) {
    const walk = (n: ts.Node): void => {
      if (isElement(n)) all.push({ source, el: n });
      if (ts.isImportSpecifier(n) && n.propertyName) named.set(`${source.name}:${n.name.text}`, n.propertyName.text);
      if (isFunction(n)) {
        const own = componentOf(n);
        if (own?.fn === n) components.set(own.name, n);
      }
      ts.forEachChild(n, walk);
    };
    walk(source.file);
  }
  // Whatever is one of them at its root is one too, by whatever name.
  const overs = new Set(OVERS);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, fn] of components)
      if (!overs.has(name) && returnsOf(fn).some((r) => rootsOf(r).some((e) => overs.has(tagOf(e))))) grew = !!overs.add(name);
  }
  const out: string[] = [];
  for (const { source, el } of all) {
    const tag = named.get(`${source.name}:${tagOf(el)}`) ?? tagOf(el);
    if (!overs.has(tag)) continue;
    const by = `${source.name}: ${componentOf(el)?.name ?? "?"} > ${tag}`;
    if (tag !== "AnimatePresence") {
      const open = attrOf(el, "open");
      const value = open?.initializer && ts.isJsxExpression(open.initializer) ? open.initializer.expression?.getText() : undefined;
      if (open ? !open.initializer || value === "true" : OVERS.includes(tag)) out.push(`${by}, always open`);
    }
    const only = conditionsOf(el);
    if (only.length) out.push(`${by}, drawn only if ${only.join(", ")}`);
  }
  for (const [name, fn] of components) {
    const returns = returnsOf(fn);
    const drawn = returns.flatMap(rootsOf).find((e) => overs.has(tagOf(e)));
    const source = files.find((f) => f.file === fn.getSourceFile())!;
    if (drawn && returns.some(nothing)) out.push(`${source.name}: ${name} > null, returned instead of shutting ${tagOf(drawn)}`);
  }
  return out.sort();
}

const parse = (name: string, text: string): Source => ({ name, file: ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) });
const sources = [HERE, KIT].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
    .map((f) => parse(f, readFileSync(join(dir, f), "utf8"))),
);

describe("what is over the page", () => {
  it("is always drawn, and opened and shut by its open", () => {
    const found = faults(sources);
    expect(found.filter((f) => !(f in MAY))).toEqual([]);
    expect(Object.keys(MAY).filter((f) => !found.includes(f)), "excused, and no longer there").toEqual([]);
  });

  it("is dimmed by nothing that still takes a press as it leaves", () => {
    const out: string[] = [];
    for (const { name, file } of sources) {
      const walk = (n: ts.Node): void => {
        if (isElement(n) && tagOf(n).startsWith("m.") && attrOf(n, "exit") && /(?:^|["\s-])(?:backdrop|scrim)\b/.test(attrOf(n, "className")?.initializer?.getText() ?? "")) {
          let up: ts.Node | undefined = n.parent;
          while (up && !(isElement(up) && tagOf(up) === "Leaves")) up = up.parent;
          if (!up && !LEFT_BY_CALLER.includes(componentOf(n)?.name ?? "")) out.push(`${basename(name)}: ${componentOf(n)?.name}`);
        }
        ts.forEachChild(n, walk);
      };
      walk(file);
    }
    expect(out).toEqual([]);
  });

  const drawer = `function Drawer({ open }) { return <AnimatePresence>{open && <div />}</AnimatePresence>; }`;
  it.each([
    ["an open beside the condition", `function Page({ x }) { return <main>{x && <Drawer open={x !== null} />}</main>; }`, "Page > Drawer, drawn only if x"],
    ["a condition's other branch", `function Page({ x }) { return <main>{x ? <p /> : <Drawer open={!x} />}</main>; }`, "Page > Drawer, drawn only if not x"],
    ["an early return of nothing", `function Edit({ x }) { if (!x) return null; return <Drawer open={!!x} />; }`, "Edit > null, returned instead of shutting Drawer"],
    ["a condition returned", `function Edit({ x }) { return x ? <Drawer open={!!x} /> : null; }`, "Edit > Drawer, drawn only if x"],
    ["open={true}", `function Page() { return <main><Drawer open={true} /></main>; }`, "Page > Drawer, always open"],
    ["a bare open", `function Page() { return <main><Drawer open /></main>; }`, "Page > Drawer, always open"],
    ["no open at all", `function Page() { return <main><Drawer /></main>; }`, "Page > Drawer, always open"],
    ["a wrapper by another name", `const Rename = ({ x }) => <Drawer open={x} />; function Page({ x }) { return <main>{x && <Rename x={x} />}</main>; }`, "Page > Rename, drawn only if x"],
    ["an import by another name", `import { Drawer as Side } from "./Drawer.js"; function Page({ x }) { return <main>{x && <Side open={x} />}</main>; }`, "Page > Drawer, drawn only if x"],
    ["one right beside one wrong", `function Page({ x }) { return <main><Drawer open={false} /><Drawer open /></main>; }`, "Page > Drawer, always open"],
  ])("catches %s", (_, text, fault) => {
    expect(faults([parse("t.tsx", `${drawer} ${text}`)])).toEqual([`t.tsx: ${fault}`]);
  });

  it("passes one always drawn, in a page that is itself on a condition", () => {
    expect(faults([parse("t.tsx", `${drawer} function Page({ x }) { return x ? <main><Drawer open={x > 1} /></main> : null; }`)])).toEqual([]);
  });
});
