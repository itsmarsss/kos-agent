/** Set by build.mjs: one id for the worker and the pages bundled together, from what is in them. */
declare const KOS_CODE: string;

/**
 * The code this script was built with. Chrome keeps the worker it loaded
 * until a reload, and opens pages from the folder as it is now: after a
 * rebuild the two differ. None outside a build, as in a test.
 */
export const CODE = typeof KOS_CODE === "undefined" ? "" : KOS_CODE;
