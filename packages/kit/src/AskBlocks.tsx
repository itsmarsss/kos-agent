import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import type { AskBlock } from "@kos/shared";

/**
 * What a yes does that the card's title cannot hold: each part under its
 * name, with how much there is and whether a value in it is hidden. One
 * taller than the card gives it is shut at a line's edge and opens in place;
 * its button, there only when something is out of sight, says how much it is.
 */
export function AskBlockList({ blocks }: { blocks: AskBlock[] }): ReactElement {
  return (
    <div className="kos-ask-blocks">
      {blocks.map((b, i) => (
        <Block key={i} block={b} />
      ))}
    </div>
  );
}

function Block({ block }: { block: AskBlock }): ReactElement {
  const { label, text, size, hidden, code } = block;
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const id = useId();
  // Measured while shut: the same text is cut on a narrow card and whole on a wide one.
  useLayoutEffect(() => {
    const el = pre.current;
    if (!el || open) return undefined;
    const measure = (): void => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, text]);
  return (
    <div className="kos-ask-block" role="group" aria-label={label}>
      <p className="kos-ask-block-head">
        <bdi className="kos-ask-block-name">{label}</bdi>
        {size && <span>{size}</span>}
        {hidden && <span className="kos-ask-block-hidden">{hidden}</span>}
      </p>
      <pre ref={pre} id={id} className={`kos-ask-block-text${code ? " kos-ask-block-text--code" : ""}${open ? " is-open" : ""}`} dir={code ? "ltr" : "auto"}>
        {text}
      </pre>
      {(cut || open) && (
        <button type="button" className="kos-ask-block-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
          {open ? "Show less" : `Show all${size ? `, ${size}` : ""}`}
        </button>
      )}
    </div>
  );
}
