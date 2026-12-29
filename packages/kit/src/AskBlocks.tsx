import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import type { AskBlock } from "@kos/shared";

/**
 * What a yes does that the card's title cannot hold: each part under its
 * name, with whether a value in it is hidden. One
 * taller than the card gives it is shut at a line's edge and opens in place;
 * its button, there only when something is out of sight, says how much it is.
 * `onRead` is told once all of the one a yes waits on (`mustRead`) has been
 * shown: at once where it is drawn whole; `unread`, that it has not.
 */
export function AskBlockList({ blocks, unread = false, onRead }: { blocks: AskBlock[]; unread?: boolean; onRead?: () => void }): ReactElement {
  return (
    <div className="kos-ask-blocks">
      {blocks.map((b, i) => (
        <Block key={i} block={b} {...(b.mustRead ? { unread, ...(onRead ? { onRead } : {}) } : {})} />
      ))}
    </div>
  );
}

function Block({ block, unread = false, onRead }: { block: AskBlock; unread?: boolean; onRead?: () => void }): ReactElement {
  const { label, text, size, hidden, code } = block;
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const id = useId();
  // Measured while shut: the same text is cut on a narrow card and whole on a wide one.
  useLayoutEffect(() => {
    const el = pre.current;
    if (open) onRead?.();
    if (!el || open) return undefined;
    const measure = (): void => {
      // Not drawn (its chat behind something else): nothing to measure, and nothing read.
      if (el.clientHeight === 0) return;
      const more = el.scrollHeight > el.clientHeight + 1;
      setCut(more);
      if (!more) onRead?.();
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, text, onRead]);
  return (
    <div className="kos-ask-block" role="group" aria-label={label}>
      <p className="kos-ask-block-head">
        <bdi className="kos-ask-block-name">{label}</bdi>
        {hidden && <span className="kos-ask-block-hidden">{hidden}</span>}
      </p>
      <pre ref={pre} id={id} className={`kos-ask-block-text${code ? " kos-ask-block-text--code" : ""}${open ? " is-open" : ""}`} dir={code ? "ltr" : "auto"}>
        {text}
      </pre>
      {(cut || open) && (
        <p className="kos-ask-block-foot">
          <button type="button" className="kos-ask-block-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
            {open ? "Show less" : `Show all${size ? `, ${size}` : ""}`}
          </button>
          {unread && <span className="kos-ask-meta">Open {label} to approve.</span>}
        </p>
      )}
    </div>
  );
}
