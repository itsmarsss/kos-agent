import { useState } from "react";

/** A column the owner drags to size: where its width is kept in this browser, its bounds, and where it starts. */
export interface ColumnSpec {
  key: string;
  min: number;
  max: number;
  fallback: number;
}

export interface Column {
  /** As drawn: under the pointer, else as the owner left it, else as it starts; within the bounds as they are now. */
  width: number;
  /** The owner has set it, or is setting it. */
  own: boolean;
  /** Mid-drag, the column under the pointer: nothing is eased. */
  follows: boolean;
  /** Mid-drag, folded or not. */
  held: boolean;
  /** Folded by its handle: that eases, as a button's fold does. */
  fold: () => void;
  /** What the column's Gutter calls. */
  handle: { onChange: (width: number) => void; onDone: (width: number) => void; onLeave: () => void };
}

/** The width kept, or null: the owner has not set one. */
function readWidth(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return n > 0 && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function saveWidth(key: string, width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(width));
  } catch {
    // Remembered for this visit only.
  }
}

/** Only what a move settled is kept: not the width a smaller window draws it at, nor a drag let go folded. */
export function useColumn({ key, min, max, fallback }: ColumnSpec): Column {
  const [kept, setKept] = useState(() => readWidth(key));
  const [live, setLive] = useState<number | null>(null);
  const [held, setHeld] = useState(false);
  const own = live ?? kept;
  const settle = (): void => {
    setLive(null);
    setHeld(false);
  };
  return {
    width: Math.min(max, Math.max(min, own ?? fallback)),
    own: own !== null,
    follows: live !== null,
    held,
    fold: () => {
      setLive(null);
      setHeld(true);
    },
    handle: {
      onChange: (w) => {
        setLive(w);
        setHeld(true);
      },
      onDone: (w) => {
        settle();
        const next = w === fallback ? null : w;
        setKept(next);
        saveWidth(key, next);
      },
      onLeave: settle,
    },
  };
}
