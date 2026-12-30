import React, { useReducer, useRef, useState, type ReactElement } from "react";

import type { Attachment } from "./api.js";
import { MAX_ATTACHMENTS } from "./AttachmentStrip.js";

/**
 * Attaching files to a message: a button, a drop target, and a row of chips.
 *
 * Files are read here rather than uploaded, because the model needs the bytes
 * and the workspace is not reachable from a provider. An image shows its own
 * thumbnail so it is obvious which picture is about to be sent.
 */

export function readFile(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result);
      // A data URI is "data:<type>;base64,<payload>"; only the payload travels.
      const comma = result.indexOf(",");
      resolve({
        name: file.name,
        mediaType: file.type,
        data: comma >= 0 ? result.slice(comma + 1) : result,
      });
    };
    reader.readAsDataURL(file);
  });
}

/** The files in each chat's box, by chat. */
export type ChatFiles = Map<string, Attachment[]>;

/** The files in the open chat's box: each chat keeps its own, so one attached here is never sent there. `all` outlives the page, as the words beside them do. */
export function useAttachments(chat: string, all: ChatFiles): {
  files: Attachment[];
  /** Once what was being read into this box is in it. */
  ready: () => Promise<unknown>;
  add: (list: FileList | null) => Promise<void>;
  remove: (index: number) => void;
  clear: () => void;
  /** These, in place of what is there. */
  put: (files: Attachment[], to?: string) => void;
  /** Put back what a send that failed carried, in the chat it was for, unless something new is in its box by then. */
  restore: (sent: Attachment[], to?: string) => void;
  /** Take those out again: KOS had them after all. */
  withdraw: (sent: Attachment[], from: string) => void;
} {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const reads = useRef(new Map<string, Promise<unknown>>());
  const setFiles = (next: (was: Attachment[]) => Attachment[], of = chat): void => {
    all.set(of, next(all.get(of) ?? []));
    draw();
  };
  return {
    files: all.get(chat) ?? [],
    ready: () => reads.current.get(chat) ?? Promise.resolve(),
    add: async (list) => {
      if (!list?.length) return;
      const reading = Promise.all(Array.from(list).map(readFile));
      reads.current.set(chat, Promise.allSettled([reads.current.get(chat), reading]));
      const read = await reading;
      // Past ten it is a folder, not an attachment, and every one of them is
      // inlined into the prompt.
      setFiles((f) => [...f, ...read].slice(0, MAX_ATTACHMENTS));
    },
    remove: (index) => setFiles((f) => f.filter((_, i) => i !== index)),
    clear: () => setFiles(() => []),
    put: (files, to) => setFiles(() => files, to),
    restore: (sent, to) => setFiles((f) => (f.length ? f : sent), to),
    withdraw: (sent, from) => setFiles((f) => f.filter((file) => !sent.includes(file)), from),
  };
}

/** The file chooser the message box's plus opens: `field` is drawn, unseen, beside it. */
export function useFilePicker(onAdd: (list: FileList | null) => void): { pick: () => void; field: ReactElement } {
  const input = useRef<HTMLInputElement>(null);
  return {
    pick: () => input.current?.click(),
    field: (
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onAdd(e.target.files);
          // Cleared so picking the same file twice still fires a change.
          e.target.value = "";
        }}
      />
    ),
  };
}

/** Drop anywhere on the composer, which is where a file is aimed. */
export function useDropZone(onAdd: (list: FileList | null) => void): {
  over: boolean;
  handlers: {
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: React.DragEvent) => void;
  };
} {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e) => {
        // A row being moved within the page is not a file arriving from
        // outside it; that drag is someone else's to take.
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        setOver(false);
        onAdd(e.dataTransfer.files);
      },
    },
  };
}
