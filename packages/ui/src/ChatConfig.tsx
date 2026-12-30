import { announce, ASK_SETTLE_MS, Chips, PaneSection, Pill, SettingRow, SheetFoot, Switch, toast } from "@kos/kit";
import { AUTO_SESSIONS, AUTO_SPANS, errorWords, MODE_WORDS, slugWords, type ChatModeName, type ChatSetBy, type ChatSettings } from "@kos/shared";
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";

import { api, ChatSettingsError, type Conversation } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { changedParts, changeOf, changeWords, draftOf, elsewhereWords, heldWords, modeWords, offDefault, PART_WORDS, rebase, resetParts, settled, widenings, type ConfigDraft, type ConfigPart, type DraftMode, type DraftSpan } from "./chatdraft.js";
import { ModelFields, modelWords, pickChangeWords, useModelsRead } from "./ChatConfigModel.js";
import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
import { MODELS_HREF } from "./chatmodel.js";
import { hrefFor } from "./routes.js";
import { familiesOf, scopeAdds, scopeWords, ToolPicker, useTools } from "./ToolPicker.js";
import { useHoldsPage } from "./holdspage.js";
import { goTo } from "./navhistory.js";

/**
 * A chat's Configure sheet: its name, what answers it, its mode, its brief
 * and the tools it may reach, each a section whose head says what is in
 * force and puts it back on its default. One draft, one Save, one write:
 * nothing is sent until Save is pressed, and then only what changed, as one
 * change the host makes whole or not at all over the version the draft was
 * made over. The foot says what a save will change and names each thing
 * that lets the chat do more; then the button reads Allow and save, and only
 * a press on it saves (Enter in a field saves a draft that widens nothing).
 *
 * Written elsewhere meanwhile (a chip in the composer, another window), the
 * chat's settings come in under the draft: what was not touched here follows
 * them, what was stays, and the foot says so. A save made over settings that
 * have since changed is refused whole and treated the same way, the summary
 * and the button worked out again, for another press.
 *
 * A changed draft is asked about before it is left, by the ×, Escape, Back,
 * Cancel or another chat being opened, and a finger's pull does not shut
 * it. While a save is on its way the sheet stays, its fields held.
 *
 * The same sheet for every kind of chat. The name is read-only where the
 * host says the thread cannot be renamed (`renamable`), and the brief or
 * the tools where the host sets them itself (`setBy`: a blob's file, KOS's
 * own brief, a guest room's home, a schedule's job): shown as they are, held, with the way to
 * where a change to them holds, when there is one. The name is also
 * the page bar's Rename, and the model and mode the composer's chips, which
 * set theirs at once; here they wait for Save with the rest.
 */

const FORM_ID = "chat-config-form";

/** What a section's head says where the host sets it, by who does. */
const SET_BY_WORDS: Readonly<Record<ChatSetBy["by"], string>> = { blob: "Set by its blob", kos: "KOS's own", room: "Set by its room", schedule: "Set by its schedule" };

/** How long the summary rests before it is said: a name being typed is said once, not a letter at a time. */
const SAY_AFTER_MS = 700;

/** The spans a draft may pick, and the time Auto already has, kept until another is picked. */
function spanOptions(mode: Extract<DraftMode, { mode: "auto" }>, now: number): (readonly [DraftSpan, string])[] {
  const spans = AUTO_SPANS.map((s) => [s.id, s.short] as const);
  return mode.span === "kept" ? [["kept", modeWords(mode, now).replace("Auto · ", "")] as const, ...spans] : spans;
}

function wordsIn(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
}

/** A section's head, at its right: what is in force, and Reset while that is not the default. */
function Now({ value, onReset, what }: { value: ReactNode; onReset?: (() => void) | undefined; what: string }): ReactElement {
  return (
    <span className="chatcfg-now">
      <span className="chatcfg-now-value">{value}</span>
      {onReset && (
        <button type="button" className="btn btn--ghost btn--sm" aria-label={`Reset ${what}`} onClick={onReset}>
          Reset
        </button>
      )}
    </span>
  );
}

interface Edit {
  /** The chat as the draft was made over it, and the version that was. */
  base: ConfigDraft;
  version: number;
  draft: ConfigDraft;
}

export interface ChatConfigProps {
  open: boolean;
  conversation: Conversation;
  /** Whether its chat is still the one the page shows; another opened under it, a changed draft is asked about and a clean sheet shuts. */
  current?: boolean;
  /** Opens the editor of the blob that sets this chat's brief and tools; without it the blob's page is opened. */
  onEditBlob?: ((blob: string) => void) | undefined;
  /** Something was written, here or (found on a refused save) elsewhere: the page reads its chats again. */
  onSaved: () => void;
  onClose: () => void;
}

export function ChatConfig({ open, conversation, current = true, onEditBlob, onSaved, onClose }: ChatConfigProps): ReactElement {
  const now = Date.now();
  /** Set once something is changed; with nothing changed the sheet shows the chat as it is. */
  const [edit, setEdit] = useState<Edit | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What changed elsewhere under the draft, said until the next change here. */
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  /** When the draft was last put over newer settings: a press landing just after was aimed at the button as it read before, and does not count. */
  const rebasedAt = useRef(0);
  /** The edit as it is now, for a save's answer and a read that arrive after the render that started them. */
  const latestEdit = useRef<Edit | null>(null);
  /** What the owner was on the way to when asked about a changed draft: shutting the sheet, or a page. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  /** Off for a moment after a Back that shut nothing, so the sheet takes a new entry for the next one. */
  const [backArmed, setBackArmed] = useState(true);
  const tools = useTools(open);
  const models = useModelsRead(open);
  const nameError = useId();
  const shown = draftOf(conversation, now);
  const shownVersion = conversation.settingsVersion ?? 0;
  latestEdit.current = edit;
  // Time Auto was keeping that has run out is Ask on both sides, so it is no change of the owner's.
  const base = settled(edit?.base ?? shown, now);
  const version = edit?.version ?? shownVersion;
  const draft = settled(edit?.draft ?? shown, now);
  const changed = changedParts(base, draft);
  const dirty = changed.length > 0;
  const families = familiesOf(tools.tools ?? []);
  const say = { tools: (allow: string[] | null) => scopeWords(allow, families), adds: (was: string[] | null, next: string[] | null) => scopeAdds(was, next, families), model: (pick: ConfigDraft["model"]) => pickChangeWords(models, pick) };
  const held = heldWords(draft);
  const allows = widenings(base, draft, say, now).length > 0;
  const setBy = conversation.setBy;
  /** Whether the host sets this part itself, so it is shown held: a change to it here would not hold. */
  const heldPart = (part: "brief" | "tools"): boolean => setBy?.parts.includes(part) === true;
  /** The parts that are this chat's own to set. */
  const own = (part: ConfigPart): boolean => !((part === "brief" || part === "tools") && heldPart(part));
  const off = offDefault(draft).filter(own);
  const summary = dirty ? changeWords(base, draft, say, now) : "";
  const label = saving ? "Saving…" : allows ? "Allow and save" : "Save";
  const renamable = conversation.renamable !== false;
  const blob = setBy?.blob;
  const home = setBy?.home;
  const schedule = setBy?.schedule;
  /** Where a held part is really set, when there is such a place: the blob's editor, the room's home chat, the schedule's own sheet. Asked about a changed draft first. */
  const whereSet =
    blob || home || schedule ? (
      <button
        type="button"
        className="link chatcfg-link"
        onClick={() =>
          void leave(() => {
            shut();
            if (blob && onEditBlob) onEditBlob(blob);
            else goTo(blob ? hrefFor({ name: "blobs", blob }) : schedule ? hrefFor({ name: "crons", job: schedule }) : hrefFor({ name: "chats", id: home! }));
          })
        }
      >
        {blob ? `Edit ${slugWords(blob)}` : schedule ? "Its schedule" : "Its home chat"}
      </button>
    ) : null;

  /** The draft put over the settings as they are now, and what changed elsewhere said; `refused`, a save was just turned away as stale. */
  const takeIn = (fresh: ConfigDraft, freshVersion: number, refused = false): void => {
    const e = latestEdit.current;
    if (!e) return;
    // A refused save is said, and the next press held a moment, whatever else: the read that brought its settings may have been taken in already.
    if (refused) rebasedAt.current = Date.now();
    // Older than what the draft is over: a read that was on its way. The same count with other settings is taken in too:
    // the count is the host's word that nothing was written, not this sheet's reason to show what is no longer so.
    const differs = changedParts(e.base, fresh).length > 0;
    if (freshVersion < e.version || (freshVersion === e.version && !differs)) {
      if (refused) setElsewhere("Not saved. Written elsewhere meanwhile.");
      return;
    }
    const next = rebase(e.base, e.draft, fresh);
    const kept = changedParts(fresh, next.draft).length > 0;
    if (refused) setElsewhere(`Not saved. ${differs ? elsewhereWords(next.elsewhere, kept) : "Written elsewhere meanwhile."}`);
    else if (differs) setElsewhere(elsewhereWords(next.elsewhere, kept));
    if (differs) rebasedAt.current = Date.now();
    setEdit({ base: fresh, version: freshVersion, draft: next.draft });
  };
  // The chat was written elsewhere (a mode set in the composer, a rename on another surface): what was not touched here follows it.
  const fresh = JSON.stringify(shown);
  useEffect(() => {
    takeIn(shown, shownVersion);
    // `shown` by its value: a new object every render.
  }, [fresh, shownVersion]);

  const change = (next: Partial<ConfigDraft>): void => {
    if (saving) return;
    setError(null);
    setElsewhere(null);
    setEdit({ base, version, draft: { ...draft, ...next } });
  };
  const shut = (): void => {
    setEdit(null);
    setError(null);
    setElsewhere(null);
    setLeaving(null);
    onClose();
  };
  /** On the way out: a changed draft is asked about first, and a save on its way is waited for. */
  const leave = (then: () => void): boolean => {
    if (saving) return false;
    if (dirty) setLeaving(() => then);
    else then();
    return true;
  };
  /** Told to discard: where it goes next asks nothing more. */
  const told = useRef(false);
  useHoldsPage(open, (go) => {
    if (told.current || (!dirty && !saving)) return false;
    leave(() => {
      shut();
      go();
    });
    return true;
  });
  const latestLeave = useRef(leave);
  latestLeave.current = leave;
  // Back shuts one layer: the question first, then the sheet (which asks, changed). One that shut nothing gives Back its entry again.
  useBackCloses(open && leaving === null && backArmed, () => {
    if (latestLeave.current(shut)) return;
    setBackArmed(false);
    setTimeout(() => setBackArmed(true), 0);
  });
  useBackCloses(leaving !== null, () => setLeaving(null));
  // Another chat opened under the sheet, by whatever route: a clean sheet goes with its chat, a changed one asks.
  const wasCurrent = useRef(current);
  useEffect(() => {
    if (wasCurrent.current && !current && open) latestLeave.current(shut);
    wasCurrent.current = current;
  }, [current, open]);

  // Said once it rests: what a save will change and whether it must be allowed, as the button and the line beside it now read.
  const spoken = summary && !saving ? `${label}: ${summary}` : "";
  useEffect(() => {
    if (!spoken) return undefined;
    const timer = setTimeout(() => announce(spoken), SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [spoken]);
  useEffect(() => {
    if (elsewhere) announce(elsewhere);
  }, [elsewhere]);

  const save = async (): Promise<void> => {
    if (!dirty || saving || held) return;
    setSaving(true);
    setError(null);
    try {
      await api.changeChatSettings(conversation.id, version, changeOf(base, draft, Date.now()));
      onSaved();
      toast.success(`Saved ${draft.title.trim()}`, { description: summary });
      shut();
    } catch (err) {
      const refusal = err instanceof ChatSettingsError ? err.refusal : null;
      if (refusal?.reason === "stale" && refusal.settings) {
        // Nothing was written. The draft goes over the settings as they are, the summary and the button with it, for another press.
        const there: ChatSettings = refusal.settings;
        takeIn(draftOf(there, Date.now()), there.version, true);
        onSaved();
      } else {
        const why = errorWords(err instanceof Error ? err.message : String(err));
        setError(`Nothing was saved. ${refusal?.part ? `${PART_WORDS[refusal.part]}: ` : ""}${why}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const reset = (part: Exclude<ConfigPart, "title">): (() => void) | undefined => (off.includes(part) && !saving ? () => change(resetParts(draft, part)) : undefined);
  const mark = (part: ConfigPart): ReactNode => (changed.includes(part) ? <Pill tone="accent">Changed</Pill> : null);
  const mode = draft.mode;

  return (
    <>
      <Drawer
        open={open}
        title="Configure"
        className="chatcfg-drawer"
        backCloses={false}
        onClose={() => void leave(shut)}
        footer={
          <div className="chatcfg-foot">
            {elsewhere && (
              <p className="chatcfg-elsewhere" role="status">
                {elsewhere}
              </p>
            )}
            {error && (
              <p className="field-error chatcfg-error" role="alert">
                {error}
              </p>
            )}
            <SheetFoot
              {...(summary ? { note: summary } : {})}
              onCancel={() => void leave(shut)}
              cancelLabel={dirty ? "Cancel" : "Close"}
              primary={
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!dirty || saving || held !== undefined}
                  {...(held ? { "aria-describedby": nameError } : {})}
                  onClick={() => {
                    // A press as the settings changed under it was aimed at the button as it read before.
                    if (Date.now() - rebasedAt.current >= ASK_SETTLE_MS) void save();
                  }}
                >
                  {label}
                </button>
              }
            />
          </div>
        }
      >
        <form
          id={FORM_ID}
          className="chatcfg"
          {...(dirty ? { "data-changed": "" } : {})}
          onSubmit={(e) => {
            e.preventDefault();
            // Enter in a field saves a plain change; one that lets the chat do more is saved by a press on Allow and save alone.
            if (!allows) void save();
          }}
        >
          <fieldset className="chatcfg-fields" disabled={saving}>
            <PaneSection label="Name" action={renamable ? mark("title") : <Now what="the name" value="Fixed" />}>
              <input
                className="kos-input"
                aria-label="Name"
                value={draft.title}
                maxLength={200}
                readOnly={!renamable}
                aria-invalid={held !== undefined}
                {...(held ? { "aria-describedby": nameError } : {})}
                onChange={(e) => change({ title: e.target.value })}
              />
              {held && (
                <p className="field-error" id={nameError}>
                  {held}
                </p>
              )}
            </PaneSection>

            <PaneSection
              label="Model"
              action={
                <>
                  {mark("model")}
                  <Now what="the model" value={modelWords(models, draft.model)} onReset={reset("model")} />
                </>
              }
            >
              <ModelFields
                read={models}
                pick={draft.model}
                onChange={(model) => change({ model })}
                onSettings={() =>
                  void leave(() => {
                    shut();
                    goTo(MODELS_HREF);
                  })
                }
              />
            </PaneSection>

            <PaneSection
              label="Mode"
              action={
                <>
                  {mark("mode")}
                  <Now what="the mode" value={modeWords(mode, now)} onReset={reset("mode")} />
                </>
              }
            >
              <Chips<ChatModeName>
                label="Mode"
                options={[
                  ["ask", MODE_WORDS.ask.label],
                  ["auto", MODE_WORDS.auto.label],
                ]}
                selected={mode.mode}
                onChoose={(m) => change({ mode: m === "ask" ? { mode: "ask" } : mode.mode === "auto" ? mode : { mode: "auto", span: "off", sessions: false } })}
              />
              {mode.mode === "auto" && (
                <>
                  <p className="hint chatcfg-hint">{MODE_WORDS.auto.short}</p>
                  <Chips<DraftSpan> label="How long Auto lasts" options={spanOptions(mode, now)} selected={mode.span} onChoose={(span) => change({ mode: { mode: "auto", span, sessions: mode.sessions, ...(span === "kept" && mode.until !== undefined ? { until: mode.until } : {}) } })} />
                  <SettingRow label={<span title={AUTO_SESSIONS.hint}>{AUTO_SESSIONS.label}</span>} field={AUTO_SESSIONS.label}>
                    <Switch label={AUTO_SESSIONS.label} on={mode.sessions} onChange={(sessions) => change({ mode: { ...mode, sessions } })} />
                  </SettingRow>
                </>
              )}
            </PaneSection>

            <PaneSection
              label="Brief"
              action={
                <>
                  {mark("brief")}
                  <Now what="the brief" value={setBy && heldPart("brief") ? SET_BY_WORDS[setBy.by] : wordsIn(draft.brief) ? `${wordsIn(draft.brief)} words` : "None"} onReset={heldPart("brief") ? undefined : reset("brief")} />
                </>
              }
            >
              <textarea className="kos-input chatcfg-brief" aria-label="Brief" rows={5} value={draft.brief} readOnly={heldPart("brief")} placeholder="Standing instructions for this chat" onChange={(e) => change({ brief: e.target.value })} />
              {heldPart("brief") && whereSet}
            </PaneSection>

            <PaneSection
              label="Tools"
              action={
                <>
                  {mark("tools")}
                  <Now what="the tools" value={setBy && heldPart("tools") ? SET_BY_WORDS[setBy.by] : tools.tools ? scopeWords(draft.tools, families) : ""} onReset={heldPart("tools") ? undefined : reset("tools")} />
                </>
              }
            >
              {/* Shown as they are, and held, where the host sets them: a blob's are switched in its own form, a room's in its home. */}
              <fieldset className="chatcfg-fields" disabled={heldPart("tools")}>
                <ToolPicker read={tools} allow={draft.tools} onChange={(allow) => change({ tools: allow })} />
              </fieldset>
              {heldPart("tools") && whereSet}
            </PaneSection>

            <PaneSection label="Defaults">
              <div className="chatcfg-defaults">
                <span className="chatcfg-defaults-words">{off.length ? `Set here: ${off.map((p) => PART_WORDS[p]).join(", ")}` : "All defaults"}</span>
                <button type="button" className="btn btn--sm" disabled={off.length === 0} onClick={() => change({ ...resetParts(draft), ...(heldPart("brief") ? { brief: draft.brief } : {}), ...(heldPart("tools") ? { tools: draft.tools } : {}) })}>
                  Reset all
                </button>
              </div>
            </PaneSection>
          </fieldset>
        </form>
      </Drawer>

      <Modal
        open={leaving !== null}
        title="Discard changes?"
        size="sm"
        onClose={() => setLeaving(null)}
        footer={
          <SheetFoot
            onCancel={() => setLeaving(null)}
            cancelLabel="Keep editing"
            primary={
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  told.current = true;
                  leaving?.();
                  told.current = false;
                }}
              >
                Discard changes
              </button>
            }
          />
        }
      >
        <p className="chatcfg-leave">{summary}</p>
      </Modal>
    </>
  );
}
