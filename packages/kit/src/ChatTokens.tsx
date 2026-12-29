import { useRef, useState, type ReactElement } from "react";

import { TOKEN_WORDS, tokenFigure, tokenRows, tokenWindow, type ChatTokens as Tokens, type TokenUse } from "@kos/shared";

import { Menu } from "./Menu.js";

/**
 * What a chat has used, at the end of its head: new over cached, in two
 * short lines that cost the head no height, with an amber ring once the
 * model's window is nearly full. Pressed, a card or a phone's sheet has the
 * newest turn beside the chat, and the window. Its words are `tokenFigure`'s
 * (packages/shared/fixtures/chattokens.json). Nothing before a chat has used
 * anything.
 */
export function ChatTokens({ tokens, onCompact }: { tokens: Tokens | undefined; /** Compacts the chat, offered once its window is nearly full; none while it cannot be. */ onCompact?: (() => void) | undefined }): ReactElement | null {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const figure = tokens && tokenFigure(tokens.chat);
  if (!tokens || !figure) return null;
  const window = tokenWindow(tokens);
  const full = window?.nearlyFull === true;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="chat-tokens"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={[figure.said, full && `${TOKEN_WORDS.window} ${window.percent}% full`].filter(Boolean).join(", ")}
        onClick={() => setOpen((was) => !was)}
      >
        {full && <span className="chat-tokens-ring" style={{ background: `conic-gradient(var(--warn) ${window.percent}%, color-mix(in srgb, var(--warn) 25%, transparent) 0)` }} />}
        <span className="chat-tokens-words">
          <b>{[figure.count, figure.word].filter(Boolean).join(" ")}</b>
          <span>{figure.under}</span>
        </span>
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        role="dialog"
        label={TOKEN_WORDS.title}
        anchor={button}
        items={full ? [{ label: TOKEN_WORDS.compact, ...(onCompact ? {} : { hint: "Clear the message box first", disabled: true }), divided: true, act: () => onCompact?.() }] : []}
        lead={<Opened tokens={tokens} />}
      />
    </>
  );
}

function Opened({ tokens }: { tokens: Tokens }): ReactElement {
  const window = tokenWindow(tokens);
  const turns = tokens.turn !== undefined;
  return (
    <>
      <table className="token-table">
        <thead>
          <tr>
            <td />
            {turns && <th scope="col">{TOKEN_WORDS.turn}</th>}
            <th scope="col">{TOKEN_WORDS.chat}</th>
          </tr>
        </thead>
        <tbody>
          {tokenRows(tokens).map((row) => (
            <tr key={row.label} data-as={row.as}>
              <th scope="row">{row.label}</th>
              {row.turn === null ? (
                <td className="token-none" colSpan={turns ? 2 : 1}>
                  {row.chat}
                </td>
              ) : (
                <>
                  <td>{row.turn}</td>
                  <td>{row.chat}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {window && (
        <div className="token-window" data-full={window.nearlyFull || undefined}>
          <p>
            <span>{TOKEN_WORDS.window}</span> <span>{window.words}</span>
          </p>
          <span className="token-bar">
            <i style={{ width: `${window.percent}%` }} />
          </span>
        </div>
      )}
    </>
  );
}

/** What the running turn has used so far, in its working line's end (`.live-end`). A screen reader has it from the chat's figure, and is not told at every step. */
export function TurnTokens({ use }: { use: TokenUse | undefined }): ReactElement | null {
  const figure = use && tokenFigure(use);
  if (!figure) return null;
  return (
    <>
      <b aria-hidden="true">{[figure.count, figure.word].filter(Boolean).join(" ")}</b>
      <i aria-hidden="true">{figure.word ? ` · ${figure.under}` : ` ${figure.under}`}</i>
    </>
  );
}
