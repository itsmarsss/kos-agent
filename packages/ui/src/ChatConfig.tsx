import { announce, Chips, PaneSection, Pill, SettingRow, SheetFoot, Switch, toast } from "@kos/kit";
import { AUTO_SESSIONS, AUTO_SPANS, errorWords, MODE_WORDS, type ChatModeName } from "@kos/shared";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { api, type Conversation } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { changedParts, changeWords, draftOf, heldWords, modeWords, offDefault, PART_WORDS, rebase, resetParts, saveConfig, widens, type ConfigDraft, type ConfigPart, type ConfigWrites, type DraftMode, type DraftSpan } from "./chatdraft.js";
import { ModelFields, modelWords, useModelsRead } from "./ChatConfigModel.js";
import { Drawer } from "./Drawer.js";
import { Modal } from "./Modal.js";
import { MODELS_HREF } from "./ModelPicker.js";
import { familiesOf, scopeWords, ToolPicker, useTools } from "./ToolPicker.js";

/**
 * A chat's Configure sheet: its name, what answers it, its mode, its brief
 * and the tools it may reach, each a section whose head says what is in
 * force and puts it back on its default. One draft, one Save: nothing is
 * written until it is pressed, its foot says what it will change, and it
 * reads Allow and save when the change lets the chat do more. A draft that
 * has changed is asked about before it is left, by the ×, Escape, Back or
 * Cancel, and a finger's pull does not shut it.
 *
 * The same sheet for every kind of chat: a chat, a project's, a blob's
 * thread. The name is also the page bar's Rename, and the model and mode
 * the composer's chips, which set theirs at once; here they wait for Save
 * with the rest. In KOS's own chat the name and the brief are KOS's: shown,
 * read-only, with nothing to reset, as the page bar offers no Rename there.
 */

const FORM_ID = "chat-config-form";

/** What a locked section's head says in place of a value to reset. */
const KOS_OWN = "KOS's own";

const WRITES: ConfigWrites = { rename: api.renameConversation, configure: api.configureConversation, setModel: api.setChatModel, setMode: api.setChatMode };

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

export interface ChatConfigProps {
  open: boolean;
  conversation: Conversation;
  /** KOS's own chat (the page's `isKosOwn`): its name and brief are KOS's, shown and not changed here. */
  kosOwn?: boolean;
  /** Something was written: the page reads its chats again. */
  onSaved: () => void;
  onClose: () => void;
}

export function ChatConfig({ open, conversation, kosOwn = false, onSaved, onClose }: ChatConfigProps): ReactElement {
  const now = Date.now();
  /** The chat the draft was made over and the draft, once something is changed; nothing changed, the sheet shows the chat as it is. */
  const [edit, setEdit] = useState<{ base: ConfigDraft; draft: ConfigDraft } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the owner was on the way to when asked about a changed draft: shutting the sheet, or a page. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const tools = useTools(open);
  const models = useModelsRead(open);
  const shown = draftOf(conversation, now);
  const base = edit?.base ?? shown;
  const draft = edit?.draft ?? shown;
  const changed = changedParts(base, draft);
  const dirty = changed.length > 0;
  const families = familiesOf(tools.tools ?? []);
  const say = { tools: (allow: string[] | null) => scopeWords(allow, families), model: (pick: ConfigDraft["model"]) => modelWords(models, pick) };
  const held = heldWords(draft);
  const allows = widens(base, draft);
  // KOS's own brief is no setting of the owner's: not counted as set here, not reset.
  const off = offDefault(draft).filter((p) => !(kosOwn && p === "brief"));

  // The chat changed elsewhere (a mode set in the composer, a rename on another surface): what was not touched here follows it.
  const fresh = JSON.stringify(shown);
  useEffect(() => {
    setEdit((e) => (e ? { base: shown, draft: rebase(e.base, e.draft, shown) } : e));
    // `shown` by its value: a new object every render.
  }, [fresh]);

  const change = (next: Partial<ConfigDraft>): void => {
    setError(null);
    setEdit({ base, draft: { ...draft, ...next } });
  };
  const shut = (): void => {
    setEdit(null);
    setError(null);
    setLeaving(null);
    onClose();
  };
  /** On the way out: a changed draft is asked about first. */
  const leave = (then: () => void): void => {
    if (dirty && !saving) setLeaving(() => then);
    else then();
  };
  const requestClose = (): void => leave(shut);
  const latestClose = useRef(requestClose);
  latestClose.current = requestClose;
  // Back shuts one layer: the question first, then the sheet (which asks, changed).
  useBackCloses(open && leaving === null, () => latestClose.current());
  useBackCloses(leaving !== null, () => setLeaving(null));

  const save = async (): Promise<void> => {
    if (!dirty || saving || held) return;
    setSaving(true);
    setError(null);
    const said = changeWords(base, draft, say, now);
    const { kept, failed } = await saveConfig(WRITES, conversation.id, base, draft, Date.now());
    setSaving(false);
    if (kept !== base) onSaved();
    if (!failed) {
      toast.success(`Saved ${draft.title.trim()}`, { description: said });
      shut();
      return;
    }
    // What was written is the chat's now; the rest stays a draft to save again.
    setEdit({ base: kept, draft });
    const why = errorWords(failed.error instanceof Error ? failed.error.message : String(failed.error));
    const words = `${PART_WORDS[failed.part]} not saved. ${why}`;
    setError(words);
    announce(words, "assertive");
  };

  const reset = (part: Exclude<ConfigPart, "title">): (() => void) | undefined => (off.includes(part) ? () => change(resetParts(draft, part)) : undefined);
  const mark = (part: ConfigPart): ReactNode => (changed.includes(part) ? <Pill tone="accent">Changed</Pill> : null);
  const mode = draft.mode;

  return (
    <>
      <Drawer
        open={open}
        title="Configure"
        className="chatcfg-drawer"
        backCloses={false}
        onClose={requestClose}
        footer={
          <div className="chatcfg-foot">
            {error && (
              <p className="field-error chatcfg-error" role="alert">
                {error}
              </p>
            )}
            <SheetFoot
              {...(held ? { held } : dirty ? { note: changeWords(base, draft, say, now) } : {})}
              onCancel={requestClose}
              cancelLabel={dirty ? "Cancel" : "Close"}
              primary={
                <button type="submit" form={FORM_ID} className="btn btn--primary" disabled={!dirty || saving || held !== undefined}>
                  {saving ? "Saving…" : allows ? "Allow and save" : "Save"}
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
            void save();
          }}
        >
          <PaneSection label="Name" action={kosOwn ? <Now what="the name" value={KOS_OWN} /> : mark("title")}>
            <input className="kos-input" aria-label="Name" value={draft.title} maxLength={200} readOnly={kosOwn} aria-invalid={held !== undefined} onChange={(e) => change({ title: e.target.value })} />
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
            <ModelFields read={models} pick={draft.model} onChange={(model) => change({ model })} onSettings={() => leave(() => { shut(); window.location.hash = MODELS_HREF; })} />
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
            <p className="hint chatcfg-hint">{MODE_WORDS[mode.mode].short}</p>
            {mode.mode === "auto" && (
              <>
                <Chips<DraftSpan> label="How long Auto lasts" options={spanOptions(mode, now)} selected={mode.span} onChoose={(span) => change({ mode: { mode: "auto", span, sessions: mode.sessions, ...(span === "kept" && mode.until !== undefined ? { until: mode.until } : {}) } })} />
                <SettingRow label={AUTO_SESSIONS.label} description="On your Mac or Chrome">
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
                <Now what="the brief" value={kosOwn ? KOS_OWN : wordsIn(draft.brief) ? `${wordsIn(draft.brief)} words` : "None"} onReset={reset("brief")} />
              </>
            }
          >
            <textarea className="kos-input chatcfg-brief" aria-label="Brief" rows={5} value={draft.brief} readOnly={kosOwn} placeholder="Standing instructions for this chat" onChange={(e) => change({ brief: e.target.value })} />
          </PaneSection>

          <PaneSection
            label="Tools"
            action={
              <>
                {mark("tools")}
                <Now what="the tools" value={tools.tools ? scopeWords(draft.tools, families) : ""} onReset={reset("tools")} />
              </>
            }
          >
            <ToolPicker read={tools} allow={draft.tools} onChange={(allow) => change({ tools: allow })} />
          </PaneSection>

          <PaneSection label="Defaults">
            <div className="chatcfg-defaults">
              <span className="chatcfg-defaults-words">{off.length ? `Set here: ${off.map((p) => PART_WORDS[p]).join(", ")}` : "All defaults"}</span>
              <button type="button" className="btn btn--sm" disabled={off.length === 0} onClick={() => change({ ...resetParts(draft), ...(kosOwn ? { brief: draft.brief } : {}) })}>
                Reset all
              </button>
            </div>
          </PaneSection>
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
              <button type="button" className="btn btn--danger" onClick={() => leaving?.()}>
                Discard changes
              </button>
            }
          />
        }
      >
        <p className="chatcfg-leave">{changeWords(base, draft, say, now)}</p>
      </Modal>
    </>
  );
}
