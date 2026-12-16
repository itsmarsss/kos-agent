import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import {
  BulkBar,
  Chips,
  Count,
  DetailPane,
  EditIcon,
  EmptyState,
  Facts,
  Field,
  FilterBar,
  HeartIcon,
  IconButton,
  ListLayout,
  listState,
  PageBar,
  PaneSection,
  Pill,
  PinIcon,
  QuoteIcon,
  Row,
  RowGroup,
  RowsLoading,
  SheetFoot,
  Skeleton,
  Tag,
  toast,
  TrashIcon,
  UnpinIcon,
  useChoice,
  useListKeys,
  usePaneMode,
  When,
  type ChipOption,
  type ListChoice,
  type OverflowItem,
  type RowTone,
} from "@kos/kit";
import { errorWords, kindWord } from "@kos/shared";

import { api, type FactRow, type MemoryTrace, type ReviewItem } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { capWords } from "./blobstate.js";
import { claimId, claimShown, fromWords, groupBySubject, lineOf, speaker, placeWords, splitTags, subjectOf, trustOf, usedWords, wordDiff, type ClaimFilter, type Subject } from "./claims.js";
import { useCreateParam, useHashParam } from "./hashparams.js";
import { DecisionBlock, SettledAndChanges } from "./memorydecide.js";
import { useHeldForget } from "./memoryforget.js";
import { Modal } from "./Modal.js";
import { hrefFor } from "./routes.js";
import { Select } from "./Select.js";

/**
 * Claims: what KOS believes, one at a time, grouped by what each is about.
 *
 * The questions memory could not settle head the list as decision blocks;
 * then a group per subject, its pinned claims first, a row each: the claim,
 * who said it, whether it is the owner's own word, how often it is used. A
 * row opens its pane (where it applies, its trust, where it came from, what
 * it said before); e edits it in place; p pins it; Delete forgets it, held
 * for the toast's Undo. Chosen rows are pinned, tagged or forgotten at once.
 * One state for row, pane and page: the claims as last read, less those
 * held on their way out.
 */

export interface MemoryClaimsProps {
  /** The sub-pages, for the FilterBar's first control. */
  pages: ListChoice<string>;
  /** The PageBar's ⋯: where memory's upkeep lives now. */
  menu: OverflowItem[];
  projectNames?: ReadonlyMap<string, string>;
  /** Chats by id, so a claim written in one names it. */
  titles: ReadonlyMap<string, string>;
  /** Something changed that the rest of the app counts (the Inbox's decisions). */
  onChanged: () => void;
}

/** The most claims read at once: the host's ceiling for this page. */
const READ_MOST = 5000;
/** Rows a subject shows before "Show more": a few at rest, more under a filter, never thousands at once. */
const FIRST = 8;
const FIRST_FILTERED = 20;
const MORE = 100;
/** Subjects drawn before "Show more subjects": with thousands of claims under hundreds of tags, a few hundred rows at most. */
const SUBJECTS_FIRST = 30;
/** The most claims an address names: a turn is given a few dozen at most. */
const IDS_MAX = 500;

/** Claims the address names (#/memory?tab=claims&ids=3,7): a turn's memory, opened from its chat. */
function idsIn(hash: string): ReadonlySet<number> | null {
  const m = /[?&]ids=([\d,]+)/.exec(hash);
  const ids = (m?.[1] ?? "").split(",").filter(Boolean).map(Number).filter(Number.isSafeInteger).slice(0, IDS_MAX);
  return ids.length > 0 ? new Set(ids) : null;
}

/** Why a promise was turned down, in words. */
const reasonOf = (r: PromiseRejectedResult): string => capWords(errorWords(r.reason instanceof Error ? r.reason.message : String(r.reason)));

/** One claim or several, for a toast. */
const claimsWords = (claims: readonly FactRow[]): string => (claims.length === 1 ? `“${lineOf(claims[0]!.value, 60)}”` : `${claims.length} claims`);

/** The kind as the lead's icon on its tone: a pinned claim by its pin, a preference by a heart, a fact by its lines. */
function leadOf(f: FactRow): { icon: ReactElement; tone: RowTone } {
  if (f.pinned) return { icon: <PinIcon size={15} title="Pinned: in every conversation" />, tone: "accent" };
  if (f.kind === "preference") return { icon: <HeartIcon size={15} />, tone: "violet" };
  return { icon: <QuoteIcon size={15} />, tone: "muted" };
}

/** Act on several claims, each on its own: what changed is said, with Undo for just those, and what failed with why. */
async function each(claims: readonly FactRow[], work: (f: FactRow) => Promise<unknown>): Promise<{ done: FactRow[]; failed: PromiseRejectedResult[] }> {
  const results = await Promise.allSettled(claims.map(work));
  return { done: claims.filter((_, i) => results[i]!.status === "fulfilled"), failed: results.filter((r): r is PromiseRejectedResult => r.status === "rejected") };
}

/** The last claims read, kept across mounts: coming back to Memory shows them while the fetch refreshes them. */
let remembered: { facts: FactRow[]; tags: string[] } | null = null;

export function MemoryClaims({ pages, menu, projectNames, titles, onChanged }: MemoryClaimsProps): ReactElement {
  const [facts, setFacts] = useState<FactRow[] | null>(remembered?.facts ?? null);
  const [tags, setTags] = useState<string[]>(remembered?.tags ?? []);
  const [pending, setPending] = useState<ReviewItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ClaimFilter>("all");
  const [tag, setTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(() => idsIn(window.location.hash));
  // Named again from outside (a search hit while the page is open): the list follows the address.
  const [ids] = useHashParam("ids");
  useEffect(() => {
    if (ids !== undefined) setOnly(idsIn(window.location.hash));
  }, [ids]);
  /** The claim in the pane, and where the keys are, by id. */
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  /** The claim being edited in its row, and the words typed. */
  const [inline, setInline] = useState<{ id: string; value: string } | null>(null);
  /** The pane's own form: the claim's name, words, kind and tags. */
  const [paneEdit, setPaneEdit] = useState<PaneDraft | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Subjects shown past their first rows, by how many. */
  const [more, setMore] = useState<ReadonlyMap<string, number>>(new Map());
  const [subjects, setSubjects] = useState(SUBJECTS_FIRST);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();
  useCreateParam(() => setAdding(true));

  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await api.memory(READ_MOST);
      remembered = { facts: r.facts, tags: r.tags };
      setFacts(r.facts);
      setTags(r.tags);
      setError(null);
    } catch (err) {
      setError(errorWords(err instanceof Error ? err.message : String(err)));
    }
  }, []);
  const loadReview = useCallback(async (): Promise<void> => {
    const r = await api.memoryReview().catch(() => null);
    if (r) setPending(r.pending);
  }, []);
  const reload = useCallback(async (): Promise<void> => {
    await Promise.all([load(), loadReview()]);
    onChanged();
  }, [load, loadReview, onChanged]);
  // Read on arrival and whenever the window comes back: a chat may have taught KOS something meanwhile.
  useEffect(() => {
    void load();
    void loadReview();
    const again = (): void => {
      if (document.visibilityState !== "hidden") void load();
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [load, loadReview]);

  const { held, forget } = useHeldForget(reload);
  const visible = useMemo(() => (facts ?? []).filter((f) => !held.has(claimId(f))), [facts, held]);
  const byId = useMemo(() => new Map(visible.map((f) => [claimId(f), f])), [visible]);
  const q = useMemo(() => ({ filter, tag, words: query, only }), [filter, tag, query, only]);
  const groups = useMemo(() => groupBySubject(visible.filter((f) => claimShown(f, q)), projectNames), [visible, q, projectNames]);
  const filtered = query.trim() !== "" || tag !== null || only !== null || filter !== "all";
  const first = filtered ? FIRST_FILTERED : FIRST;
  const paged = useMemo(() => groups.slice(0, subjects).map((g) => ({ group: g, rows: g.claims.slice(0, more.get(g.id) ?? first) })), [groups, subjects, more, first]);
  const rowIds = useMemo(() => paged.flatMap((p) => p.rows.map(claimId)), [paged]);
  const keyAt = current !== null && byId.has(current) && rowIds.includes(current) ? current : (rowIds[0] ?? null);
  const choice = useChoice(rowIds);
  const paneFact = shown === null ? undefined : byId.get(shown);
  useEffect(() => {
    if (shown !== null && facts !== null && !paneFact) setShown(null);
  }, [shown, facts, paneFact]);
  useEffect(() => {
    if (inline && !byId.has(inline.id)) setInline(null);
  }, [inline, byId]);
  useEffect(() => setPaneEdit(null), [shown]);

  // The chips count what the words, the tag and the address leave, so a chip never offers more than it shows.
  const counts = useMemo(() => {
    const base = visible.filter((f) => claimShown(f, { ...q, filter: "all" }));
    return { all: base.length, pinned: base.filter((f) => f.pinned).length, preference: base.filter((f) => f.kind === "preference").length };
  }, [visible, q]);
  const decisions = only === null && query.trim() === "" && tag === null && (filter === "all" || filter === "decide") ? pending : [];

  /** The focus onto a row once the list is drawn again, else the list's tab stop. */
  const focusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), []);
  const focusRow = useCallback((id: string | null): void => {
    cancelAnimationFrame(focusFrame.current);
    let frames = 0;
    const look = (): void => {
      const box = list.current;
      const row = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id)?.querySelector<HTMLElement>("[data-row-main]");
      if (row || frames++ > 30) (row ?? box?.querySelector<HTMLElement>("[data-row-main][tabindex='0']") ?? box)?.focus();
      else focusFrame.current = requestAnimationFrame(look);
    };
    focusFrame.current = requestAnimationFrame(look);
  }, []);
  const close = useCallback(() => {
    if (shown !== null) {
      setCurrent(shown);
      focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow]);
  useBackCloses(paneFact !== undefined && mode !== "beside", close);

  /** Pin or unpin, each on its own; Undo flips back exactly those that flipped. */
  const setPinned = async (claims: readonly FactRow[], on: boolean, undoable = true): Promise<void> => {
    // Undo flips back exactly those that flipped, whatever the list read of them before.
    const which = undoable ? claims.filter((f) => Boolean(f.pinned) !== on) : claims;
    if (which.length === 0) return;
    setBusy(true);
    const { done, failed } = await each(which, (f) => api.pinMemory(f.key, on, f.scope));
    setBusy(false);
    void reload();
    if (done.length === 0) {
      toast.error(reasonOf(failed[0]!));
      return;
    }
    const verb = on ? "Pinned" : "Unpinned";
    const undo = undoable ? { action: { label: "Undo", run: () => void setPinned(done, !on, false) } } : {};
    if (failed.length === 0) toast.success(`${verb} ${claimsWords(done)}`, undo);
    else toast.warning(`${verb} ${done.length} of ${which.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
  };

  /** The write a tag change is: the claim's own words, kind and scope, with its tags as given. */
  const withTags = (f: FactRow, tags: string[]): Promise<FactRow> => api.saveMemory(f.key, f.value, f.kind === "preference" ? "preference" : "fact", tags, f.scope);

  /** Give claims a tag, each on its own; Undo takes it off exactly those it went on. */
  const addTag = async (claims: readonly FactRow[], word: string): Promise<void> => {
    const which = claims.filter((f) => !(f.tags ?? []).includes(word));
    if (which.length === 0) return;
    setBusy(true);
    const { done, failed } = await each(which, (f) => withTags(f, [...(f.tags ?? []), word]));
    setBusy(false);
    void reload();
    if (done.length === 0) {
      toast.error(reasonOf(failed[0]!));
      return;
    }
    const undo = {
      action: {
        label: "Undo",
        run: () =>
          void each(done, (f) => withTags(f, f.tags ?? [])).then(({ failed: back }) => {
            void reload();
            if (back.length > 0) toast.error(reasonOf(back[0]!));
          }),
      },
    };
    const said = `Tagged ${claimsWords(done)} with “${capWords(word, 40)}”`;
    if (failed.length === 0) toast.success(said, undo);
    else toast.warning(`Tagged ${done.length} of ${which.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
  };

  /** Forget, the keys going to the row beside the last one forgotten. */
  const forgetAll = (claims: readonly FactRow[]): void => {
    const gone = new Set(claims.map(claimId));
    const last = Math.max(...claims.map((f) => rowIds.indexOf(claimId(f))));
    const next = rowIds.slice(last + 1).find((id) => !gone.has(id)) ?? [...rowIds].reverse().find((id) => !gone.has(id)) ?? null;
    if (shown !== null && gone.has(shown)) setShown(null);
    choice.clear();
    forget(claims);
    if (next !== null) setCurrent(next);
    focusRow(next);
  };

  /** Save a claim's words from its row: the same write as the pane's, in its own scope. A refusal keeps the row open. */
  const saveInline = async (f: FactRow, value: string): Promise<void> => {
    const words = value.trim();
    if (!words || words === f.value) {
      setInline(null);
      focusRow(claimId(f));
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveMemory(f.key, words, f.kind === "preference" ? "preference" : "fact", f.tags ?? [], f.scope);
      setInline(null);
      await reload();
      // A new value is a new claim, under a new id: the keys and the pane follow it.
      const id = claimId(saved);
      setCurrent(id);
      if (shown === claimId(f)) setShown(id);
      focusRow(id);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  /** The pane's form: a changed name is a new claim, written first, then the old one forgotten, so a failure loses nothing. */
  const savePane = async (f: FactRow, draft: PaneDraft): Promise<void> => {
    const key = draft.key.trim();
    const value = draft.value.trim();
    if (!key || !value) return;
    setBusy(true);
    try {
      const saved = await api.saveMemory(key, value, draft.kind, splitTags(draft.tags), f.scope);
      if (key !== f.key) await api.deleteMemory(f.key, f.scope);
      setPaneEdit(null);
      await reload();
      setShown(claimId(saved));
      setCurrent(claimId(saved));
      toast.success(`Saved “${lineOf(value, 60)}”`);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const startInline = (id: string): void => {
    const f = byId.get(id);
    if (!f) return;
    setCurrent(id);
    setInline({ id, value: f.value });
  };

  useListKeys({
    ids: rowIds,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && paneFact) && inline === null && paneEdit === null && !adding,
    onOpen: setShown,
    onPreview: (id) => setShown((was) => (was === id ? null : id)),
    onChoose: (id, extend) => choice.toggle(id, extend),
    onExtend: (to, from) => choice.extend(to, from),
    onChooseAll: choice.all,
    onEscape: () => {
      if (shown !== null) {
        close();
        return true;
      }
      if (choice.chosen.size > 0) {
        choice.clear();
        return true;
      }
      return false;
    },
    onEdit: startInline,
    verbs: {
      p: (id) => {
        const f = byId.get(id);
        if (f) void setPinned([f], !f.pinned);
      },
      Delete: (id) => {
        const f = byId.get(id);
        if (f) forgetAll([f]);
      },
      Backspace: (id) => {
        const f = byId.get(id);
        if (f) forgetAll([f]);
      },
    },
  });

  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  const latest = useRef<RowActs | null>(null);
  latest.current = {
    open: (id) => {
      setCurrent(id);
      setShown(id);
    },
    focus: setCurrent,
    pin: (id) => {
      const f = byId.get(id);
      if (f) void setPinned([f], !f.pinned);
    },
    edit: startInline,
    forget: (id) => {
      const f = byId.get(id);
      if (f) forgetAll([f]);
    },
    typed: (value) => setInline((was) => (was ? { ...was, value } : was)),
    save: (id, value) => {
      const f = byId.get(id);
      if (f) void saveInline(f, value);
    },
    cancel: (id) => {
      setInline(null);
      focusRow(id);
    },
  };
  const acts = useMemo<RowActs>(
    () => ({
      open: (id) => latest.current?.open(id),
      focus: (id) => latest.current?.focus(id),
      pin: (id) => latest.current?.pin(id),
      edit: (id) => latest.current?.edit(id),
      forget: (id) => latest.current?.forget(id),
      typed: (value) => latest.current?.typed(value),
      save: (id, value) => latest.current?.save(id, value),
      cancel: (id) => latest.current?.cancel(id),
    }),
    [],
  );

  const clear = (): void => {
    setQuery("");
    setFilter("all");
    setTag(null);
    if (only) {
      setOnly(null);
      history.replaceState(history.state, "", hrefFor({ name: "memory" }));
    }
  };
  const chips: ChipOption<ClaimFilter>[] = [
    ["all", <>All <Count n={counts.all} /></>, "Every claim"],
    ["pinned", <>Pinned <Count n={counts.pinned} /></>, "In every conversation"],
    ["preference", <>Preferences <Count n={counts.preference} /></>, "How you want things done"],
    ["decide", <>To decide <Count n={pending.length} /></>, "What KOS could not settle alone"],
  ];
  const subjectSelect = tags.length > 0 && (
    <Select
      className="mem-subject"
      label="Subject"
      value={tag ?? ""}
      options={[{ value: "", label: "Any subject" }, ...[...tags].sort((a, b) => a.localeCompare(b)).map((t) => ({ value: t, label: t }))]}
      onChange={(v) => setTag(v === "" ? null : v)}
    />
  );
  const shownCount = groups.reduce((n, g) => n + g.claims.length, 0);
  const tail = only ? (
    <Tag title="The claims a turn was given from memory" remove={{ label: "Show every claim", onRemove: clear }}>
      Recalled for a turn
    </Tag>
  ) : mode === "beside" && filter !== "decide" ? (
    `${shownCount.toLocaleString("en")} ${shownCount === 1 ? "claim" : "claims"}${facts?.length === READ_MOST ? ", the newest" : ""}`
  ) : undefined;

  const chosen = visible.filter((f) => choice.chosen.has(claimId(f)));
  const allPinned = chosen.length > 0 && chosen.every((f) => f.pinned);
  const filterRow =
    chosen.length > 0 ? (
      <BulkBar count={chosen.length} noun={{ one: "claim", many: "claims" }} onClear={choice.clear}>
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void setPinned(chosen, !allPinned)}>
          {allPinned ? "Unpin" : "Pin"}
        </button>
        <TagVerb disabled={busy} onTag={(word) => void addTag(chosen, word)} />
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => forgetAll(chosen)}>
          Forget
        </button>
      </BulkBar>
    ) : (
      <FilterBar pages={pages} {...(facts && facts.length + pending.length > 0 ? { chips: { options: chips, value: filter, onChange: (f: ClaimFilter) => setFilter(f === filter ? "all" : f), label: "Show" } } : {})} select={subjectSelect || undefined} {...(tail !== undefined ? { tail } : {})} />
    );

  const newClaim = (
    <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
      New claim
    </button>
  );
  const bar = <PageBar title="Memory" search={{ value: query, onChange: setQuery, noun: "what KOS knows", onEscape: () => focusRow(keyAt) }} primary={newClaim} menu={menu} />;
  const state = listState(facts !== null, visible.length + pending.length, filter === "decide" ? 1 : shownCount + decisions.length);

  return (
    <div className="mem">
      {error && <p className="ops-alert ops-alert--err">{error}</p>}
      <ListLayout
        bar={bar}
        filter={filterRow}
        mode={mode}
        pane={
          paneFact && (
            <ClaimPane
              fact={paneFact}
              names={projectNames}
              titles={titles}
              whole={mode === "page"}
              busy={busy}
              draft={paneEdit}
              onDraft={setPaneEdit}
              onSave={(d) => void savePane(paneFact, d)}
              onClose={close}
              onPin={() => void setPinned([paneFact], !paneFact.pinned)}
              onForget={() => forgetAll([paneFact])}
              onTag={(t) => {
                setTag(t);
                if (mode !== "beside") close();
              }}
            />
          )
        }
      >
        <div ref={list} className="mem-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Claims" />}
          {state === "empty" && (
            <EmptyState title="Nothing remembered yet" action={newClaim}>
              KOS keeps what you tell it and what it works out, for every chat to read. Pin what should be in every conversation.
            </EmptyState>
          )}
          {state === "no-match" && <EmptyState query={{ noun: "claims", words: query, onClear: clear }} />}
          {decisions.map((item) => (
            <DecisionBlock key={item.id} item={item} {...(projectNames ? { names: projectNames } : {})} onResolved={() => void reload()} />
          ))}
          {filter === "decide" && (
            <>
              {pending.length === 0 && <EmptyState variant="inline">Nothing to decide. When KOS tidies memory it settles what it is sure of and leaves here only what it is not; how sure it must be is in Settings, Memory.</EmptyState>}
              <SettledAndChanges {...(projectNames ? { names: projectNames } : {})} />
            </>
          )}
          {paged.map(({ group, rows }) => (
            <RowGroup key={group.id} title={group.title} count={group.claims.length}>
              {rows.map((f) => {
                const id = claimId(f);
                return (
                  <ClaimRow
                    key={id}
                    id={id}
                    fact={f}
                    subject={group}
                    names={projectNames}
                    titles={titles}
                    open={id === shown}
                    chosen={choice.chosen.has(id)}
                    current={id === keyAt}
                    editing={inline?.id === id ? inline.value : null}
                    busy={busy}
                    acts={acts}
                    onChoose={choice.toggle}
                  />
                );
              })}
              {rows.length < group.claims.length && (
                <li className="mem-more-row">
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => setMore((m) => new Map(m).set(group.id, rows.length + MORE))}>
                    Show {Math.min(MORE, group.claims.length - rows.length).toLocaleString("en")} more of {group.claims.length.toLocaleString("en")}
                  </button>
                </li>
              )}
            </RowGroup>
          ))}
          {groups.length > subjects && (
            <button type="button" className="btn btn--sm btn--ghost mem-more-subjects" onClick={() => setSubjects((n) => n + SUBJECTS_FIRST)}>
              Show {Math.min(SUBJECTS_FIRST, groups.length - subjects)} more subjects of {groups.length - subjects}
            </button>
          )}
        </div>
      </ListLayout>
      <NewClaim open={adding} onClose={() => setAdding(false)} onMade={(f) => {
        setAdding(false);
        void reload().then(() => {
          setCurrent(claimId(f));
          focusRow(claimId(f));
        });
      }} />
    </div>
  );
}

/** What a row does, by the claim's id: the page's verbs, kept the same across renders. */
interface RowActs {
  open: (id: string) => void;
  focus: (id: string) => void;
  pin: (id: string) => void;
  edit: (id: string) => void;
  forget: (id: string) => void;
  typed: (value: string) => void;
  save: (id: string, value: string) => void;
  cancel: (id: string) => void;
}

interface ClaimRowProps {
  id: string;
  fact: FactRow;
  subject: Subject;
  names: ReadonlyMap<string, string> | undefined;
  titles: ReadonlyMap<string, string>;
  open: boolean;
  chosen: boolean;
  current: boolean;
  /** The words being typed, while it is edited in place. */
  editing: string | null;
  busy: boolean;
  acts: RowActs;
  onChoose: (id: string, extend?: boolean) => void;
}

/** What a row's meta says: who, where it applies when that is not its subject's, trust when not yours, use. */
function metaOf(f: FactRow, subject: Subject, names: ReadonlyMap<string, string> | undefined, titles: ReadonlyMap<string, string>): ReactElement[] {
  const trust = trustOf(f.trust);
  const scope = f.scope && f.scope !== "global" && subject.id !== subjectOf({ key: f.key, scope: f.scope }, names).id ? placeWords(f.scope, names) : null;
  const used = usedWords(f.useCount);
  return [
    <span key="from">{fromWords(f, titles)}</span>,
    ...(scope ? [<span key="where">{scope}</span>] : []),
    ...(trust.flagged
      ? [
          <Pill key="trust" tone="warn" title={trust.hint}>
            {trust.word}
          </Pill>,
        ]
      : []),
    ...(used ? [<span key="used">{used}</span>] : []),
  ];
}

const ClaimRow = memo(function ClaimRow({ id, fact: f, subject, names, titles, open, chosen, current, editing, busy, acts, onChoose }: ClaimRowProps): ReactElement {
  const lead = leadOf(f);
  const name = lineOf(f.value, 120);
  return (
    <Row
      id={id}
      label={name}
      title={f.value}
      lead={lead.icon}
      tone={lead.tone}
      meta={metaOf(f, subject, names, titles)}
      time={f.updatedAt ? <When at={f.updatedAt} /> : ""}
      {...(editing !== null ? { edit: <InlineEdit id={id} fact={f} value={editing} busy={busy} acts={acts} /> } : {})}
      actions={
        <>
          <IconButton tone="bare" label={f.pinned ? `Unpin ${name}` : `Pin ${name}`} title={f.pinned ? "Unpin (p)" : "Pin to every conversation (p)"} disabled={busy} onClick={() => acts.pin(id)}>
            {f.pinned ? <UnpinIcon size={14} title="" /> : <PinIcon size={14} title="" />}
          </IconButton>
          <IconButton tone="bare" label={`Edit ${name}`} title="Edit here (e)" disabled={busy} onClick={() => acts.edit(id)}>
            <EditIcon size={14} title="" />
          </IconButton>
          <IconButton tone="bare" label={`Forget ${name}`} title="Forget (Delete)" disabled={busy} onClick={() => acts.forget(id)}>
            <TrashIcon size={14} />
          </IconButton>
        </>
      }
      open={open}
      chosen={chosen}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
      onChoose={onChoose}
    />
  );
});

/** A claim's words, edited in its row: Enter saves, Escape puts them back; the line under says so, and whose it is. */
function InlineEdit({ id, fact: f, value, busy, acts }: { id: string; fact: FactRow; value: string; busy: boolean; acts: RowActs }): ReactElement {
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      acts.save(id, value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      acts.cancel(id);
    }
  };
  return (
    <>
      <span className="mem-inline">
        <textarea
          className="kos-input mem-inline-input"
          aria-label="The claim"
          rows={1}
          autoFocus
          value={value}
          disabled={busy}
          onChange={(e) => acts.typed(e.target.value)}
          onKeyDown={onKey}
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        />
        <span className="mem-inline-hint">
          Enter saves · Esc puts it back · {fromWords(f)}
          {f.updatedAt ? (
            <>
              {" · "}
              <When at={f.updatedAt} />
            </>
          ) : null}
        </span>
      </span>
      <button type="button" className="btn btn--sm btn--primary" disabled={busy || !value.trim()} onClick={() => acts.save(id, value)}>
        Save
      </button>
    </>
  );
}

/** The bulk Tag: a press opens a field in the bar; Enter gives every chosen claim the tag. */
function TagVerb({ disabled, onTag }: { disabled: boolean; onTag: (tag: string) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  if (!open) {
    return (
      <button type="button" className="btn btn--sm" disabled={disabled} onClick={() => setOpen(true)}>
        Tag
      </button>
    );
  }
  const add = (): void => {
    const t = word.trim();
    if (!t) return;
    onTag(t);
    setWord("");
    setOpen(false);
  };
  return (
    <span className="mem-tag-verb">
      <input
        className="kos-input"
        aria-label="Tag"
        placeholder="Tag"
        autoFocus
        value={word}
        onChange={(e) => setWord(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <button type="button" className="btn btn--sm" disabled={disabled || !word.trim()} onClick={add}>
        Add
      </button>
    </span>
  );
}

/** The pane's form, as typed. */
export interface PaneDraft {
  key: string;
  value: string;
  kind: "fact" | "preference";
  tags: string;
}

interface ClaimPaneProps {
  fact: FactRow;
  names: ReadonlyMap<string, string> | undefined;
  titles: ReadonlyMap<string, string>;
  /** Say the claim whole under the head: as the page, the bar holds only a line of it. */
  whole: boolean;
  busy: boolean;
  draft: PaneDraft | null;
  onDraft: (draft: PaneDraft | null) => void;
  onSave: (draft: PaneDraft) => void;
  onClose: () => void;
  onPin: () => void;
  onForget: () => void;
  onTag: (tag: string) => void;
}

/** A pane title holds two lines of the claim; the rest is the section under it. */
const TITLE_MOST = 140;

/** What a row opens: the claim whole, its facts, where it came from, what it said before; Edit, Pin, Forget. */
function ClaimPane({ fact: f, names, titles, whole, busy, draft, onDraft, onSave, onClose, onPin, onForget, onTag }: ClaimPaneProps): ReactElement {
  const lead = leadOf(f);
  const trust = trustOf(f.trust);
  const subject = subjectOf(f, names);
  const edit = (): void => onDraft({ key: f.key, value: f.value, kind: f.kind === "preference" ? "preference" : "fact", tags: (f.tags ?? []).join(", ") });
  const used = usedWords(f.useCount);
  const facts = [
    { label: "Key", value: <code className="mem-key">{f.key}</code> },
    { label: "Applies", value: placeWords(f.scope, names) },
    {
      label: "Trust",
      value: (
        <Pill tone={trust.flagged ? "warn" : "muted"} title={trust.hint}>
          {trust.word}
        </Pill>
      ),
    },
    {
      label: "Used",
      value: used ? (
        <>
          {used.replace(/^used /, "")}
          {f.lastUsedAt ? (
            <>
              , last <When at={f.lastUsedAt} />
            </>
          ) : null}
        </>
      ) : (
        "Not yet"
      ),
    },
    {
      label: "Tags",
      value: (f.tags ?? []).length ? (
        <Chips small label="Show the claims tagged" options={f.tags!.map((t) => [t, t] as const)} onChoose={onTag} />
      ) : (
        <span className="ops-muted">None</span>
      ),
    },
  ];
  const sub = `${kindWord(f.kind)} · ${subject.title}`;
  if (draft) {
    return (
      <DetailPane
        title="Edit the claim"
        mark={lead.icon}
        sub={sub}
        backLabel="Memory"
        onClose={() => onDraft(null)}
        primary={
          <>
            <button type="button" className="btn" onClick={() => onDraft(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" disabled={busy || !draft.key.trim() || !draft.value.trim()} onClick={() => onSave(draft)}>
              {busy ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <PaneSection>
          <div className="mem-pane-form">
            <Field label="What it says" required>
              <textarea className="kos-input" rows={6} value={draft.value} onChange={(e) => onDraft({ ...draft, value: e.target.value })} />
            </Field>
            <Field label="Name" required hint="What KOS finds it by. A new name keeps it under that name and forgets the old one.">
              <input className="kos-input" value={draft.key} onChange={(e) => onDraft({ ...draft, key: e.target.value })} />
            </Field>
            <Field label="Kind">
              <Select
                className="settings-select"
                label="Kind"
                value={draft.kind}
                options={[
                  { value: "fact", label: "Fact", hint: "something that is so" },
                  { value: "preference", label: "Preference", hint: "how you want things done" },
                ]}
                onChange={(v) => onDraft({ ...draft, kind: v === "preference" ? "preference" : "fact" })}
              />
            </Field>
            <Field label="Tags" hint="Comma separated; the first is its subject.">
              <input className="kos-input" value={draft.tags} onChange={(e) => onDraft({ ...draft, tags: e.target.value })} />
            </Field>
          </div>
        </PaneSection>
      </DetailPane>
    );
  }
  return (
    <DetailPane
      title={lineOf(f.value, TITLE_MOST)}
      mark={<span className="list-row-tile" data-tone={lead.tone}>{lead.icon}</span>}
      sub={sub}
      backLabel="Memory"
      onClose={onClose}
      primary={
        <>
          <button type="button" className="btn" disabled={busy} onClick={edit}>
            <EditIcon size={13} title="" /> Edit
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onPin}>
            {f.pinned ? <UnpinIcon size={13} title="" /> : <PinIcon size={13} title="" />} {f.pinned ? "Unpin" : "Pin"}
          </button>
        </>
      }
      actions={
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={onForget}>
          <TrashIcon size={13} /> Forget
        </button>
      }
      menu={[{ label: "Forget", act: onForget }]}
    >
      {(whole || f.value.replace(/\s+/g, " ").trim().length > TITLE_MOST) && (
        <PaneSection label="The claim">
          <p className="mem-whole">{f.value}</p>
        </PaneSection>
      )}
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      <Provenance fact={f} titles={titles} />
    </DetailPane>
  );
}

/** The most log lines a pane lists before "and N more". */
const SOURCES_MOST = 5;

/**
 * Where a claim came from, each line by who said it and in which chat, and
 * marked when it was outside text; then its changes, was and now. Read when
 * the pane opens, for that claim only.
 */
function Provenance({ fact: f, titles }: { fact: FactRow; titles: ReadonlyMap<string, string> }): ReactElement {
  const [trace, setTrace] = useState<{ id: string; trace: MemoryTrace | null } | null>(null);
  const id = claimId(f);
  useEffect(() => {
    let live = true;
    void api.memoryTrace(f.key, f.scope).then(
      (t) => live && setTrace({ id, trace: t }),
      () => live && setTrace({ id, trace: null }),
    );
    return () => {
      live = false;
    };
  }, [id, f.key, f.scope]);
  const t = trace?.id === id ? trace.trace : undefined;
  if (t === undefined) {
    return (
      <PaneSection label="Where it came from">
        <Skeleton width="70%" height={12} />
      </PaneSection>
    );
  }
  const evidence = t?.evidence ?? [];
  const before = t?.before ?? [];
  const merges = (t?.revisions ?? []).filter((r) => r.action === "merge" && r.detail);
  const chat = (conversation: string | null): ReactElement | string => {
    if (!conversation) return "a chat";
    // An outside app's conversation is its own: there is no chat here to open.
    if (conversation.startsWith("caller:")) return "its own conversation";
    return (
      <a className="link" href={hrefFor({ name: "chats", id: conversation })}>
        {titles.get(conversation) ?? "a chat"}
      </a>
    );
  };
  return (
    <>
      <PaneSection label="Where it came from">
        <ul className="mem-trail">
          {evidence.length === 0 && (
            <li>
              <span>{whoWrote(f, titles)}</span>
              {f.createdAt ? (
                <span className="mem-trail-when">
                  <When at={f.createdAt} />
                </span>
              ) : null}
            </li>
          )}
          {evidence.slice(0, SOURCES_MOST).map((e) => (
            <li key={e.id} className={e.trust === "external" ? "is-outside" : undefined}>
              <span>
                {e.trust === "external" ? `${e.caller} sent it` : `${speaker(e.role)} said it`} in {chat(e.conversationId)}, <When at={e.ts} />
                {e.trust === "external" && (
                  <>
                    {" "}
                    <Pill tone="warn" title="Text from outside KOS: read it with care">
                      Outside text
                    </Pill>
                  </>
                )}
              </span>
              <q className="mem-trail-quote">{lineOf(e.text, 160)}</q>
            </li>
          ))}
          {evidence.length > SOURCES_MOST && <li className="ops-muted">and {evidence.length - SOURCES_MOST} more</li>}
        </ul>
      </PaneSection>
      {(before.length > 0 || merges.length > 0) && (
        <PaneSection label="Changes">
          <ul className="mem-trail">
            {before.map((was, i) => {
              const now = i === 0 ? f : before[i - 1]!;
              const diff = wordDiff(was.value, now.value);
              return (
                <li key={was.id ?? i}>
                  <span className="mem-diff">
                    <del>{lineOf(diff.was, 120)}</del> → {lineOf(diff.now, 120)}
                  </span>
                  <span className="mem-trail-when">
                    {whoWrote(now, titles)}
                    {now.createdAt ? (
                      <>
                        , <When at={now.createdAt} />
                      </>
                    ) : null}
                  </span>
                </li>
              );
            })}
            {merges.map((r) => (
              <li key={`merge-${r.at}`}>
                <span className="mem-diff">Took in {lineOf(r.detail!.replace(/^absorbed [^:]*: /, ""), 120)}</span>
                <span className="mem-trail-when">
                  <When at={r.at} />
                </span>
              </li>
            ))}
          </ul>
        </PaneSection>
      )}
    </>
  );
}

/** Who wrote a claim, as a sentence's subject: "You", a chat by its title, KOS. */
function whoWrote(f: Pick<FactRow, "trust" | "source">, titles: ReadonlyMap<string, string>): string {
  const from = fromWords(f, titles).replace(/^from /, "");
  return from === "you" ? "You said it" : `From ${from}`;
}

/** The new-claim form, for its sheet's Create. */
const ADD_FORM = "new-claim-form";

/** A claim of the owner's own: a name, what to remember, tags. */
function NewClaim({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (f: FactRow) => void }): ReactElement {
  const [draft, setDraft] = useState({ key: "", value: "", tags: "" });
  const [saving, setSaving] = useState(false);
  const ready = draft.key.trim() !== "" && draft.value.trim() !== "";
  const save = async (): Promise<void> => {
    if (!ready) return;
    setSaving(true);
    try {
      const made = await api.saveMemory(draft.key.trim(), draft.value.trim(), "fact", splitTags(draft.tags));
      setDraft({ key: "", value: "", tags: "" });
      toast.success(`Remembered “${lineOf(made.value, 60)}”`);
      onMade(made);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      title="New claim"
      size="sm"
      onClose={onClose}
      footer={
        <SheetFoot
          onCancel={onClose}
          {...(!ready ? { held: draft.key.trim() ? "Say what to remember first." : "Give it a name first." } : {})}
          primary={
            <button type="submit" form={ADD_FORM} className="btn btn--primary" disabled={!ready || saving}>
              Create
            </button>
          }
        />
      }
    >
      <form
        id={ADD_FORM}
        className="rename-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name" required hint="A short name KOS finds it by, such as home city. Saying it again under the same name updates it.">
          <input className="kos-input" autoFocus placeholder="Home city" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} />
        </Field>
        <Field label="What to remember" required hint="A fact, or a standing rule such as “never message me after 10pm”. Pin it afterwards to have every chat read it.">
          <input className="kos-input" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />
        </Field>
        <Field label="Tags" hint="Comma separated; the first is its subject.">
          <input className="kos-input" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
        </Field>
      </form>
    </Modal>
  );
}

