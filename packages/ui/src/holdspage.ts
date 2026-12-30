import { useEffect, useRef } from "react";

import { holdPage, type AsksLeaving } from "./navhistory.js";

/** While `open`, a sheet with a draft is asked before the page it is on is left, by whatever way (`holdPage`). */
export function useHoldsPage(open: boolean, ask: AsksLeaving): void {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => (open ? holdPage((go) => latest.current(go)) : undefined), [open]);
}
