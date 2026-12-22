/**
 * The page behind an overlay holds still (docs/design.md, Touch): while any
 * drawer, sheet, dialog or Quick Look is open, the document does not scroll
 * or rubber-band under a finger that runs off the overlay's own scroller.
 *
 * One lock for all of them, counted, so a dialog over a drawer shutting
 * does not free the page while the drawer is still open. The root carries
 * `data-scroll-lock` while it is held (kit.css stops the document there),
 * and the window's scroll is put back exactly where it was when the last
 * holder lets go: iOS moves the document to bring a focused field into view
 * even when it cannot scroll.
 */

let holders = 0;
let kept: { x: number; y: number } | null = null;

/** Hold the page still until the returned release is called; a second call to it does nothing. */
export function lockScroll(win: Window = window): () => void {
  const root = win.document.documentElement;
  if (holders === 0) {
    kept = { x: win.scrollX, y: win.scrollY };
    // A scrollbar that takes room of its own (always shown) keeps its room while held, or the page under the sheet jumps by its width.
    root.dataset["scrollLock"] = win.innerWidth > root.clientWidth ? "gutter" : "";
  }
  holders += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
    if (holders > 0) return;
    delete root.dataset["scrollLock"];
    const to = kept;
    kept = null;
    if (to && (win.scrollX !== to.x || win.scrollY !== to.y)) win.scrollTo(to.x, to.y);
  };
}
