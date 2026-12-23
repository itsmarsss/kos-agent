/**
 * What runs inside the page.
 *
 * Each function here is sent to the tab as source text and run there, on an
 * element (`this`) or on the document, so each must stand alone: no imports,
 * no helpers from outside, nothing but the DOM. Kept apart from the engine so
 * that rule is easy to keep. (A type is no import: it is gone before the
 * text is sent.)
 */

import type { ControlOff, SetControl } from "./controls.js";

/** The element text goes into: this one, the control a label is for, or the first field inside. */
export function editableOf(this: Element): Element | null {
  const el = this as HTMLElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable) return el;
  if (el instanceof HTMLLabelElement && el.control) return el.control;
  return el.querySelector("input:not([type=hidden]), textarea, [contenteditable=''], [contenteditable=true]");
}

/** Everything in the field selected, so what is typed next replaces it. */
export function selectAll(this: Element): void {
  const el = this as HTMLElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      el.select();
    } catch {
      /* an input type with no selection, such as a date */
    }
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** The caret at the end of the field, so what is typed next is added to it. */
export function caretToEnd(this: Element): void {
  const el = this as HTMLElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      /* an input type with no caret */
    }
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** A form field's value; null for anything else. */
export function valueOf(this: Element): string | null {
  return this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement || this instanceof HTMLSelectElement ? this.value : null;
}

/**
 * A field's value set the way a framework notices: through the native
 * setter, then the events a person's typing would raise. For the inputs
 * typed text does not reach, such as a date.
 */
export function setValue(this: Element, value: string): string {
  const el = this as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value;
}

/**
 * What an element is to a step that sets its value: an input by its type, a
 * slider the page draws (role=slider) by its range and where it stands, or
 * neither; and why a person could not set it, when they could not (an input
 * disabled by a `<fieldset disabled>` around it is disabled). Run in
 * KOS's own world, and checked again by the host (controls.checkedControl).
 */
export function controlOf(this: Element): SetControl {
  const input = this instanceof HTMLInputElement ? this : undefined;
  const slider = !input && this.getAttribute("role") === "slider";
  if (!input && !slider) return { kind: "other" };
  const on = (name: string): boolean => this.getAttribute(name) === "true";
  const box = this.getBoundingClientRect();
  const drawn = this.checkVisibility({ visibilityProperty: true }) && box.width > 0 && box.height > 0;
  const off = (input ? input.matches(":disabled") : on("aria-disabled")) ? ({ off: "disabled" } as const) : (input ? input.readOnly : on("aria-readonly")) ? ({ off: "read-only" } as const) : drawn ? {} : ({ off: "hidden" } as const);
  if (input) return { kind: "input", type: input.type, ...off };
  const num = (name: string, or: number | null): number | null => {
    const raw = this.getAttribute(name);
    const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
    return Number.isFinite(n) ? n : or;
  };
  return { kind: "slider", min: num("aria-valuemin", 0)!, max: num("aria-valuemax", 100)!, now: num("aria-valuenow", null), vertical: this.getAttribute("aria-orientation") === "vertical", ...off };
}

/**
 * Why a person could not put text in a field, when they could not: it is
 * disabled (itself, or by a `<fieldset disabled>` around it), read-only or
 * not drawn. Run in KOS's own world of the field's frame, and checked
 * again by the host (controls.checkedOff).
 */
export function fieldOff(this: Element): ControlOff | "elsewhere" | null {
  // Asked in the world of another frame than the field's own (the host tries the tab's document first): nothing here can be said of it.
  if (this.ownerDocument !== document) return "elsewhere";
  const field = this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement ? this : undefined;
  if (field?.matches(":disabled")) return "disabled";
  if (field?.readOnly) return "read-only";
  const box = this.getBoundingClientRect();
  return this.checkVisibility({ visibilityProperty: true }) && box.width > 0 && box.height > 0 ? null : "hidden";
}

/** The keyboard put on an element, as a click on it would without the click; whether it took it. */
export function focusOn(this: Element): boolean {
  (this as HTMLElement).focus?.({ preventScroll: true });
  return (this.getRootNode() as Document | ShadowRoot).activeElement === this;
}

/** Options of a <select> picked by value or by label; what was picked, or what there is. */
export function selectOptions(this: Element, wanted: string[]): { picked?: string[]; error?: "not-select" | "no-option"; options?: string[] } {
  if (!(this instanceof HTMLSelectElement)) return { error: "not-select" };
  const norm = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
  const want = wanted.map(norm);
  const picked: string[] = [];
  for (const option of Array.from(this.options)) {
    const hit = want.includes(norm(option.value)) || want.includes(norm(option.label)) || want.includes(norm(option.text));
    if (hit && (this.multiple || picked.length === 0)) {
      option.selected = true;
      picked.push(option.label || option.text);
    } else if (this.multiple) {
      option.selected = false;
    }
  }
  if (picked.length === 0) return { error: "no-option", options: Array.from(this.options).slice(0, 40).map((o) => o.label || o.text) };
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return { picked };
}

/** Whether a checkbox, radio or switch is on; null when it is none of those. */
export function checkedOf(this: Element): boolean | null {
  if (this instanceof HTMLInputElement && (this.type === "checkbox" || this.type === "radio")) return this.checked;
  const aria = this.getAttribute("aria-checked") ?? this.getAttribute("aria-pressed");
  return aria === null ? null : aria === "true";
}

/** The label a control is drawn by, for one that is hidden behind it. */
export function labelOf(this: Element): Element | null {
  const labels = (this as HTMLInputElement).labels;
  return labels?.[0] ?? this.closest("label");
}

/** Whether a click on `other` reaches this element: it is this, inside it, or holds it, through shadow roots too. */
export function reaches(this: Element, other: Node): boolean {
  const up = (n: Node | null): Node | null => n?.parentNode ?? (n instanceof ShadowRoot ? n.host : null);
  const within = (start: Node, target: Node): boolean => {
    for (let n: Node | null = start; n; n = up(n)) if (n === target) return true;
    return false;
  };
  return within(other, this) || within(this, other);
}

/** An element in a few words: its tag, id, a class, and the start of its text. */
export function describe(this: Element): string {
  const el = this instanceof Element ? this : (this as Node).parentElement;
  if (!el) return "something";
  const id = el.id ? `#${el.id}` : "";
  const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
  const words = ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  return `<${el.tagName.toLowerCase()}${id}${cls}>${words ? ` "${words}"` : ""}`;
}

/** Brought to the middle of the view, clear of the bars a page keeps at its edges. */
export function centre(this: Element): void {
  this.scrollIntoView({ block: "center", inline: "center" });
}

/**
 * The element a text selector means: of those `base` names (anything, when
 * none), the innermost whose words hold the text, so "Submit" is the button
 * and not the form around it; with `exact`, whose words are the text and no
 * more. Spelled as Playwright does, which is how a model writes one:
 * button:has-text('Submit'), text=Submit, button:text-is('18').
 */
export function byText(base: string, text: string, exact = false): Element | null {
  const want = text.replace(/\s+/g, " ").trim().toLowerCase();
  const wordsOf = (el: Element): string => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const holds = (el: Element): boolean => (exact ? wordsOf(el) === want : wordsOf(el).includes(want));
  const all = Array.from(document.querySelectorAll(base || "*")).filter(holds);
  const visible = all.filter((el) => (el as HTMLElement).offsetParent !== null || el.getClientRects().length > 0);
  const pool = visible.length ? visible : all;
  return pool.find((el) => !pool.some((other) => other !== el && el.contains(other))) ?? null;
}

/**
 * How tall the page is, once it has grown past `before` or `maxMs` has gone:
 * a list that loads more when its end comes into view grows a moment after.
 */
export function grownPast(before: number, maxMs: number): Promise<number> {
  const height = (): number => document.documentElement.scrollHeight;
  const start = performance.now();
  return new Promise((resolve) => {
    const check = (): void => {
      if (height() > before || performance.now() - start >= maxMs) return resolve(height());
      setTimeout(check, 50);
    };
    check();
  });
}

/** Whether what a wait is for has come: text on the page, an element, or text gone. */
export function present(kind: "text" | "selector" | "gone", value: string): boolean {
  if (kind === "selector") return document.querySelector(value) !== null;
  const has = (document.body?.innerText ?? "").includes(value);
  return kind === "text" ? has : !has;
}

/**
 * The page as text: the elements a selector names, or the main part of the
 * page (its <main> or <article>, unless that is a sliver of it), with the
 * links in it after.
 */
export function readPage(selector: string | null): { text: string; links: { text: string; href: string }[]; matched: number } | null {
  const body = document.body;
  if (!body) return null;
  // An SVG element (a logo's <a>, a selector naming an icon) has no innerText: its text content stands in.
  const wordsOf = (el: Element): string => (el as HTMLElement).innerText ?? el.textContent ?? "";
  let picked: Element[];
  if (selector) {
    picked = Array.from(document.querySelectorAll(selector));
    if (picked.length === 0) return null;
  } else {
    const main = document.querySelector("main, [role=main], article");
    picked = [main && wordsOf(main).length > wordsOf(body).length * 0.3 ? main : body];
  }
  const text = picked
    .map((el) => wordsOf(el).replace(/\n{3,}/g, "\n\n").trim())
    .filter(Boolean)
    .join("\n\n");
  const seen = new Set<string>();
  const links: { text: string; href: string }[] = [];
  for (const el of picked) {
    // Links an HTML page draws; an SVG <a> matches the selector too, but its href is no address.
    for (const a of Array.from(el.querySelectorAll("a[href]")).filter((a): a is HTMLAnchorElement => a instanceof HTMLAnchorElement)) {
      const href = a.href;
      const words = wordsOf(a).replace(/\s+/g, " ").trim().slice(0, 80);
      if (!words || seen.has(href) || href.startsWith("javascript:")) continue;
      seen.add(href);
      links.push({ text: words, href });
      if (links.length >= 40) break;
    }
  }
  return { text, links, matched: picked.length };
}

/**
 * Until the document has not changed for `quietMs` and `graceMs` has gone
 * since this call, or `maxMs` has; true when it went still. Run in a world of
 * KOS's own, so what it keeps is out of the page's sight; the watch on the
 * document starts on the first call and serves every later one for it.
 */
export function domQuiet(quietMs: number, graceMs: number, maxMs: number): Promise<boolean> {
  const g = globalThis as unknown as { kosChanged?: { at: number } };
  let changed = g.kosChanged;
  if (!changed) {
    const kept = { at: performance.now() };
    new MutationObserver(() => {
      kept.at = performance.now();
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    changed = g.kosChanged = kept;
  }
  const last = changed;
  const start = performance.now();
  return new Promise((resolve) => {
    const check = (): void => {
      const now = performance.now();
      const wait = Math.max(quietMs - (now - last.at), graceMs - (now - start));
      if (wait <= 0) return resolve(true);
      if (now - start >= maxMs) return resolve(false);
      setTimeout(check, Math.max(1, Math.min(wait, maxMs - (now - start))));
    };
    check();
  });
}

/**
 * Until the document has changed and then gone still, or `maxMs` has gone.
 * Still is no change for `stillMs`, until the page has shown its pace: once
 * it has changed three times since the wait began, half as long again as
 * the longest pause between those changes, never under `minMs` nor over
 * `stillMs`. So a counter that ticks is waited out to its end without a
 * long wait after it, and a page that changed once or twice (a spinner,
 * then an answer) is given the full time to change again. The time before
 * the first change is no pause: the wait began part way through one. `from` is this document's clock
 * when the wait began (null on a first call, which starts it), `already`
 * that a change is known of (a new document): then only the stillness is
 * waited for. Answers with the clock to hand back, whether it changed, and
 * whether it is still now.
 */
export function changedThenStill(from: number | null, already: boolean, minMs: number, stillMs: number, maxMs: number): Promise<{ from: number; changed: boolean; still: boolean }> {
  const g = globalThis as unknown as { kosChanges?: number[] };
  let changes = g.kosChanges;
  if (!changes) {
    // When the document changed, of late: changes within a moment of each other are one.
    const kept: number[] = [];
    new MutationObserver(() => {
      const now = performance.now();
      if (kept.length && now - kept[kept.length - 1]! < 50) return;
      kept.push(now);
      if (kept.length > 40) kept.shift();
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    changes = g.kosChanges = kept;
  }
  const seen = changes;
  const start = performance.now();
  const since = from ?? start;
  return new Promise((resolve) => {
    const check = (): void => {
      const now = performance.now();
      const times = seen.filter((t) => t > since);
      const changed = already || times.length > 0;
      const pauses = times.slice(1).map((t, i) => t - times[i]!);
      const need = pauses.length < 2 ? stillMs : Math.min(stillMs, Math.max(minMs, 1.5 * Math.max(...pauses)));
      const quiet = now - (times[times.length - 1] ?? since);
      if (changed && quiet >= need) return resolve({ from: since, changed, still: true });
      if (now - start >= maxMs) return resolve({ from: since, changed, still: quiet >= need });
      setTimeout(check, Math.max(1, Math.min(changed ? need - quiet : 50, maxMs - (now - start))));
    };
    check();
  });
}

/** A control as the page shows it, for the index. `frame` marks a frame that could not be read from here. */
export interface FoundControl {
  role: string;
  name: string;
  states: string[];
  value?: string;
  dialog?: string;
  /** Links of the same label after this one, folded into it. */
  more?: number;
  frame?: string;
  /** The frame is still loading its page: there is nothing of it to read yet. */
  loading?: true;
  /** An element whose shadow root may be closed to scripts, KOS's among them: asked of the browser, not read. */
  closed?: true;
}

/**
 * What can be acted on, in reading order: each rendered control a reader
 * would announce (its role, label, state and value, as Chrome's
 * accessibility tree says them), through open shadow roots and the frames
 * this document can reach. A frame it cannot reach is marked where it sits,
 * to be read on its own, and so is one still loading its page and an
 * element that may hold a shadow root closed to scripts, to be said as not
 * read. A control a page marks as presentation is kept when it can still be
 * focused, as a reader keeps it; what an element owns by aria-owns is read
 * as inside it. Links of one label fold into the first; at most
 * `max` controls of each dialog and of the page are kept, and `total` says
 * how many there were. The answer is the elements, in order, with what was
 * found about them as JSON under `kos`, so their nodes can be asked for in
 * one go.
 */
export function controls(scope: string | null, max: number): Element[] {
  const CONTROLS = new Set(["button", "link", "textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "slider", "spinbutton", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "treeitem"]);
  const VALUED = new Set(["textbox", "searchbox", "combobox", "spinbutton", "slider"]);
  const CHECKABLE = new Set(["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"]);
  /** Roles named by their own words when nothing else names them. */
  const FROM_CONTENT = new Set(["button", "link", "tab", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem", "checkbox", "radio", "switch"]);
  const FRAMES_MAX = 8;
  const CLOSED_MAX = 8;
  const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

  /** Not drawn, or kept from readers: what is inside it is not on the page. */
  const away = (el: Element): boolean => {
    if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert")) return true;
    return !el.checkVisibility() && getComputedStyle(el).display !== "contents";
  };
  const roleOf = (el: Element): string => {
    const explicit = (el.getAttribute("role") ?? "").trim().split(/\s+/)[0]?.toLowerCase();
    // Presentation on something that can be focused is ignored, as a reader ignores it.
    if (explicit && !((explicit === "none" || explicit === "presentation") && (el.hasAttribute("tabindex") || CONTROLS.has(nativeRole(el))))) return explicit;
    return nativeRole(el);
  };
  function nativeRole(el: Element): string {
    switch (el.localName) {
      case "a":
      case "area":
        return el.hasAttribute("href") ? "link" : "";
      case "button":
        return "button";
      case "textarea":
        return "textbox";
      case "select":
        return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? "listbox" : "combobox";
      case "dialog":
        return "dialog";
      case "input": {
        const input = el as HTMLInputElement;
        switch (input.type) {
          case "button":
          case "submit":
          case "reset":
          case "image":
          case "file":
            return "button";
          case "checkbox":
          case "radio":
            return input.type;
          case "range":
            return "slider";
          case "number":
            return "spinbutton";
          case "search":
            return input.hasAttribute("list") ? "combobox" : "searchbox";
          case "text":
          case "email":
          case "tel":
          case "url":
          case "password":
            return input.hasAttribute("list") ? "combobox" : "textbox";
          default:
            return "";
        }
      }
      default:
        return "";
    }
  }
  /** An element's words as a reader hears them: rendered text, pictures by their alt, fields left out. */
  const wordsOf = (root: Element): string => {
    const parts: string[] = [];
    let size = 0;
    const walk = (n: Node): void => {
      if (size > 400) return;
      if (n.nodeType === Node.TEXT_NODE) {
        const t = (n as Text).data;
        parts.push(t);
        size += t.length;
        return;
      }
      if (!(n instanceof Element)) {
        for (const c of Array.from(n.childNodes)) walk(c);
        return;
      }
      if (n !== root) {
        if (/^(input|select|textarea|script|style|template|noscript)$/.test(n.localName) || away(n) || !n.checkVisibility({ visibilityProperty: true })) return;
        const label = n.getAttribute("aria-label");
        if (label?.trim()) {
          parts.push(` ${label} `);
          return;
        }
      }
      if (n.localName === "img" || n.localName === "area") {
        parts.push(` ${n.getAttribute("alt") ?? ""} `);
        return;
      }
      if (n.localName === "svg") {
        parts.push(` ${n.querySelector("title")?.textContent ?? ""} `);
        return;
      }
      const kids = n.localName === "slot" ? (n as HTMLSlotElement).assignedNodes({ flatten: true }) : Array.from((n.shadowRoot ?? n).childNodes);
      parts.push(" ");
      for (const c of kids) walk(c);
      parts.push(" ");
    };
    walk(root);
    return squash(parts.join(""));
  };
  const byIds = (el: Element, attr: string): string => {
    const ids = el.getAttribute(attr);
    if (!ids) return "";
    const root = el.getRootNode() as Document | ShadowRoot;
    return squash(
      ids
        .split(/\s+/)
        .map((id) => {
          const t = root.getElementById(id);
          return t ? wordsOf(t) : "";
        })
        .join(" "),
    );
  };
  const nameOf = (el: Element, role: string): string => {
    const by = byIds(el, "aria-labelledby") || squash(el.getAttribute("aria-label") ?? "");
    if (by) return by;
    if (el instanceof HTMLInputElement) {
      if (el.type === "submit" || el.type === "reset" || el.type === "button") return squash(el.value) || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : "");
      if (el.type === "image") return squash(el.alt) || squash(el.value) || "Submit";
    }
    if (el instanceof HTMLOptionElement) return squash(el.label || el.text);
    const labels = (el as HTMLInputElement).labels;
    if (labels?.length) {
      const t = squash(Array.from(labels, (l) => wordsOf(l)).join(" "));
      if (t) return t;
    }
    if (FROM_CONTENT.has(role)) {
      const t = wordsOf(el);
      if (t) return t;
    }
    return squash(el.getAttribute("title") || el.getAttribute("placeholder") || el.getAttribute("aria-placeholder") || "");
  };
  /** As snapshot.ts secretField and its SECRET_NAMED, kept here because page code cannot import. */
  const SECRET_NAMED = /password|passcode|passphrase|card|cvc|cvv|csc|security.?code|social.?security|token|api.?key|secret|(^|[^a-z])(pin|otp|ssn)([^a-z]|$)/i;
  const SECRET_AUTOCOMPLETE = /^(cc-.*|current-password|new-password|one-time-code)$/;
  /** A field that holds a password, a card or a one-time code, by its markup or its label. */
  const secret = (el: Element, name: string): boolean =>
    (el instanceof HTMLInputElement && el.type === "password") ||
    (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/).some((token) => SECRET_AUTOCOMPLETE.test(token)) ||
    SECRET_NAMED.test(`${el.getAttribute("name") ?? ""} ${el.id} ${name}`);
  /** What a control holds; a secret field's never, nor its length, only that it holds something. */
  const valueOf = (el: Element, role: string, name: string): string | undefined => {
    if (!VALUED.has(role)) return undefined;
    // A field KOS filled with a secret (fillSecret's mark, in this world) is hidden whatever it is called.
    const filled = (globalThis as unknown as { kosTainted?: WeakSet<Element> }).kosTainted?.has(el) === true;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value && (filled || secret(el, name)) ? "(hidden)" : el.value;
    // A box typed into that is no input (contenteditable): what it holds is its text.
    if (el instanceof HTMLElement && el.isContentEditable && secret(el, name)) return el.textContent?.trim() ? "(hidden)" : "";
    if (el instanceof HTMLSelectElement) {
      const picked = el.selectedOptions[0];
      return picked ? squash(picked.label || picked.text) : "";
    }
    return el.getAttribute("aria-valuetext") ?? el.getAttribute("aria-valuenow") ?? squash(el.textContent ?? "");
  };
  let focused: Element | null = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  const statesOf = (el: Element, role: string): string[] => {
    const out: string[] = [];
    if (CHECKABLE.has(role)) {
      const input = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el : null;
      const checked = input ? (input.indeterminate ? "mixed" : String(input.checked)) : el.getAttribute("aria-checked");
      out.push(checked === "true" ? "checked" : checked === "mixed" ? "mixed" : "unchecked");
    }
    if (el.getAttribute("aria-pressed") === "true") out.push("pressed");
    const expanded = el.getAttribute("aria-expanded") ?? (el instanceof HTMLSelectElement && role === "combobox" ? "false" : null);
    if (expanded === "true") out.push("expanded");
    else if (expanded === "false") out.push("collapsed");
    if (el instanceof HTMLOptionElement ? el.selected : el.getAttribute("aria-selected") === "true") out.push("selected");
    if (el.matches(":disabled") || el.getAttribute("aria-disabled") === "true") out.push("disabled");
    if (el === focused) out.push("focused");
    if (role === "treeitem") {
      let level = Number(el.getAttribute("aria-level"));
      if (!level) {
        level = 1;
        for (let up = el.parentElement?.closest("[role=treeitem]"); up; up = up.parentElement?.closest("[role=treeitem]")) level++;
      }
      out.push(`level ${level}`);
    }
    return out;
  };

  const els: Element[] = [];
  const items: FoundControl[] = [];
  const shown = new Map<string, number>();
  const links = new Map<string, FoundControl>();
  let total = 0;
  let frames = 0;
  let closed = 0;
  /** What elements own by aria-owns, read where their owner is and not where they sit. */
  const owned = new Map<Element, Element[]>();
  const ownedBy = new Set<Element>();
  for (const owner of Array.from(document.querySelectorAll("[aria-owns]"))) {
    const kids = (owner.getAttribute("aria-owns") ?? "")
      .split(/\s+/)
      .map((id) => (id ? document.getElementById(id) : null))
      .filter((k): k is HTMLElement => k !== null && k !== owner && !k.contains(owner) && !ownedBy.has(k));
    for (const k of kids) ownedBy.add(k);
    if (kids.length) owned.set(owner, kids);
  }
  const add = (el: Element, role: string, dialog: string | undefined): void => {
    const name = nameOf(el, role);
    if (role === "link" && !name) return;
    const value = valueOf(el, role, name);
    const item: FoundControl = { role, name, states: statesOf(el, role), ...(value !== undefined ? { value } : {}), ...(dialog !== undefined ? { dialog } : {}) };
    const group = dialog ?? "";
    if (role === "link") {
      const same = links.get(`${group}|${name}`);
      if (same) {
        same.more = (same.more ?? 0) + 1;
        return;
      }
      links.set(`${group}|${name}`, item);
    }
    total++;
    const n = shown.get(group) ?? 0;
    if (n >= max) return;
    shown.set(group, n + 1);
    items.push(item);
    els.push(el);
  };
  const visit = (el: Element, dialog: string | undefined, owner = false): void => {
    if ((ownedBy.has(el) && !owner) || away(el)) return;
    const role = roleOf(el);
    if (role === "dialog" || role === "alertdialog") dialog = byIds(el, "aria-labelledby") || squash(el.getAttribute("aria-label") ?? "") || role;
    if (el.localName === "iframe" || el.localName === "frame") {
      let inner: Document | null = null;
      try {
        inner = (el as HTMLIFrameElement).contentDocument;
      } catch {
        inner = null;
      }
      const src = (el as HTMLIFrameElement).src || "about:blank";
      // The blank document a frame holds until its page comes is not its page.
      const loading = inner !== null && inner.URL === "about:blank" && !src.startsWith("about:");
      if (inner?.documentElement && !loading) visit(inner.documentElement, dialog);
      else if (frames++ < FRAMES_MAX) {
        items.push({ role: "", name: "", states: [], frame: src, ...(loading ? { loading: true as const } : {}), ...(dialog !== undefined ? { dialog } : {}) });
        els.push(el);
      }
      return;
    }
    if (!el.shadowRoot && el.localName.includes("-") && el.matches(":defined") && closed < CLOSED_MAX) {
      closed++;
      items.push({ role: "", name: "", states: [], closed: true });
      els.push(el);
    }
    if (CONTROLS.has(role) && el.checkVisibility({ visibilityProperty: true })) add(el, role, dialog);
    if (el instanceof HTMLSelectElement) {
      for (const option of Array.from(el.options)) if (!option.hidden) add(option, roleOf(option) || "option", dialog);
      return;
    }
    const kids = el.localName === "slot" ? (el as HTMLSlotElement).assignedElements({ flatten: true }) : Array.from((el.shadowRoot ?? el).children);
    for (const kid of kids) visit(kid, dialog);
    for (const kid of owned.get(el) ?? []) visit(kid, dialog, true);
  };
  const root = scope ? document.querySelector(scope) : document.documentElement;
  if (!root) return Object.assign([], { kos: JSON.stringify({ missing: true }) });
  visit(root, undefined);
  return Object.assign(els, { kos: JSON.stringify({ items, total }) });
}

/**
 * Why a field may not take a secret of `slot`, or "" when it may. Run in
 * KOS's own world, on the field the ref names, after it was scrolled to.
 * Only an input or a textarea of a type the slot fits: a password only into
 * type=password, a card number only where its autocomplete or its label
 * says card number. It must be drawn (at least 8 by 8, not see-through),
 * in view and the topmost thing at its middle, enabled and writable. Its
 * frame's page must still be on `origin`, the one approved, as it says
 * itself here.
 */
export function fillable(this: Element, slot: string, secret: boolean, origin: string): string {
  if (location.origin !== origin) return "its frame is on another origin now";
  if (!(this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement)) return "not a text field";
  const type = this instanceof HTMLInputElement ? this.type.toLowerCase() : "textarea";
  const TEXTUAL = ["text", "email", "tel", "url", "search", "number", "textarea"];
  const said = [
    this.getAttribute("autocomplete") ?? "",
    this.name,
    this.id,
    this.getAttribute("placeholder") ?? "",
    this.getAttribute("aria-label") ?? "",
    ...Array.from(this.labels ?? [], (l) => l.textContent ?? ""),
  ]
    .join(" ")
    .toLowerCase();
  const auto = (this.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
  const fits = ((): boolean => {
    switch (slot) {
      case "password":
        return type === "password";
      case "username":
        return ["text", "email", "tel"].includes(type);
      case "card-number":
        return ["text", "tel", "number"].includes(type) && (auto.includes("cc-number") || /card.?(number|no)|cc.?num|credit.?card|debit.?card/.test(said));
      case "card-cvc":
        return ["text", "tel", "number", "password"].includes(type);
      case "card-expiry":
      case "card-exp-month":
      case "card-exp-year":
      case "card-name":
        return ["text", "tel", "number"].includes(type);
      // A key or a note goes only where the page says one goes, as a card number does.
      case "token":
        return type === "password" || (TEXTUAL.includes(type) && /token|api.?key|secret|access.?key|key/.test(said));
      case "text":
        return type === "password" || (TEXTUAL.includes(type) && /secret|note|recovery|phrase|seed|key|code/.test(said));
      default:
        return slot.startsWith("address-") && ["text", "textarea"].includes(type);
    }
  })();
  if (!fits) return `a ${type} field does not take a ${slot.replace("-", " ")}`;
  // A form sent by GET puts every field in the address, where history, logs and the next page's referrer keep it.
  // As the browser reads the form: no method, or one it does not know, is GET; and so is a submit button's formmethod=get.
  const form = this.form;
  const byGet = (el: Element): boolean => (el instanceof HTMLButtonElement || (el instanceof HTMLInputElement && /^(submit|image)$/.test(el.type))) && el.formMethod === "get";
  if (secret && form && (form.method === "get" || Array.from(form.elements).some(byGet))) return "the form sends what is typed in the address (GET)";
  if (this.disabled) return "the field is disabled";
  if (this.readOnly) return "the field is read-only";
  const box = this.getBoundingClientRect();
  if (box.width < 8 || box.height < 8) return "the field is hidden (too small to see)";
  if (!this.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return "the field is hidden";
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return "the field is out of view";
  const top = document.elementFromPoint(x, y);
  if (top !== this && !(top && this.contains(top)) && !(this.labels && Array.from(this.labels).some((l) => l === top || l.contains(top!)))) return "the field is covered by something else";
  return "";
}

/** Whether a frame's element (an iframe) is drawn and in view, as a field must be: run on the frame's owner, in its parent's world. */
export function frameShown(this: Element): boolean {
  const box = this.getBoundingClientRect();
  if (box.width < 8 || box.height < 8 || !this.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
}

/** Whether the field holds `value`, by its digits alone for a number a page may space, its frame still on `origin`: the value is never read back out. */
export function holds(this: Element, value: string, digits: boolean, origin: string): boolean {
  if (location.origin !== origin) return false;
  const now = (this as HTMLInputElement).value ?? "";
  return digits ? now.replace(/\D/g, "") === value.replace(/\D/g, "") : now === value;
}

/** The value set through the native setter and the events typing raises, for a field typing did not fill, only while its frame is on `origin`; whether it holds it now. */
export function putValue(this: Element, value: string, digits: boolean, origin: string): boolean {
  if (location.origin !== origin) return false;
  const el = this as HTMLInputElement | HTMLTextAreaElement;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  const now = el.value;
  return digits ? now.replace(/\D/g, "") === value.replace(/\D/g, "") : now === value;
}

/** The field marked as holding a secret, in this world, where the page cannot see or clear the mark. */
export function taint(this: Element): void {
  const g = globalThis as unknown as { kosTainted?: WeakSet<Element> };
  (g.kosTainted ??= new WeakSet()).add(this);
}

/**
 * Where a picture of one root of a frame's page (its document, or a shadow
 * root, open or closed) may show a secret, run on that root in a world of
 * KOS's own and changing nothing: the page sees no attribute, style or
 * highlight, so it cannot learn from a picture which of its words matched.
 * Every place text is typed (inputs that take text, textareas, editing
 * hosts) and every select, since a page may copy a secret into any of them;
 * each stretch of text that holds a filled value (each of `patterns`, a
 * RegExp source); SVG text that holds one; and an element whose attributes
 * hold one and that draws a ::before or ::after, which may show them
 * (content: attr()). As boxes in this frame's viewport, four numbers each
 * (x, y, width, height), for the picture to be painted over where they are;
 * and whether any of them, or a frame in this root, is moving now (a CSS
 * animation or transition, or script's own, on it or on anything around
 * it, through shadow roots), when it may be drawn somewhere other than
 * where it was measured.
 */
export function secretBoxes(this: Document | ShadowRoot, patterns: string[]): { boxes: number[]; moving: boolean } {
  const found = patterns.map((p) => new RegExp(p, "g"));
  const holds = (text: string): boolean =>
    found.some((p) => {
      p.lastIndex = 0;
      return p.test(text);
    });
  const NOT_TEXT = /^(hidden|checkbox|radio|button|submit|reset|image|file|range|color)$/;
  const out: number[] = [];
  const measured = new Set<Element>();
  const add = (r: DOMRect | DOMRectReadOnly, el?: Element | null): void => {
    if (el) measured.add(el);
    const x = Math.max(0, r.left);
    const y = Math.max(0, r.top);
    const right = Math.min(innerWidth, r.right);
    const bottom = Math.min(innerHeight, r.bottom);
    if (right > x && bottom > y) out.push(x, y, right - x, bottom - y);
  };
  const drawsPseudo = (el: Element): boolean =>
    ["::before", "::after"].some((at) => {
      const content = getComputedStyle(el, at).content;
      return content !== "none" && content !== "normal" && content !== "";
    });
  const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      const el = node;
      const editingHost = el instanceof HTMLElement && el.isContentEditable && !(el.parentElement?.isContentEditable ?? false);
      if ((el instanceof HTMLInputElement && !NOT_TEXT.test(el.type)) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || editingHost) add(el.getBoundingClientRect(), el);
      else if (el instanceof SVGTextContentElement && holds(el.textContent ?? "")) add(el.getBoundingClientRect(), el);
      if (Array.from(el.attributes).some((a) => holds(a.value)) && drawsPseudo(el)) add(el.getBoundingClientRect(), el);
      // A frame's boxes are placed where its element is drawn, which may move too.
      if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) measured.add(el);
      continue;
    }
    const text = (node as Text).data;
    for (const pattern of found) {
      pattern.lastIndex = 0;
      for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
        if (m[0].length === 0) {
          pattern.lastIndex++;
          continue;
        }
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        for (const r of Array.from(range.getClientRects())) add(r, node.parentElement);
      }
    }
  }
  // What moves: the element each running animation is on, and everything inside it, across shadow roots.
  const movers = new Set<Element>();
  for (const a of document.getAnimations()) {
    const target = a.playState === "running" && a.effect instanceof KeyframeEffect ? a.effect.target : null;
    if (target) movers.add(target);
  }
  const moves = (el: Element): boolean => {
    for (let at: Node | null = el; at; at = at.parentNode ?? (at instanceof ShadowRoot ? at.host : null)) if (at instanceof Element && movers.has(at)) return true;
    return false;
  };
  return { boxes: out, moving: movers.size > 0 && [...measured].some(moves) };
}

/** This frame's viewport: its size, and where the part of it drawn is and at what zoom (the visual viewport, which a pinch moves). */
export function viewportNow(): { width: number; height: number; x: number; y: number; scale: number } {
  const v = window.visualViewport;
  return { width: innerWidth, height: innerHeight, x: v?.offsetLeft ?? 0, y: v?.offsetTop ?? 0, scale: v?.scale ?? 1 };
}

/**
 * Whether this element has the keyboard in its frame, whether or not the
 * page has the window's focus: it is what has focus, through open shadow
 * roots, or it is inside a closed one whose host has it, which is taken as
 * the same.
 */
export function isFocused(this: Element): boolean {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (el === this) return true;
  for (let root = this.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) if (root.host === el) return true;
  return false;
}

/** Whether a service worker runs this field's frame: what it sends goes through the worker. */
export function workerControlled(this: Element): boolean {
  return Boolean(navigator.serviceWorker?.controller);
}

/** The element that has the keyboard in this frame, through open shadow roots. */
export function focusedHere(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Whether this field has the keyboard: it is what has focus in its frame, and the frame's page has it. */
export function hasKeyboard(this: Element): boolean {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el === this && document.hasFocus();
}

/** What a field is, for an ask: its label, its type, and where its form sends what is typed, and how. */
export function fieldInfo(this: Element): { label: string; type: string; action?: string; method?: string } {
  const el = this as HTMLInputElement;
  const label = (Array.from(el.labels ?? [], (l) => l.textContent ?? "").join(" ") || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const type = this instanceof HTMLInputElement ? this.type.toLowerCase() : this.localName;
  const form = el.form;
  return { label, type, ...(form ? { action: form.action, method: (form.getAttribute("method") ?? "").toLowerCase() || "unset" } : {}) };
}
