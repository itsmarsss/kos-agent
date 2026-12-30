import { announce, ASK_SETTLE_MS, Chips, toast, ValueRows, type ValueRowSpec } from "@kos/kit";
import { AUTO_SESSIONS, AUTO_SPANS, errorWords, MODE_WORDS, slugWords, type ChatModeName, type ChatSetBy, type ChatSettings } from "@kos/shared";
import { useEffect, useReducer, useRef, useState, type ReactElement } from "react";

import { api, ChatSettingsError, type Conversation } from "./api.js";
import { changedParts, changeOf, changeWords, draftOf, elsewhereWords, heldWords, modeWords, offDefault, PART_WORDS, rebase, resetParts, settled, widenings, type ConfigDraft, type ConfigPart, type DraftMode, type DraftSpan } from "./chatdraft.js";
import { modelRows, pickChangeWords, useModelsRead } from "./ChatConfigModel.js";
import { DraftDrawer, LeaveButton, useOpening, type SheetAction } from "./DraftDrawer.js";
import { MODELS_HREF } from "./chatmodel.js";
import { goTo } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { SwitchLine } from "./secretparts.js";
import { familiesOf, groupsOf, scopeAdds, scopeWords, ToolPicker, useTools } from "./ToolPicker.js";

/**
 * A chat's Configure sheet, as rows (docs/design.md, Rows first): what
 * answers it, its mode, its brief and the tools it may reach. One draft, one
 * Save, one write: nothing is sent until Save is pressed, and then only what
 * changed, as one change the host makes whole or not at all over the version
 * the draft was made over. What lets the chat do more is named beside the
 * button, which then reads Allow and save.
 *
 * Written elsewhere meanwhile (a chip in the composer, another window), the
 * chat's settings come in under the draft: what was not touched here follows
 * them, what was stays, and the sheet says so. A save made over settings
 * that have since changed is refused whole and treated the same way, for
 * another press.
 *
 * The same sheet for every kind of chat. It is renamed from the ⋯ where the
 * host lets it be (`renamable`); the brief or the tools the host sets itself
 * (`setBy`: a blob's file, KOS's own brief, a guest room's home, a
 * schedule's job) are read here, with the way to where they are set. The
 * name is also the page bar's Rename, and the model and mode the composer's
 * chips, which set theirs at once; here they wait for Save with the rest.
 */

/** Who set a part this chat does not set itself. */
const SET_BY_WORDS: Readonly<Record<ChatSetBy["by"], string>> = { blob: "Set by its blob", kos: "KOS's own", room: "Set by its room", schedule: "Set by its schedule" };

/** The spans a draft may pick, and the time Auto already has, kept until another is picked. */
function spanOptions(mode: Extract<DraftMode, { mode: "auto" }>, now: number): (readonly [DraftSpan, string])[] {
  const spans = AUTO_SPANS.map((s) => [s.id, s.short] as const);
  return mode.span === "kept" ? [["kept", modeWords(mode, now).replace("Auto · ", "")] as const, ...spans] : spans;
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
  /** Opens the editor of the blob that sets this chat's brief and tools; without it the blob's page is opened. */
  onEditBlob?: ((blob: string) => void) | undefined;
  /** Something was written, here or (found on a refused save) elsewhere: the page reads its chats again. */
  onSaved: () => void;
  onClose: () => void;
}

export function ChatConfig({ open: wanted, conversation, ...rest }: ChatConfigProps): ReactElement | null {
  const { thing, open, opening } = useOpening(wanted ? conversation : null, wanted ? conversation.id : undefined);
  return thing && <Configure key={opening} open={open} conversation={conversation} {...rest} />;
}

function Configure({ open, conversation, onEditBlob, onSaved, onClose }: ChatConfigProps): ReactElement {
  const now = Date.now();
  /** Set once something is changed; with nothing changed the sheet shows the chat as it is. */
  const [edit, setEdit] = useState<Edit | null>(null);
  const [row, setRow] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [refusal, setRefusal] = useState<{ part?: ConfigPart; words: string } | null>(null);
  /** What changed elsewhere under the draft, said of what is changed here too until the next change here. */
  const [elsewhere, setElsewhere] = useState<readonly ConfigPart[]>([]);
  /** When the draft was last put over newer settings: a press landing just after was aimed at the button as it read before, and does not count. */
  const rebasedAt = useRef(0);
  /** The edit as it is now, for a save's answer and a read that arrive after the render that started them. */
  const latestEdit = useRef<Edit | null>(null);
  latestEdit.current = edit;
  const tools = useTools(open);
  const models = useModelsRead(open);
  const shown = draftOf(conversation, now);
  const shownVersion = conversation.settingsVersion ?? 0;
  // Time Auto was keeping that has run out is Ask on both sides, so it is no change of the owner's.
  const base = settled(edit?.base ?? shown, now);
  const version = edit?.version ?? shownVersion;
  const draft = settled(edit?.draft ?? shown, now);
  const changed = changedParts(base, draft);
  const families = familiesOf(tools.tools ?? []);
  const say = { tools: (allow: string[] | null) => scopeWords(allow, families), adds: (was: string[] | null, next: string[] | null) => scopeAdds(was, next, families), model: (pick: ConfigDraft["model"]) => pickChangeWords(models, pick) };
  const held = heldWords(draft);
  const allows = widenings(base, draft, say, now);
  const { setBy } = conversation;
  /** Whether the host sets this part itself, so it is only read here: a change to it would not hold. */
  const heldPart = (part: ConfigPart): boolean => (part === "brief" || part === "tools") && setBy?.parts.includes(part) === true;
  const off = offDefault(draft).filter((part) => !heldPart(part));
  const { blob, home, schedule } = setBy ?? {};
  /** Where a held part is really set, when there is such a place: the blob's editor, the room's home chat, the schedule's own sheet. */
  const setAt = !blob && !home && !schedule ? null : { label: blob ? `Edit ${slugWords(blob)}` : schedule ? "Its schedule" : "Its home chat", to: () => {
    onClose();
    if (blob && onEditBlob) onEditBlob(blob);
    else goTo(blob ? hrefFor({ name: "blobs", blob }) : schedule ? hrefFor({ name: "crons", job: schedule }) : hrefFor({ name: "chats", id: home! }));
  } };

  /** The draft put over the settings as they are now, and what changed elsewhere said; `refused`, a save was just turned away as stale. */
  const takeIn = (fresh: ConfigDraft, freshVersion: number, refused = false): void => {
    const e = latestEdit.current;
    if (!e) return;
    // Older than what the draft is over: a read that was on its way. The same count with other settings is taken in too:
    // the count is the host's word that nothing was written, not this sheet's reason to show what is no longer so.
    const differs = changedParts(e.base, fresh);
    // A refused save is said, and the next press held a moment, whatever else: the read that brought its settings may have been taken in already.
    if (refused) {
      rebasedAt.current = Date.now();
      setRefusal({ words: `Not saved. ${differs.length > 0 ? elsewhereWords(differs, true) : "Written elsewhere meanwhile."}` });
    }
    if (freshVersion < e.version || (freshVersion === e.version && differs.length === 0)) return;
    if (differs.length > 0) {
      rebasedAt.current = Date.now();
      setElsewhere(differs);
    }
    setEdit({ base: fresh, version: freshVersion, draft: rebase(e.base, e.draft, fresh).draft });
  };
  // The chat was written elsewhere (a mode set in the composer, a rename on another surface): what was not touched here follows it.
  const fresh = JSON.stringify(shown);
  useEffect(() => {
    takeIn(shown, shownVersion);
    // `shown` by its value: a new object every render.
  }, [fresh, shownVersion]);

  const change = (next: Partial<ConfigDraft>): void => {
    if (saving) return;
    setRefusal(null);
    setElsewhere([]);
    setEdit({ base, version, draft: { ...draft, ...next } });
  };

  // Said once it rests: what a save must be allowed, as the button and the line beside it now read.
  const spoken = allows.join(", ");
  useEffect(() => {
    if (!spoken) return undefined;
    const timer = setTimeout(() => announce(`Allow and save: ${spoken}`), 700);
    return () => clearTimeout(timer);
  }, [spoken]);

  const save = async (): Promise<void> => {
    // A press as the settings changed under it was aimed at the button as it read before.
    const at = Date.now();
    if (at - rebasedAt.current < ASK_SETTLE_MS) return;
    // Auto's end counts from the press, not from when the sheet was last drawn: what lets it do more by now is named first, and waits for another press.
    const [from, to] = [settled(edit?.base ?? shown, at), settled(edit?.draft ?? shown, at)];
    if (widenings(from, to, say, at).some((more) => !allows.includes(more))) {
      rebasedAt.current = at;
      redraw();
      return;
    }
    setSaving(true);
    setRefusal(null);
    try {
      await api.changeChatSettings(conversation.id, version, changeOf(from, to, at));
      onSaved();
      toast.success(`Saved ${draft.title.trim()}`, { description: changeWords(from, to, say, at) });
      setSaved(true);
    } catch (err) {
      const told = err instanceof ChatSettingsError ? err.refusal : null;
      if (told?.reason === "stale" && told.settings) {
        // Nothing was written. The draft goes over the settings as they are, for another press.
        const there: ChatSettings = told.settings;
        takeIn(draftOf(there, Date.now()), there.version, true);
        onSaved();
      } else {
        if (told?.part === "title") setNaming(true);
        setRefusal({ ...(told?.part ? { part: told.part } : {}), words: errorWords(err instanceof Error ? err.message : String(err)) });
      }
    } finally {
      setSaving(false);
    }
  };

  const actions: SheetAction[] = [
    ...(conversation.renamable !== false
      ? [
          {
            label: "Rename",
            act: () => {
              setNaming(true);
              setRow("title");
            },
          },
        ]
      : []),
    ...(setAt ? [{ label: setAt.label, leaves: true, act: setAt.to }] : []),
    {
      label: "Model settings",
      leaves: true,
      act: () => {
        onClose();
        goTo(MODELS_HREF);
      },
    },
    { label: "Reset to defaults", disabled: off.length === 0, act: () => change({ ...resetParts(draft), ...(heldPart("brief") ? { brief: draft.brief } : {}), ...(heldPart("tools") ? { tools: draft.tools } : {}) }) },
  ];

  const { mode } = draft;
  const partRow = (part: ConfigPart, spec: Omit<ValueRowSpec, "id" | "label" | "changed">): ValueRowSpec => ({ id: part, label: PART_WORDS[part], changed: changed.includes(part), problem: refusal?.part === part ? refusal.words : null, ...spec });
  const groups = draft.tools ? groupsOf(draft.tools).map((g, i) => (i === 0 ? g.name : g.name.charAt(0).toLowerCase() + g.name.slice(1))) : [];
  const setByWords = setBy ? SET_BY_WORDS[setBy.by] : "";
  const rows: ValueRowSpec[] = [
    ...(naming || changed.includes("title")
      ? [partRow("title", { value: draft.title, types: true, problem: (refusal?.part === "title" ? refusal.words : held) ?? null, editor: <input className="kos-input" aria-label="Name" value={draft.title} maxLength={200} onChange={(e) => change({ title: e.target.value })} /> })]
      : []),
    ...modelRows({ read: models, pick: draft.model, changed: { model: draft.model.model !== base.model.model, effort: draft.model.effort !== base.model.effort }, problem: refusal?.part === "model" ? refusal.words : null, onChange: (model) => change({ model }) }),
    partRow("mode", {
      value: modeWords(mode, now),
      ...(mode.mode === "auto" && mode.sessions ? { detail: AUTO_SESSIONS.label } : {}),
      editor: (
        <>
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
              <Chips<DraftSpan> small label="How long Auto lasts" options={spanOptions(mode, now)} selected={mode.span} onChoose={(span) => change({ mode: { mode: "auto", span, sessions: mode.sessions, ...(span === "kept" && mode.until !== undefined ? { until: mode.until } : {}) } })} />
              <SwitchLine label={AUTO_SESSIONS.label} on={mode.sessions} disabled={false} onChange={(sessions) => change({ mode: { ...mode, sessions } })} />
            </>
          )}
        </>
      ),
    }),
    partRow("brief", {
      value: draft.brief.trim() || "None",
      unset: !draft.brief.trim(),
      ...(heldPart("brief")
        ? {
            detail: setByWords,
            editor: (
              <>
                <p className="chatcfg-read">{draft.brief.trim() || "None"}</p>
                {setAt && <LeaveButton label={setAt.label} to={setAt.to} />}
              </>
            ),
          }
        : { types: true, editor: <textarea className="kos-input" aria-label="Brief" rows={6} value={draft.brief} placeholder="Standing instructions for this chat" onChange={(e) => change({ brief: e.target.value })} /> }),
    }),
    partRow("tools", {
      value: tools.tools || !draft.tools?.length ? scopeWords(draft.tools, families) : `${groups.length} ${groups.length === 1 ? "group" : "groups"}`,
      rare: draft.tools === null,
      ...(groups.length || heldPart("tools") ? { detail: [groups.join(", "), heldPart("tools") ? setByWords : ""].filter(Boolean).join(". ") } : {}),
      ...(heldPart("tools") ? {} : { editor: <ToolPicker read={tools} allow={draft.tools} onChange={(allow) => change({ tools: allow })} /> }),
    }),
  ];

  return (
    <DraftDrawer
      open={open}
      title={conversation.title}
      subtitle="Configure"
      actions={actions}
      changed={changed.map((part) => PART_WORDS[part])}
      elsewhere={refusal ? [] : elsewhere.filter((part) => changed.includes(part)).map((part) => PART_WORDS[part])}
      verbs={null}
      saving={saving}
      ready={held === undefined}
      {...(held ? { held } : {})}
      {...(allows.length ? { allows: allowWords(allows) } : {})}
      refused={refusal?.part ? refusal.words : null}
      error={refusal && !refusal.part ? refusal.words : null}
      onSave={() => void save()}
      after={saved ? onClose : null}
      onClose={onClose}
    >
      <ValueRows rows={rows} open={row} onOpen={setRow} />
    </DraftDrawer>
  );
}

/** "Adds Run code, Auto": what a save lets the chat do, as a line of its own. */
function allowWords(parts: readonly string[]): string {
  const line = parts.join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
