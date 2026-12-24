import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import {
  heldItems,
  useHeldMenu,
  BulkBar,
  Count,
  EditIcon,
  EmptyState,
  FilterBar,
  IconButton,
  ListLayout,
  listState,
  PageBar,
  Pill,
  PinIcon,
  Row,
  RowGroup,
  RowsLoading,
  SheetFoot,
  Tag,
  toast,
  TrashIcon,
  UnpinIcon,
  useChoice,
  useListKeys,
  usePaneMode,
  WarningIcon,
  When,
  type ChipOption,
  type OverflowItem,
  type SubPages,
} from "@kos/kit";
import { errorWords } from "@kos/shared";

import { api, type FactRow, type HeldForget, type ReviewItem } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { capWords } from "./blobstate.js";
import { claimId, claimShown, fromWords, groupBySubject, lineOf, placeWords, splitTags, subjectOf, trustOf, usedWords, type ClaimFilter, type Subject } from "./claims.js";
import { useCreateParam, useHashParam } from "./hashparams.js";
import { DecisionBlock, SettledAndChanges } from "./memorydecide.js";
import { fail, restore, useForget } from "./memoryforget.js";
import { ClaimPane, draftChanged, leadOf, type PaneDraft } from "./memorypane.js";
import { Modal } from "./Modal.js";
import { NewClaim } from "./NewClaim.js";
import { hrefFor } from "./routes.js";
import { Select } from "./Select.js";

/**
 * Claims: what KOS believes, one at a time, grouped by what each is about.
 *
 * The questions memory could not settle head the list as decision blocks;
 * then a group per subject, its pinned claims first, a row each: the claim,
 * who said it, whether it is the owner's own word, how often it is used. A
 * row opens its pane (where it applies, its trust, where it came from, what
 * it said before); e edits it in place; p pins it; Delete forgets it, KOS
 * holding the forget for the toast's Undo. Chosen rows are pinned, tagged or
 * forgotten at once. One state for row, pane and page: the claims as last
 * read, less those on their way out.
 */

export interface MemoryClaimsProps {
  /** The sub-pages, for the FilterBar's first control. */
  pages: SubPages;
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
/** How far the pointer moves from its press before the verbs under it come back after a forget. */
const SETTLE_PX = 4;
/** How often the page looks whether memory changed while it is in view. */
const CHECK_MS = 10_000;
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

/** Act on several claims, each on its own: what changed is said, with Undo for just those, and what failed with why. */
async function each(claims: readonly FactRow[], work: (f: FactRow) => Promise<unknown>): Promise<{ done: FactRow[]; failed: PromiseRejectedResult[] }> {
  const results = await Promise.allSettled(claims.map(work));
  return { done: claims.filter((_, i) => results[i]!.status === "fulfilled"), failed: results.filter((r): r is PromiseRejectedResult => r.status === "rejected") };
}

/** The last claims read, kept across mounts: coming back to Memory shows them while the fetch refreshes them. */
let remembered: { facts: FactRow[]; tags: string[]; total: number } | null = null;

export function MemoryClaims({ pages, menu, projectNames, titles, onChanged }: MemoryClaimsProps): ReactElement {
  const [facts, setFacts] = useState<FactRow[] | null>(remembered?.facts ?? null);
  /** How many claims there are in all: more than were read, and the page says it shows the newest. */
  const [total, setTotal] = useState(remembered?.total ?? 0);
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
  const [inline, setInline] = useState<{ id: string; value: string; fact: FactRow } | null>(null);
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

  /** The forgets still in their hold, for the Recently forgotten line. */
  const [heldNow, setHeldNow] = useState<HeldForget[]>([]);
  /** Memory's mark as last read: the claims are read again only when it moves. */
  const stamp = useRef<string | null>(null);
  const load = useCallback(async (): Promise<void> => {
    try {
      const [r, mark, held] = await Promise.all([api.memory(READ_MOST), api.memoryStamp().catch(() => null), api.memoryHeld().catch(() => null)]);
      if (mark) stamp.current = mark.stamp;
      if (held) setHeldNow(held.held ?? []);
      remembered = { facts: r.facts, tags: r.tags, total: r.total ?? r.facts.length };
      setFacts(r.facts);
      setTags(r.tags);
      setTotal(r.total ?? r.facts.length);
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
  // Read on arrival; then, while the page is in view, its mark every few seconds and on coming back to the window:
  // a chat, a schedule or another tab may change memory meanwhile, and the list follows.
  useEffect(() => {
    void load();
    void loadReview();
    const check = (): void => {
      if (document.visibilityState === "hidden") return;
      void api.memoryStamp().then(
        (r) => {
          if (stamp.current !== null && r.stamp !== stamp.current) {
            void load();
            void loadReview();
          }
        },
        () => undefined,
      );
    };
    const timer = window.setInterval(check, CHECK_MS);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [load, loadReview]);
  // A hold over takes its line away when its time is up.
  useEffect(() => {
    if (heldNow.length === 0) return;
    const next = Math.min(...heldNow.map((h) => h.until)) - Date.now();
    const timer = window.setTimeout(() => setHeldNow((all) => all.filter((h) => h.until > Date.now())), Math.max(0, next) + 50);
    return () => window.clearTimeout(timer);
  }, [heldNow]);

  const { leaving, forget } = useForget(reload);
  /** The claim being edited in its row, gone from memory since (a chat or another tab forgot or changed it): its editor stays, and says so. */
  const staleEdit = inline !== null && facts !== null && !facts.some((f) => claimId(f) === inline.id);
  const visible = useMemo(() => {
    const kept = (facts ?? []).filter((f) => !leaving.has(claimId(f)));
    return staleEdit && inline ? [...kept, inline.fact] : kept;
  }, [facts, leaving, staleEdit, inline]);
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
    setPaneEdit(null);
    setAskLeave(false);
  }, [shown]);

  // The chips count what the words, the tag and the address leave, so a chip never offers more than it shows.
  const counts = useMemo(() => {
    const base = visible.filter((f) => claimShown(f, { ...q, filter: "all" }));
    return { all: base.length, pinned: base.filter((f) => f.pinned).length, preference: base.filter((f) => f.kind === "preference").length };
  }, [visible, q]);
  const decisions = only === null && query.trim() === "" && tag === null && (filter === "all" || filter === "decide") ? pending : [];
  // On a phone, all of them over the claims push the first claim screens down: the first, and the rest as a row that shows them.
  const decisionsShown = mode === "page" && filter !== "decide" ? decisions.slice(0, 1) : decisions;
  const decisionsHeld = decisions.length - decisionsShown.length;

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
  /*
   * The edit is a step of its own over the claim: Back (the phone's, the page's back, Escape, Cancel) leaves it
   * first, then the claim. Left with something typed, it asks to keep editing or to throw the changes away.
   */
  const [askLeave, setAskLeave] = useState(false);
  const typed = paneEdit !== null && paneFact !== undefined && draftChanged(paneEdit, paneFact);
  const leaveEdit = useCallback(() => {
    if (typed) setAskLeave(true);
    else setPaneEdit(null);
  }, [typed]);
  useBackCloses(paneEdit !== null && !askLeave && mode !== "beside", leaveEdit);
  // The question is a step of its own too: Back while it is asked keeps editing, the words kept, never shutting the claim under it.
  useBackCloses(askLeave && mode !== "beside", () => setAskLeave(false));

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
      fail(reasonOf(failed[0]!));
      return;
    }
    const verb = on ? "Pinned" : "Unpinned";
    const undo = undoable ? { action: { label: "Undo", run: () => void setPinned(done, !on, false) } } : {};
    if (failed.length === 0) toast.success(`${verb} ${claimsWords(done)}`, undo);
    else toast.warning(`${verb} ${done.length} of ${which.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
  };

  /** A tag change writes the tags alone: a claim from outside stays from outside, never made the owner's by a tag. */
  const withTags = (f: FactRow, tags: string[]): Promise<FactRow> => api.metaMemory(f.key, { tags }, f.scope);

  /** Give claims a tag, each on its own; Undo takes it off exactly those it went on. */
  /** Says whether any took the tag, so the field keeps what was typed when none did. */
  const addTag = async (claims: readonly FactRow[], word: string): Promise<boolean> => {
    const which = claims.filter((f) => !(f.tags ?? []).includes(word));
    if (which.length === 0) return true;
    setBusy(true);
    const { done, failed } = await each(which, (f) => withTags(f, [...(f.tags ?? []), word]));
    setBusy(false);
    void reload();
    // Those that failed stay chosen, to try again; those tagged let go.
    choice.clear();
    for (const f of which) if (!done.includes(f)) choice.toggle(claimId(f));
    if (done.length === 0) {
      fail(reasonOf(failed[0]!));
      return false;
    }
    const undo = {
      action: {
        label: "Undo",
        run: () =>
          void each(done, (f) => withTags(f, f.tags ?? [])).then(({ failed: back }) => {
            void reload();
            if (back.length > 0) fail(reasonOf(back[0]!));
          }),
      },
    };
    const said = `Tagged ${claimsWords(done)} with “${capWords(word, 40)}”`;
    if (failed.length === 0) toast.success(said, undo);
    else toast.warning(`Tagged ${done.length} of ${which.length}; ${failed.length} failed`, { ...undo, description: reasonOf(failed[0]!) });
    return true;
  };

  /**
   * Forget. One claim: the keys go to the row beside it. Several: the list
   * stays where it was scrolled, the focus where it was. By the pointer, the
   * row sliding into its place keeps its verbs back until the pointer moves,
   * so a second press never forgets the next claim.
   */
  const forgetAll = (claims: readonly FactRow[], how: "one" | "bulk" | "pointer" = "one"): void => {
    const gone = new Set(claims.map(claimId));
    if (shown !== null && gone.has(shown)) setShown(null);
    choice.clear();
    if (how === "pointer") setSettling(true);
    forget(claims);
    if (how === "bulk") return;
    const last = Math.max(...claims.map((f) => rowIds.indexOf(claimId(f))));
    const next = rowIds.slice(last + 1).find((id) => !gone.has(id)) ?? [...rowIds].reverse().find((id) => !gone.has(id)) ?? null;
    if (next !== null) setCurrent(next);
    focusRow(next);
  };
  /** The row verbs held back after a forget by the pointer, until it moves. */
  const [settling, setSettling] = useState(false);
  /** Where the pointer last pressed in the list: the place it has to move away from. */
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const box = list.current;
    const down = (e: PointerEvent): void => {
      pressedAt.current = { x: e.clientX, y: e.clientY };
    };
    box?.addEventListener("pointerdown", down);
    return () => box?.removeEventListener("pointerdown", down);
  }, []);
  // Held back until the pointer really moves: the browser's own moves as rows slide under a still pointer do not count.
  useEffect(() => {
    if (!settling) return;
    const box = list.current;
    const go = (): void => setSettling(false);
    const move = (e: PointerEvent): void => {
      const from = pressedAt.current;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > SETTLE_PX) go();
    };
    box?.addEventListener("pointermove", move);
    box?.addEventListener("pointerleave", go);
    return () => {
      box?.removeEventListener("pointermove", move);
      box?.removeEventListener("pointerleave", go);
    };
  }, [settling]);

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
      // Its tags are not sent: unchanged, they stay as they are, whatever rules they were written under.
      const saved = await api.saveMemory(f.key, words, f.kind === "preference" ? "preference" : "fact", undefined, f.scope, f.id);
      setInline(null);
      await reload();
      // A new value is a new claim, under a new id: the keys and the pane follow it.
      const id = claimId(saved);
      setCurrent(id);
      if (shown === claimId(f)) setShown(id);
      focusRow(id);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  /**
   * The pane's form: a changed name moves the claim (nothing forgotten, its
   * provenance kept; refused onto a name already in use), then any change to
   * its words, kind or tags is saved under the new name. Undo moves it back.
   */
  const savePane = async (f: FactRow, draft: PaneDraft): Promise<void> => {
    const key = draft.key.trim();
    const value = draft.value.trim();
    if (!key || !value) return;
    setBusy(true);
    let moved: FactRow | null = null;
    try {
      // A new name is the claim moved whole (its source, trust and evidence kept), under the name KOS gives it.
      if (key !== f.key) moved = await api.renameMemory(f.key, key, f.scope);
      const now = moved ?? f;
      const tags = splitTags(draft.tags);
      const kind = now.kind === "preference" ? "preference" : "fact";
      const tagsChanged = tags.join("\u0000") !== (now.tags ?? []).join("\u0000");
      let saved = now;
      if (value !== now.value) {
        // New words are the owner's own: written as theirs, with the kind, and the tags only when they were changed.
        saved = await api.saveMemory(now.key, value, draft.kind, tagsChanged ? tags : undefined, f.scope, now.id);
      } else if (draft.kind !== kind || tagsChanged) {
        // The same words: a kind or tags changed, in one write, the claim's source and trust kept.
        saved = await api.metaMemory(now.key, { ...(tagsChanged ? { tags } : {}), ...(draft.kind !== kind ? { kind: draft.kind } : {}) }, f.scope);
      }
      setPaneEdit(null);
      await reload();
      setShown(claimId(saved));
      setCurrent(claimId(saved));
      if (moved) toast.success(`Renamed ${capWords(f.key, 40)} to ${capWords(moved.key, 40)}`, { action: { label: "Undo", run: () => void renameBack(moved!.key, f.key, f.scope) } });
      else toast.success(`Saved “${lineOf(value, 60)}”`);
    } catch (err) {
      // Renamed and then refused the rest: the rename stands, and is one press from undone.
      if (moved) {
        const back = moved;
        fail(err, { action: { label: "Undo the rename", run: () => void renameBack(back.key, f.key, f.scope) } });
        await reload();
      } else fail(err);
    } finally {
      setBusy(false);
    }
  };

  /** A rename undone: the claim moved back under its old name. */
  const renameBack = async (from: string, to: string, scope: string | undefined): Promise<void> => {
    try {
      await api.renameMemory(from, to, scope);
    } catch (err) {
      fail(err);
    }
    await reload();
  };

  const startInline = (id: string): void => {
    const f = byId.get(id);
    if (!f) return;
    setCurrent(id);
    setInline({ id, value: f.value, fact: f });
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
      if (f) forgetAll([f], "pointer");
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
  // A finger's long press on a claim: its hover's Pin, Edit and Forget and the list's Select, by the same calls.
  const held = useHeldMenu((id) => {
    const f = byId.get(id);
    if (!f) return undefined;
    return {
      label: lineOf(f.value, 60),
      items: heldItems([{ label: "Open", act: () => latest.current?.open(id) }, { label: f.pinned ? "Unpin" : "Pin", act: () => latest.current?.pin(id), disabled: busy }, { label: "Edit", act: () => latest.current?.edit(id), disabled: busy }], {
        select: () => choice.toggle(id),
        danger: [{ label: "Forget", act: () => latest.current?.forget(id), disabled: busy }],
      }),
    };
  });
  const acts = useMemo<RowActs>(
    () => ({
      hold: (id, at) => held.onHold(id, at),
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
  ) : total > (facts?.length ?? 0) ? (
    // More than one read holds: said wherever the bar is, so a missing claim is never a mystery.
    `Showing the newest ${(facts?.length ?? 0).toLocaleString("en")} of ${total.toLocaleString("en")}`
  ) : mode === "beside" && filter !== "decide" ? (
    `${shownCount.toLocaleString("en")} ${shownCount === 1 ? "claim" : "claims"}`
  ) : undefined;

  const chosen = visible.filter((f) => choice.chosen.has(claimId(f)));
  const allPinned = chosen.length > 0 && chosen.every((f) => f.pinned);
  const filterRow =
    chosen.length > 0 ? (
      <BulkBar count={chosen.length} noun={{ one: "claim", many: "claims" }} onClear={choice.clear}>
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void setPinned(chosen, !allPinned)}>
          {allPinned ? "Unpin" : "Pin"}
        </button>
        <TagVerb disabled={busy} onTag={(word) => addTag(chosen, word)} />
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => forgetAll(chosen, "bulk")}>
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
              onLeaveEdit={leaveEdit}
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
        <div ref={list} className={`mem-rows${settling ? " is-settling" : ""}`} tabIndex={-1}>
          {heldNow.length > 0 && <RecentlyForgotten held={heldNow} reload={reload} onUndo={() => setSettling(true)} />}
          {state === "loading" && <RowsLoading label="Claims" />}
          {state === "empty" && (
            <EmptyState title="Nothing remembered yet" action={newClaim}>
              KOS keeps what you tell it and what it works out, for every chat to read. Pin what should be in every conversation.
            </EmptyState>
          )}
          {state === "no-match" && <EmptyState query={{ noun: "claims", words: query, onClear: clear }} />}
          {decisionsShown.map((item) => (
            <DecisionBlock key={item.id} item={item} {...(projectNames ? { names: projectNames } : {})} onResolved={() => void reload()} />
          ))}
          {decisionsHeld > 0 && (
            <RowGroup label="More to decide">
              <Row id="more-to-decide" title={`${decisionsHeld} more to decide`} lead={<WarningIcon size={15} />} tone="warn" onOpen={() => setFilter("decide")} />
            </RowGroup>
          )}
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
                    held={held.held === id}
                    chosen={choice.chosen.has(id)}
                    choosing={choice.chosen.size > 0}
                    current={id === keyAt}
                    editing={inline?.id === id ? inline.value : null}
                    stale={inline?.id === id && staleEdit}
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
      {held.menu}
      <Modal
        open={askLeave}
        title="Leave the edit?"
        size="sm"
        onClose={() => setAskLeave(false)}
        footer={
          <SheetFoot
            onCancel={() => setAskLeave(false)}
            cancelLabel="Keep editing"
            primary={
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  setAskLeave(false);
                  setPaneEdit(null);
                }}
              >
                Discard changes
              </button>
            }
          />
        }
      >
        <p className="mem-leave-words">What you typed in this claim is not saved yet.</p>
      </Modal>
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
  hold?: (id: string, at: { x: number; y: number }) => void;
}

interface ClaimRowProps {
  id: string;
  fact: FactRow;
  subject: Subject;
  names: ReadonlyMap<string, string> | undefined;
  titles: ReadonlyMap<string, string>;
  open: boolean;
  held: boolean;
  chosen: boolean;
  /** Claims are chosen: a finger's tap chooses rather than opens. */
  choosing: boolean;
  current: boolean;
  /** The words being typed, while it is edited in place. */
  editing: string | null;
  /** Forgotten or changed elsewhere while it was being edited. */
  stale: boolean;
  busy: boolean;
  acts: RowActs;
  onChoose: (id: string, extend?: boolean) => void;
}

/** What a row's meta says: trust when not yours, who, where it applies when that is not its subject's, use, then its key. */
function metaOf(f: FactRow, subject: Subject, names: ReadonlyMap<string, string> | undefined, titles: ReadonlyMap<string, string>): ReactElement[] {
  const trust = trustOf(f.trust);
  const scope = f.scope && f.scope !== "global" && subject.id !== subjectOf({ key: f.key, scope: f.scope }, names).id ? placeWords(f.scope, names) : null;
  const used = usedWords(f.useCount);
  // Whose word it is first when it is not yours: on a narrow row it is what stays.
  return [
    ...(trust.flagged
      ? [
          <Pill key="trust" tone="warn" title={trust.hint}>
            {trust.word}
          </Pill>,
        ]
      : []),
    <span key="from">{fromWords(f, titles)}</span>,
    ...(scope ? [<span key="where">{scope}</span>] : []),
    ...(used ? [<span key="used">{used}</span>] : []),
    // The key as it is stored, last, so a narrow row cuts it rather than who said it.
    <span key="key" className="mem-row-key">
      {f.key}
    </span>,
  ];
}

const ClaimRow = memo(function ClaimRow({ id, fact: f, subject, names, titles, open, held, chosen, choosing, current, editing, stale, busy, acts, onChoose }: ClaimRowProps): ReactElement {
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
      {...(editing !== null ? { edit: <InlineEdit id={id} fact={f} value={editing} stale={stale} busy={busy} acts={acts} /> } : {})}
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
      held={held}
      {...(acts.hold ? { onHold: acts.hold } : {})}
      chosen={chosen}
      choosing={choosing}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
      onChoose={onChoose}
    />
  );
});

/** A claim's words, edited in its row: Enter saves, Escape puts them back; the line under says so, and whose it is. */
function InlineEdit({ id, fact: f, value, stale, busy, acts }: { id: string; fact: FactRow; value: string; stale: boolean; busy: boolean; acts: RowActs }): ReactElement {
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
        {stale ? (
          <span className="mem-inline-hint mem-inline-stale" role="status">
            This was forgotten or changed elsewhere. Esc closes it; your words are still here to copy.
          </span>
        ) : (
          <span className="mem-inline-hint">
            Enter saves · Esc puts it back · {fromWords(f)}
            {f.updatedAt ? (
              <>
                {" · "}
                <When at={f.updatedAt} />
              </>
            ) : null}
          </span>
        )}
      </span>
      <button type="button" className="btn btn--sm btn--primary" disabled={busy || !value.trim()} onClick={() => acts.save(id, value)}>
        Save
      </button>
    </>
  );
}

/** The bulk Tag: a press opens a field in the bar; Enter gives every chosen claim the tag. */
function TagVerb({ disabled, onTag }: { disabled: boolean; onTag: (tag: string) => Promise<boolean> }): ReactElement {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  if (!open) {
    return (
      <button type="button" className="btn btn--sm" disabled={disabled} title="An app outside KOS reads the claims tagged as it was granted, so a tag can widen who reads this." onClick={() => setOpen(true)}>
        Tag
      </button>
    );
  }
  // Refused everywhere, the field stays open with what was typed, to fix and try again.
  const add = (): void => {
    const t = word.trim();
    if (!t) return;
    void onTag(t).then((took) => {
      if (!took) return;
      setWord("");
      setOpen(false);
    });
  };
  return (
    <span className="mem-tag-verb">
      <input
        className="kos-input"
        aria-label="Tag"
        aria-description="An app outside KOS reads the claims tagged as it was granted, so a tag can widen who reads this."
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


/** Forgets still in their hold, each with its time left and its Undo: there after a reload, gone when the hold is over. */
function RecentlyForgotten({ held, reload, onUndo }: { held: readonly HeldForget[]; reload: () => Promise<void>; onUndo: () => void }): ReactElement {
  // The time left counts down while it shows.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <section className="mem-held" aria-label="Recently forgotten">
      <span className="mem-held-head">Recently forgotten</span>
      <ul className="mem-held-list">
        {held.map((h) => (
          <li key={`${h.hold}-${h.scope}`}>
            <span className="mem-held-words">“{lineOf(h.value, 80)}”</span>
            <span className="mem-held-left">{leftWords(h.until)}</span>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => {
                // The line under it slides up: its Undo waits for the pointer to move.
                onUndo();
                void restore([h.hold], `“${lineOf(h.value, 60)}”`, reload);
              }}
            >
              Undo
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How long a hold has left, in a few words: "2 min left", "under a minute left". */
export function leftWords(until: number, now = Date.now()): string {
  const min = Math.floor((until - now) / 60_000);
  return min < 1 ? "under a minute left" : `${min} min left`;
}
