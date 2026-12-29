/**
 * Where the layout changes, said once: a phone's width and the width a pane
 * stands beside its list from. The stylesheets cannot read these, so a test
 * holds their queries to the same line (formfactor.test.ts).
 */

/** The widest window, in px, that is laid out as a phone's. */
export const PHONE_MAX = 640;
/** The narrowest window, in px, with room for a pane beside a list. */
export const PANE_BESIDE_MIN = 1100;

export const PHONE_WIDTH = `(max-width: ${PHONE_MAX}px)`;
export const SHEET_WIDTH = `(min-width: ${PHONE_MAX + 1}px)`;
export const BESIDE_WIDTH = `(min-width: ${PANE_BESIDE_MIN}px)`;
