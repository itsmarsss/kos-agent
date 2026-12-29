import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { useBackCloses } from "./backcloses.js";
import { usePaneMode, type PaneMode } from "./DetailPane.js";

/** Which row is open and where the keys are: what a page's model holds, with no word of how it is laid out. */
export interface OpenRow {
  /** The row asked to be shown. */
  shown: string | null;
  setShown: (key: string | null) => void;
  /** Where the keys are. */
  current: string | null;
  setCurrent: (key: string | null) => void;
  open: (key: string) => void;
}

export function useOpenRow(): OpenRow {
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const open = useCallback((key: string): void => {
    setCurrent(key);
    setShown(key);
  }, []);
  return { shown, setShown, current, setCurrent, open };
}

/**
 * A list and the pane its rows open, laid out. Four things every such page
 * does are here once: Back shuts a pane that covers the list; the list's keys
 * rest under one that is the page; a pane shut gives the focus back to its row
 * (never on a phone, where the row is tapped again and there is no keyboard to
 * be at); and the focus goes to a row only once the list is drawn again.
 */
export interface ListPane {
  mode: PaneMode;
  close: () => void;
  focusRow: (key: string | null) => void;
  /** The list's own keys are heard: not while its pane is the page. */
  listens: boolean;
}

/** `there`: whether the row asked for is still there to be shown. */
export function useListPane(list: RefObject<HTMLElement | null>, { shown, setShown, setCurrent }: Pick<OpenRow, "shown" | "setShown" | "setCurrent">, there: boolean): ListPane {
  const mode = usePaneMode();
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const focusRow = useCallback(
    (key: string | null): void => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const box = list.current;
        const row = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === key)?.querySelector<HTMLElement>("[data-row-main]");
        (row ?? box?.querySelector<HTMLElement>("[data-row-main][tabindex='0']") ?? box)?.focus();
      });
    },
    [list],
  );
  const close = useCallback((): void => {
    if (shown !== null) {
      setCurrent(shown);
      if (mode !== "page") focusRow(shown);
    }
    setShown(null);
  }, [shown, mode, focusRow, setCurrent, setShown]);

  const isOpen = shown !== null && there;
  useBackCloses(isOpen && mode !== "beside", close);
  return { mode, close, focusRow, listens: !(mode === "page" && isOpen) };
}
