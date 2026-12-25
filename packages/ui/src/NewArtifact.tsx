import { Explain, Face, Field, NavIcon, SheetFoot } from "@kos/kit";
import type { ArtifactKind } from "@kos/shared";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";

import { api, type Project } from "./api.js";
import { chatIdOf, KIND_WORD, type ArtifactOwner } from "./artifactowner.js";
import { Modal } from "./Modal.js";
import { ProjectMark } from "./ProjectMark.js";
import { Select, type SelectOption } from "./Select.js";
import { isCoarse } from "./touch.js";

const FORM = "new-artifact-form";

/**
 * New artifact: what kind it is, who owns it, and a sentence for KOS. The
 * request goes to the owner's own chat (the project's, the blob's thread, or
 * KOS at the root for the workspace), as Edit with KOS does, and the owner is
 * taken there to watch it being made.
 */

/** The kinds, in the order the owner most often asks for them, each with what it is for and a sentence to start from. */
const KINDS: readonly { kind: ArtifactKind; about: string; example: string }[] = [
  { kind: "doc", about: "A report, plan, memo or guide", example: "A one-page plan for the spring garden, with what it costs" },
  { kind: "deck", about: "Slides to present, 16:9", example: "Ten slides on how the quarter went, for Monday's review" },
  { kind: "sheet", about: "A spreadsheet with totals and charts", example: "A monthly budget with totals by category" },
  { kind: "page", about: "An app, dashboard or tool", example: "A habit tracker I can tick off each day" },
];

/** The owner picker's value for the workspace; a project is its slug, a blob `blob:<name>`. */
const WORKSPACE = "@workspace";
const BLOB = "blob:";

/**
 * How long the dialog waits on the send before handing over. The answer to a
 * message comes when its turn ends, minutes away; a request that is refused
 * or cannot be sent fails at once, and that is the failure the dialog keeps
 * the owner's words for. Past this the turn is running, and its chat, where
 * the owner is taken, shows it as it goes; a send that fails later still is
 * said quietly by the dashboard (onAskFailed), as is one after the dialog went.
 */
export const HANDOFF_MS = 1500;

const ownerOfValue = (value: string): ArtifactOwner => (value === WORKSPACE ? null : value.startsWith(BLOB) ? { blob: value.slice(BLOB.length) } : { project: value });

/** What the owner's chat is asked: the owner's words, then the kind, where it goes, and how to finish. */
export function newRequest(kind: ArtifactKind, words: string, owner: ArtifactOwner): string {
  const word = KIND_WORD[kind].toLowerCase();
  const where = !owner ? ", leaving project out so it is a workspace artifact" : "project" in owner ? ` for @project:${owner.project}` : ", leaving project out so it is your own";
  return `${words.trim()}\n\nWrite it as a ${word}: read artifacts.guide for a ${word}, write it with artifacts.write${where}, and check it once with artifacts.check.`;
}

export interface NewArtifactProps {
  open: boolean;
  projects: Project[];
  onClose: () => void;
  /** The request was handed over: go to the chat that is making it. */
  onAsked: (owner: ArtifactOwner) => void;
  /** The send failed where the dialog cannot say so: after it handed over, or after it went. */
  onAskFailed?: (owner: ArtifactOwner, message: string) => void;
}

export function NewArtifactDialog({ open, projects, onClose, onAsked, onAskFailed }: NewArtifactProps): ReactElement {
  const [kind, setKind] = useState<ArtifactKind>("doc");
  const [owner, setOwner] = useState(WORKSPACE);
  const [words, setWords] = useState("");
  const [blobs, setBlobs] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const tiles = useRef<HTMLDivElement>(null);
  const ids = useId();
  // Whether the dialog is still on the page: a send that ends after it went (the owner left) moves nobody anywhere.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The living blobs, read as it opens: one made since the page loaded is offered too.
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void api
      .agents()
      .then((got) => !stale && setBlobs(got.agents.map((a) => a.name).sort((a, b) => a.localeCompare(b))))
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [open]);

  const owners: SelectOption[] = [
    { value: WORKSPACE, label: "Workspace", icon: <NavIcon name="files" /> },
    // Not Maintenance (a system project): it is where KOS repairs itself, not a place for the owner's work.
    ...projects
      .filter((p) => p.type !== "system")
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ value: p.slug, label: p.name, icon: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> })),
    ...blobs.map((name) => ({ value: `${BLOB}${name}`, label: name, icon: <Face seed={name} size={14} /> })),
  ];
  // One no longer offered (a blob removed, a project gone since) goes back to the workspace, rather than sending to nowhere.
  const offered = owners.map((o) => o.value).join("\n");
  useEffect(() => {
    if (!offered.split("\n").includes(owner)) setOwner(WORKSPACE);
  }, [offered, owner]);
  const ownerName = owners.find((o) => o.value === owner)?.label ?? "Workspace";
  const chosen = KINDS.find((k) => k.kind === kind)!;

  const close = (): void => {
    if (sending) return;
    setWords("");
    setError(undefined);
    onClose();
  };
  const ask = async (): Promise<void> => {
    if (!words.trim() || sending) return;
    const whose = ownerOfValue(owner);
    setSending(true);
    setError(undefined);
    const send = api.message(newRequest(kind, words, whose), chatIdOf(whose));
    // Within the handover, with the dialog still here, it says a failure itself; any other is handed on, so none is lost.
    let handed = false;
    send.catch((err: unknown) => {
      if (handed || !mounted.current) onAskFailed?.(whose, err instanceof Error ? err.message : String(err));
    });
    try {
      await Promise.race([send, new Promise((r) => setTimeout(r, HANDOFF_MS))]);
    } catch (err) {
      if (!mounted.current) return;
      setSending(false);
      setError(`Could not ask KOS: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    handed = true;
    if (!mounted.current) return;
    setSending(false);
    setWords("");
    onClose();
    onAsked(whose);
  };

  // One stop on the tab key; the arrows walk the kinds and choose as they go, as a radio group does.
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    const at = KINDS.findIndex((k) => k.kind === kind);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? KINDS.length - 1 : step ? (at + step + KINDS.length) % KINDS.length : -1;
    const next = KINDS[to];
    if (!next) return;
    e.preventDefault();
    setKind(next.kind);
    tiles.current?.querySelector<HTMLElement>(`[data-kind="${next.kind}"]`)?.focus();
  };

  return (
    <Modal
      open={open}
      title="New artifact"
      onClose={close}
      footer={
        <SheetFoot
          onCancel={close}
          note={owner === WORKSPACE ? "KOS makes it in a chat of its own" : `KOS makes it in ${ownerName}'s chat`}
          primary={
            <button type="submit" form={FORM} className="btn btn--primary" disabled={!words.trim() || sending} aria-busy={sending || undefined}>
              {sending ? "Asking…" : "Ask KOS"}
            </button>
          }
        />
      }
    >
      <form
        id={FORM}
        className="artifact-dialog new-artifact"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <div className="kos-field">
          <span className="kos-field-label" id={`${ids}-kind`}>
            Kind
          </span>
          <div className="new-artifact-kinds" role="radiogroup" aria-labelledby={`${ids}-kind`} ref={tiles} onKeyDown={keys}>
            {KINDS.map((k) => (
              <button
                key={k.kind}
                type="button"
                role="radio"
                data-kind={k.kind}
                aria-checked={k.kind === kind}
                aria-labelledby={`${ids}-${k.kind}`}
                aria-describedby={`${ids}-${k.kind}-about`}
                tabIndex={k.kind === kind ? 0 : -1}
                className={`new-artifact-kind${k.kind === kind ? " is-on" : ""}`}
                onClick={() => setKind(k.kind)}
              >
                <span className="icon-tile" aria-hidden="true">
                  <NavIcon name={k.kind} />
                </span>
                <span className="new-artifact-kind-name" id={`${ids}-${k.kind}`}>
                  {KIND_WORD[k.kind]}
                </span>
                <span className="new-artifact-kind-about" id={`${ids}-${k.kind}-about`}>
                  {k.about}
                </span>
              </button>
            ))}
          </div>
        </div>
        <Field label="Owner">
          <Select className="new-artifact-owner" label="Owner" value={owner} options={owners} onChange={setOwner} />
        </Field>
        <Field label="Describe it" hint={<Explain>In your own words, as you would ask KOS in a chat.</Explain>}>
          <textarea
            className="kos-input"
            rows={3}
            autoFocus={!isCoarse()}
            value={words}
            placeholder={chosen.example}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void ask();
              }
            }}
          />
        </Field>
        {error && (
          <p className="ops-alert ops-alert--err" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
