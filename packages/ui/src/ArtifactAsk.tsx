import { CloseIcon, PickIcon, SendIcon, useAutoGrow } from "@kos/kit";
import type { ArtifactKind, PartAnchor } from "@kos/shared";
import { useImperativeHandle, useRef, useState, type ReactElement, type Ref } from "react";

import { api, type AnchorPlace, type ArtifactVersionEvent, type PageSummary } from "./api.js";

/**
 * The Ask KOS bar at the foot of an artifact's viewer: the owner's words,
 * with the part they picked (Select, then a press on the page) as a chip,
 * sent to the chat that owns the artifact as a turn of theirs. What KOS did
 * comes back here, not in a toast: "KOS changed Slide 3" with View and Undo,
 * Undo being the owner's own restore of the version they asked on, made on
 * the version KOS kept; or what KOS said, when it changed nothing.
 *
 * The chip's words are KOS's, read from the artifact's files on the server
 * (AnchorPlace); the frame said only which id. Nothing a page says is put
 * in the request.
 */

/** The part picked, and its place in KOS's words once read. */
export interface Picked {
  anchor: PartAnchor;
  place?: AnchorPlace;
}

/** What the viewer asks of the bar: whether a version heard is the answer to its ask, which it then says itself. */
export interface AskHandle {
  heard(event: ArtifactVersionEvent): boolean;
  focus(): void;
}

/** What the bar is saying about the last ask. */
type Said =
  | { state: "working"; chat: string; label?: string }
  | { state: "changed"; parts: string[]; askedOn: number; at: number }
  | { state: "replied"; text: string }
  | { state: "undone"; version: number }
  | { state: "failed"; text: string };

/** How much of what KOS said shows in the bar: the chat holds the rest. */
const REPLY_MAX = 280;

/** What the placeholder calls the part picked, or the whole of it, by kind. */
function aboutWords(kind: ArtifactKind, picked: Picked | undefined): string {
  if (!picked) return { deck: "this deck", doc: "this doc", sheet: "this sheet", page: "this page" }[kind];
  if ("part" in picked.anchor) return kind === "deck" ? "this slide" : "this section";
  if ("tab" in picked.anchor) return picked.anchor.range ? "these cells" : "this tab";
  return "this part";
}

export interface ArtifactAskProps {
  record: PageSummary;
  /** Where the request goes, in words: "Bakery's chat", "KOS". */
  chatName: string;
  picking: boolean;
  onPicking: (on: boolean) => void;
  picked?: Picked;
  onClear: () => void;
  /** Go to the chat the request went to. */
  onOpenChat: () => void;
  /** Show what KOS changed: the part picked, or the first part the version names. */
  onView: (picked: Picked | undefined, parts: string[]) => void;
  /** The newest version, read again after an Undo. */
  onReload: () => void;
  ref?: Ref<AskHandle>;
}

export function ArtifactAsk({ record, chatName, picking, onPicking, picked, onClear, onOpenChat, onView, onReload, ref }: ArtifactAskProps): ReactElement {
  const [words, setWords] = useState("");
  const [said, setSaid] = useState<Said>();
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, words, 6);
  // An ask sent, until the owner undoes what it did: KOS's versions meanwhile are its answer. And the part it named, for View.
  const asked = useRef(false);
  const undoing = useRef(false);
  const sentFrom = useRef<Picked | undefined>(undefined);

  useImperativeHandle(
    ref,
    () => ({
      heard: (event) => {
        // The owner's own Undo, said here as it is made.
        if (undoing.current && event.by?.kind === "restore") {
          undoing.current = false;
          return true;
        }
        if (!asked.current || event.by?.kind !== "kos") return false;
        // KOS's versions while the ask runs, and after it, add up to one change, undone together: back to the one before the first.
        setSaid((was) => ({ state: "changed", parts: [...new Set([...(was?.state === "changed" ? was.parts : []), ...event.parts])], askedOn: was?.state === "changed" ? was.askedOn : event.version - 1, at: event.at }));
        return true;
      },
      focus: () => box.current?.focus(),
    }),
    [],
  );

  const send = (): void => {
    const text = words.trim();
    if (!text || said?.state === "working") return;
    sentFrom.current = picked;
    setWords("");
    onPicking(false);
    setSaid({ state: "working", chat: chatName, ...(picked?.place ? { label: picked.place.label } : {}) });
    asked.current = true;
    api.askArtifact(record.id, text, picked?.anchor ?? null).then(
      // A change heard while the turn ran is already said; otherwise what KOS answered.
      (res) => setSaid((was) => (was?.state === "changed" ? was : { state: "replied", text: res.reply.trim().slice(0, REPLY_MAX) || "KOS answered in the chat." })),
      (err: unknown) => {
        asked.current = false;
        setSaid({ state: "failed", text: `Not sent: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
  };

  const undo = (): void => {
    if (said?.state !== "changed") return;
    const { askedOn, at } = said;
    undoing.current = true;
    api.pageRollback(record.id, askedOn, at).then(
      () => {
        asked.current = false;
        setSaid({ state: "undone", version: askedOn });
        onReload();
      },
      (err: unknown) => {
        undoing.current = false;
        setSaid({ state: "failed", text: `Not undone: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
  };
  const dismiss = (): void => {
    if (said?.state !== "working") asked.current = false;
    setSaid(undefined);
  };

  const about = aboutWords(record.artifactKind, picked);
  return (
    <div className="artifact-ask" role="region" aria-label="Ask KOS">
      {said && (
        <div className={`artifact-ask-said is-${said.state}`} role="status" aria-live="polite">
          {said.state === "working" && (
            <span className="artifact-ask-said-words">
              Sent to {said.chat}{said.label ? `, about ${said.label}` : ""}. KOS is working on it.
            </span>
          )}
          {said.state === "changed" && <span className="artifact-ask-said-words">KOS changed {said.parts.length ? said.parts.join(", ") : "it"}</span>}
          {said.state === "replied" && <span className="artifact-ask-said-words artifact-ask-reply">{said.text}</span>}
          {said.state === "undone" && <span className="artifact-ask-said-words">Put back as it was at version {said.version}.</span>}
          {said.state === "failed" && <span className="artifact-ask-said-words">{said.text}</span>}
          <span className="artifact-ask-said-acts">
            {said.state === "changed" && (
              <>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => onView(sentFrom.current, said.parts)}>
                  View
                </button>
                <button type="button" className="btn btn--sm" onClick={undo}>
                  Undo
                </button>
              </>
            )}
            {(said.state === "working" || said.state === "replied") && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenChat}>
                Open chat
              </button>
            )}
            {said.state !== "working" && (
              <button type="button" className="icon-btn artifact-ask-dismiss" aria-label="Dismiss" onClick={dismiss}>
                <CloseIcon size={12} title="" />
              </button>
            )}
          </span>
        </div>
      )}
      <form
        className="artifact-ask-box"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {picked && (
          <div className="artifact-ask-picked">
            <span className="artifact-ask-chip" title={picked.place && !picked.place.present ? "No longer in the artifact" : undefined}>
              <span className="artifact-ask-chip-words">{picked.place?.label ?? "The part picked"}</span>
              <button type="button" className="artifact-ask-chip-x" aria-label="Clear the part picked" onClick={onClear}>
                <CloseIcon size={11} title="" />
              </button>
            </span>
          </div>
        )}
        <div className="artifact-ask-row">
          <button
            type="button"
            className={`icon-btn artifact-ask-pick${picking ? " is-on" : ""}`}
            aria-pressed={picking}
            aria-label={picking ? "Stop selecting" : "Select a part for KOS"}
            title={picking ? "Stop selecting (Esc)" : "Select a part for KOS"}
            onClick={() => onPicking(!picking)}
          >
            <PickIcon size={16} />
          </button>
          <textarea
            ref={box}
            className="artifact-ask-input"
            rows={1}
            value={words}
            aria-label="Ask KOS"
            placeholder={picking ? "Press a part of the page to select it" : `Ask KOS about ${about}, or to change it`}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              } else if (e.key === "Escape" && picking) onPicking(false);
            }}
          />
          <button type="submit" className="send" aria-label="Ask KOS" title="Ask KOS (Enter)" disabled={!words.trim() || said?.state === "working"}>
            <SendIcon />
          </button>
        </div>
      </form>
    </div>
  );
}
