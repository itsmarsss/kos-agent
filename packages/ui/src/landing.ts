/**
 * Where the keys land on a page just arrived at: its heading, so a screen
 * reader says which page this is and reads on from its top; the page's
 * region when it has no heading yet (still loading). A heading is not a
 * tab stop, so it takes the focus by script only (tabIndex -1).
 */
export function landOnHeading(root: ParentNode = document): void {
  // The first one drawn: a page may keep a heading another width hides (a chat list's bar on a phone).
  const heading = [...root.querySelectorAll<HTMLElement>(".ops-page h1")].find((h) => typeof h.checkVisibility !== "function" || h.checkVisibility());
  if (heading) {
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    return;
  }
  root.querySelector<HTMLElement>("[data-focus-home]")?.focus({ preventScroll: true });
}
