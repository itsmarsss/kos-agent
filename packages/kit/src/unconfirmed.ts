import { createContext, useContext } from "react";

/** Whether what is drawn here is from a read KOS has not confirmed yet: set by `Unconfirmed` (wait.tsx). */
export const UnconfirmedContext = createContext(false);

/** Whether what is drawn here waits to be confirmed (`Unconfirmed`): a button that decides something is disabled while it does. */
export function useUnconfirmed(): boolean {
  return useContext(UnconfirmedContext);
}
