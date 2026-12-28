import { useMemo, useReducer, useRef, useState } from "react";

import type { Draft, HeardBox } from "./heardbox.js";

/**
 * A message of the owner's being edited in a chat's box: its words stand
 * where the draft did, which is kept and given back once they are sent or
 * put aside. What is under the edit (`under`) takes whatever comes back
 * meanwhile, so nothing is ever mixed into it.
 */

export interface Edit<T> {
  /** The message, as its surface names it. */
  of: T;
  /** What the box held. */
  kept: Draft;
}

/** An edit as it left the box. */
export interface Edited<T> {
  of: T;
  draft: Draft;
}

export interface Editing<T> {
  /** Of the chat shown. */
  now: Edit<T> | undefined;
  /** Puts a message in a chat's box. One edited there already is to be stopped first. */
  start: (chat: string, of: T, words: Draft) => void;
  /** Ends it, and gives the draft back: what the edit had come to, if there was one. */
  stop: (chat?: string) => Edited<T> | undefined;
  /** One that was sent and refused, in the box again as an edit: whether it is. Not over a box the owner has touched since, nor with nothing in it. */
  again: (chat: string, was: Edited<T>) => boolean;
  /** The boxes, the draft under an edit in the place of its own: what words are given back into. */
  under: HeardBox;
}

export function useEditing<T>(box: HeardBox, held?: Map<string, Edit<T>>): Editing<T> {
  const [edits] = useState(() => held ?? new Map<string, Edit<T>>());
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const at = useRef(box);
  at.current = box;
  /** What each box was given back as its edit went. */
  const left = useRef(new Map<string, string>());
  const ways = useMemo(() => {
    const of = (chat?: string): string => chat || at.current.chat;
    const put = (next: Draft, chat: string): void => at.current.put({ ...next, phrases: at.current.now(chat).phrases }, chat);
    const under: Pick<HeardBox, "now" | "put"> = {
      now: (chat) => {
        const edit = edits.get(of(chat));
        return edit ? { ...edit.kept, phrases: at.current.now(chat).phrases } : at.current.now(chat);
      },
      put: (next, chat) => {
        const edit = edits.get(of(chat));
        if (!edit) return at.current.put(next, chat);
        edits.set(of(chat), { ...edit, kept: next });
        draw();
      },
    };
    const open = (chat: string, message: T, draft: Draft): void => {
      edits.set(chat, { of: message, kept: at.current.now(chat) });
      put(draft, chat);
      draw();
    };
    return {
      start: open,
      stop: (chat?: string) => {
        const edit = edits.get(of(chat));
        if (!edit) return undefined;
        const draft = at.current.now(chat);
        edits.delete(of(chat));
        put(edit.kept, of(chat));
        left.current.set(of(chat), edit.kept.text);
        draw();
        return { of: edit.of, draft };
      },
      again: (chat: string, was: Edited<T>) => {
        if (!was.draft.text.trim() || edits.has(chat) || at.current.now(chat).text !== (left.current.get(chat) ?? "")) return false;
        open(chat, was.of, was.draft);
        return true;
      },
      under,
    };
  }, [edits]);
  return { ...ways, now: edits.get(box.chat), under: { ...box, draft: ways.under.now(box.chat), now: ways.under.now, put: ways.under.put } };
}
