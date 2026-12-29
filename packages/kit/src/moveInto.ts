/** `box` moved into `parent` with its focus, its selection and its scrolling: by `moveBefore` where the browser has it, else by hand. */
export function moveInto(parent: HTMLElement, box: HTMLElement, before: Element | null = null): void {
  if (!box.isConnected) return void parent.insertBefore(box, before);
  const mover = parent as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
  if (mover.moveBefore) return mover.moveBefore(box, before);
  const at = document.activeElement;
  const scrolled = [...box.querySelectorAll<HTMLElement>("*")].filter((el) => el.scrollTop > 0).map((el) => [el, el.scrollTop] as const);
  parent.insertBefore(box, before);
  for (const [el, top] of scrolled) el.scrollTop = top;
  // A field keeps its selection while it is out of the focus.
  if (at instanceof HTMLElement && box.contains(at)) at.focus({ preventScroll: true });
}
