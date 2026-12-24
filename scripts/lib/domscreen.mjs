// A page as a stand-in Mac's screen, for the fake Macs of the bench and the evals: a look answers with the page's
// element index, and an action may name what it acts on by ref, as KOS for Mac does (docs/computer.md, The element
// index). The page is read here; what is listed, trimmed and capped is packages/computer's DomScreen, the one the
// tests' fake device uses.

import { createHash } from "node:crypto";
import { join } from "node:path";

/**
 * Reads the page it runs in as DomScreen's nodes, in reading order. Sent to the page as its own source, so it uses
 * nothing outside itself. Each element is numbered once, and found again by its number by `domDo`. What is not
 * drawn (display none, visibility hidden, aria-hidden) is not read, so a window blanked for a picture is blank here.
 * `front` is a selector for the window in front, when the page draws more than one thing: only it is read, as only
 * the front window is on a Mac. A frame of the page's own origin is read as part of it, where it is drawn, as a
 * browser window's web content is; one of another origin stays a frame, which says nothing. A table's row is a
 * row, named by the words in it, as KOS for Mac lists one: its words are not said again under it, and a control
 * inside it is still listed in its own right.
 */
function readDom(front) {
  const keys = (window.__kosKeys ??= new WeakMap());
  const found = (window.__kosNodes ??= new Map());
  const out = [];
  const keyOf = (el) => {
    let key = keys.get(el);
    if (key === undefined) {
      key = window.__kosNext = (window.__kosNext ?? 0) + 1;
      keys.set(el, key);
    }
    found.set(key, new WeakRef(el));
    return key;
  };
  /** A box in its own document's pixels as the screen's: moved by its frame's place (`at`) and cut to what the frame shows. */
  const boxOf = (r, at) => {
    if (!at) return { x: r.x, y: r.y, width: r.width, height: r.height };
    const x = Math.max(at.x, r.x + at.x);
    const y = Math.max(at.y, r.y + at.y);
    return { x, y, width: Math.max(0, Math.min(at.x + at.width, r.x + at.x + r.width) - x), height: Math.max(0, Math.min(at.y + at.height, r.y + at.y + r.height) - y) };
  };
  const dialogOf = (el) => {
    const dialog = el.closest("dialog[open], [role=dialog], [role=alertdialog]");
    if (!dialog) return undefined;
    return dialog.getAttribute("aria-label") ?? dialog.querySelector("h1, h2, h3")?.textContent?.trim() ?? "dialog";
  };
  /** A frame's own page, where this page may read it. */
  const frameOf = (el) => {
    try {
      return el.contentDocument?.body ?? undefined;
    } catch {
      return undefined;
    }
  };
  const CONTROLS = "button, a[href], input, textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option], [role=textbox], [role=combobox]";
  const nameOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    const label = el.labels?.[0]?.textContent?.trim();
    if (label) return label;
    if (el.tagName === "INPUT" && (el.type === "submit" || el.type === "button" || el.type === "reset")) return el.value;
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return el.placeholder || el.getAttribute("name") || "";
    return (el.textContent ?? "").trim();
  };
  const walk = (el, at, inRow = false) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || el.getAttribute("aria-hidden") === "true") return;
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript") return;
    const dialog = dialogOf(el);
    const control = el.matches(CONTROLS);
    const inside = tag === "iframe" ? frameOf(el) : undefined;
    if (inside) {
      const r = boxOf(el.getBoundingClientRect(), at);
      if (r.width > 0 && r.height > 0) walk(inside, { x: r.x + el.clientLeft, y: r.y + el.clientTop, width: r.width, height: r.height });
      return;
    }
    const row = tag === "tr" && !inRow;
    if (row) out.push({ key: keyOf(el), tag, role: "row", name: [...el.cells].map((c) => c.innerText.trim()).filter(Boolean).join(" "), ...(dialog ? { dialog } : {}), box: boxOf(el.getBoundingClientRect(), at) });
    if (control || /^(h[1-6]|canvas|video|iframe|embed|object)$/.test(tag)) {
      const type = el.getAttribute("type")?.toLowerCase();
      const role = el.getAttribute("role") ?? undefined;
      const submits = el.form && (tag === "button" || tag === "input") && (type ?? (tag === "button" ? "submit" : "")) === "submit" && el.form.querySelector("button:not([type]), button[type=submit], input[type=submit]") === el;
      out.push({
        key: keyOf(el),
        tag,
        ...(type ? { type } : {}),
        ...(role ? { role } : {}),
        name: nameOf(el),
        // A password field's value never leaves the page.
        ...(control && typeof el.value === "string" && type !== "password" ? { value: tag === "select" ? (el.selectedOptions[0]?.textContent ?? "") : el.value } : {}),
        ...(el.disabled === true || el.getAttribute("aria-disabled") === "true" ? { disabled: true } : {}),
        ...(el.ownerDocument.activeElement === el ? { focused: true } : {}),
        ...(type === "checkbox" || type === "radio" ? { checked: el.checked } : el.hasAttribute("aria-checked") ? { checked: el.getAttribute("aria-checked") === "true" } : {}),
        ...(el.getAttribute("aria-selected") === "true" ? { selected: true } : {}),
        ...(el.hasAttribute("aria-expanded") ? { expanded: el.getAttribute("aria-expanded") === "true" } : {}),
        ...(submits ? { submits: true } : {}),
        ...(dialog ? { dialog } : {}),
        box: boxOf(el.getBoundingClientRect(), at),
      });
      // A control's own words are its name; a field's and a heading's are not read again under it.
      if (control || /^h[1-6]$/.test(tag)) return;
    }
    for (const child of el.childNodes) {
      if (child.nodeType === 1) walk(child, at, inRow || row);
      // A label's words are its field's name, said there; a row's are its name.
      else if (child.nodeType === 3 && child.textContent?.trim() && !inRow && !row && !el.closest("label")?.control) {
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(child);
        out.push({ key: 0, tag: "#text", name: child.textContent.trim(), ...(dialog ? { dialog } : {}), box: boxOf(range.getBoundingClientRect(), at) });
      }
    }
  };
  const root = front ? document.querySelector(front) : document.body;
  if (root) walk(root);
  return out;
}

/**
 * Does one thing to an element `readDom` numbered, in the page: brings it into view and says where it is (`spot`),
 * gives it the keyboard (`focus`), replaces what a field holds (`set`), or picks a select's option by its words
 * (`pick`). Answers its box, or null once it has left the page or has no such option.
 */
function domDo(key, what, text) {
  const el = window.__kosNodes?.get(key)?.deref();
  if (!el?.isConnected) return null;
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (what === "focus" || what === "set") el.focus();
  if (what === "set") {
    // Through the element's own setter, so a page that watches its fields hears the change.
    const view = el.ownerDocument.defaultView;
    const proto = el.tagName === "TEXTAREA" ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, text);
    el.dispatchEvent(new view.Event("input", { bubbles: true }));
    el.dispatchEvent(new view.Event("change", { bubbles: true }));
  }
  if (what === "pick") {
    const wanted = String(text).trim().toLowerCase();
    const option = [...(el.options ?? [])].find((o) => o.textContent.trim().toLowerCase() === wanted);
    if (!option) return null;
    el.value = option.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // Where it is on the screen: its box in its own document, moved by each frame it sits in.
  const r = el.getBoundingClientRect();
  let [x, y] = [r.x, r.y];
  for (let frame = el.ownerDocument.defaultView?.frameElement; frame; frame = frame.ownerDocument.defaultView?.frameElement) {
    const f = frame.getBoundingClientRect();
    x += f.x + frame.clientLeft;
    y += f.y + frame.clientTop;
  }
  return r.width > 0 && r.height > 0 ? { x, y, width: r.width, height: r.height } : null;
}

const refused = (code, message) => Object.assign(new Error(message), { code });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What a control reads as at one moment: what an act's effect is told from. A password field's value never left the page. */
const readingOf = (node) => (node ? JSON.stringify([node.tag, node.type, node.role, node.name, node.value, node.disabled, node.focused, node.checked, node.selected, node.expanded]) : undefined);

/**
 * A page's screen for one fake Mac. `evaluate(expression)` runs in the page and answers by value; `click(x, y)`
 * and `insert(text)` are the fake's own pointer and keys; `front` is a selector for the window in front, where the
 * page draws a desk behind it.
 */
export async function domScreen({ root, evaluate, click, insert, front }) {
  const { DomScreen, controlAt, sameControl, standing, stillIs } = await import(join(root, "packages/computer/dist/dom.fixture.js"));
  const { INDEX_VERSION } = await import(join(root, "packages/computer/dist/protocol.js"));
  const screen = new DomScreen();
  const page = (what, ...args) => evaluate(`(${what})(${args.map((a) => JSON.stringify(a)).join(", ")})`);
  const read = () => (front ? page(readDom, front) : page(readDom));

  /** The element a ref names, where it is now; stale once the last look no longer lists it or it is not what was judged. */
  const spot = async (p, what = "spot", text) => {
    const node = typeof p.ref === "string" ? screen.nodeOf(p.ref) : undefined;
    if (!node) throw refused("stale", `@${p.ref} is no longer on the screen.`);
    if (!stillIs(node, p.expect)) throw refused("stale", `@${p.ref} is not what it was when you looked.`);
    if ((what === "set" || what === "type") && node.type === "password") throw refused("secure_input", "A password field. KOS does not type there.");
    const box = await page(domDo, node.key, what === "type" ? "focus" : what, text);
    if (!box) throw refused("stale", what === "pick" ? `@${p.ref} shows no item “${text}”.` : `@${p.ref} is no longer on the screen.`);
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  };

  const { WatchSource } = await import(join(root, "packages/computer/dist/watch.fixture.js"));
  const { WATCH_VERSION } = await import(join(root, "packages/computer/dist/protocol.js"));

  return {
    /** What the hello says of the index. */
    version: INDEX_VERSION,
    /** What the hello says of screen.watch. */
    watchVersion: WATCH_VERSION,
    /**
     * screen.watch, the device's half (packages/computer's WatchSource, the rules KOS for Mac follows): `send` is
     * given each screen.changed event's data. `poll` reads the page only when an event could go now (a watch is on,
     * the owner has not taken over, the last event is old enough and acknowledged), and sends what changed since
     * the last one sent; a page that reads as it did sends nothing. `shot` takes the picture where the watch asks
     * for one; `hidden` says the app in front is hidden, and then nothing of it is sent.
     */
    watching(send) {
      const source = new WatchSource(send);
      let reading = false;
      return {
        source,
        async poll(size, shot, hidden = false) {
          if (reading || !source.due()) return false;
          reading = true;
          try {
            const index = hidden ? { elements: [], total: 0, thin: true, hidden: true } : screen.index(await page(readDom), size);
            const policy = source.on?.pictures;
            const pictured = !hidden && (policy === "changed" || (policy === "thin" && index.thin === true));
            const picture = pictured ? { image: await shot(), mediaType: "image/jpeg", region: { x: 0, y: 0, ...size } } : undefined;
            return source.offer({ index, ...(picture ? { picture } : {}) });
          } finally {
            reading = false;
          }
        },
      };
    },
    /**
     * What a look adds when KOS asked for the index: the words, a fingerprint of picture and words, and the picture
     * where it was asked for every time or the index is thin. `shot` takes the picture; `hidden` says the app in
     * front is hidden, and then nothing is listed.
     */
    async look(p, size, shot, hidden = false) {
      const image = p.picture === "never" ? undefined : await shot();
      const index = hidden ? { elements: [], total: 0, thin: true, hidden: true } : screen.index(await read(), size);
      const digest = image === undefined ? undefined : createHash("sha256").update(image).update(JSON.stringify(index)).digest("hex").slice(0, 32);
      const sent = image !== undefined && (p.picture !== "thin" || index.thin === true);
      return { ...(sent ? { image } : {}), ...(digest ? { digest } : {}), index };
    },
    /**
     * Where a pointer call lands: the middle of the element its ref names, or the point it gave, which is stale
     * once what KOS judged to be there (`expect`) is not what is.
     */
    async point(p) {
      if (typeof p.ref === "string") return spot(p);
      if (p.expect && !sameControl(controlAt(await read(), p), p.expect)) throw refused("stale", "What is at that point is not what it was when you looked.");
      return { x: p.x, y: p.y };
    },
    /** element.at: the control the index would list at a point; none on a hidden app. */
    async at(p, hidden = false) {
      const element = hidden ? undefined : controlAt(await read(), p);
      return element ? { element } : {};
    },
    /** Keys KOS judged by what had the keyboard (`expect`): stale once that is somewhere else, or Return presses another button. */
    async keys(p) {
      if (!p.expect) return;
      const now = standing(await read());
      const same = sameControl(now.focused, p.expect.focused ?? { role: "none" }) && sameControl(now.default, p.expect.default ?? { role: "none" });
      if (!same) throw refused("stale", "The keyboard is not where it was when you looked, or Return now presses something else.");
    },
    /**
     * element.act, done on the page, and answered as KOS for Mac answers it (docs/computer.md, What an act came
     * to): the means, what the element read as afterwards against before (read up to three times over a tenth of
     * a second while it reads the same), and for a `set` whether the field holds the text. A press here is a click
     * at the element's middle standing in for its own press action, so it is said as that.
     */
    async act(p) {
      const key = typeof p.ref === "string" ? screen.nodeOf(p.ref)?.key : undefined;
      const now = async () => (key === undefined ? undefined : (await read()).find((n) => n.key === key));
      const before = readingOf(await now());
      const cursor = await this.perform(p);
      if (before === undefined) return { cursor };
      let after = await now();
      for (let i = 0; i < 2 && readingOf(after) === before; i++) {
        await sleep(50);
        after = await now();
      }
      const effect = after === undefined ? "gone" : readingOf(after) === before ? "same" : "changed";
      return { cursor, by: "accessibility", effect, ...(p.do === "set" && after ? { holds: after.value === p.text } : {}) };
    },
    /** What element.act does, on the page; where the element is afterwards. */
    async perform(p) {
      const text = typeof p.text === "string" ? p.text : "";
      switch (p.do) {
        case "press": {
          const at = await spot(p);
          await click(at.x, at.y);
          return at;
        }
        case "focus":
        case "show":
          return spot(p, p.do === "focus" ? "focus" : "spot");
        case "set":
          return spot(p, "set", text);
        case "type": {
          const at = await spot(p, "type");
          await insert(text);
          return at;
        }
        case "pick":
          if (typeof p.ref !== "string") throw refused("bad_request", `There is no menu item “${p.item}” in the app in front.`);
          return spot(p, "pick", p.item);
        default:
          throw refused("bad_request", `element.act does not know ${p.do}.`);
      }
    },
  };
}
