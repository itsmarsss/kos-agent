import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import {
  DetailPane,
  EmptyState,
  Facts,
  FilterBar,
  heldItems,
  ListLayout,
  listState,
  PageBar,
  PageIcon,
  PaneSection,
  Pill,
  QuoteIcon,
  Row,
  RowGroup,
  RowsLoading,
  toast,
  useHeldMenu,
  useListKeys,
  usePaneMode,
  When,
  type OverflowItem,
  type SubPages,
} from "@kos/kit";
import { slugWords } from "@kos/shared";

import { api, type Conversation, type CronJob } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { lineOf, speaker } from "./claims.js";
import { useHashParam } from "./hashparams.js";
import { MemoryClaims } from "./MemoryClaims.js";
import { clearFailures } from "./memoryforget.js";
import { hrefFor } from "./routes.js";
import { scheduleWords } from "./schedule.js";
import { goTo } from "./navhistory.js";

export { MemoryDecision } from "./memorydecide.js";

/**
 * Memory, as one list page with three sub-pages: Claims (what KOS
 * believes, its open questions at their head), Notes (the pages the tidy
 * writes) and Conversations (the log it all comes from). Memory's upkeep
 * schedules and the other apps that share it are settings, in Settings,
 * Memory, where its other settings are; the bar's ⋯ goes there.
 */

type SubPage = "claims" | "pages" | "log";

const SUBPAGES: readonly (readonly [SubPage, string])[] = [
  ["claims", "Claims"],
  ["pages", "Notes"],
  ["log", "Conversations"],
];

/** Where an address's tab lands: its decisions head the claims now, and the upkeep and the apps are settings. */
export function subPageOf(tab: string | undefined): SubPage | "settings" {
  if (tab === "jobs" || tab === "callers") return "settings";
  return SUBPAGES.find(([id]) => id === tab)?.[0] ?? "claims";
}

const SETTINGS = hrefFor({ name: "settings", section: "memory" });

export function MemoryPage({ conversations = [], projectNames, onChanged }: { conversations?: Conversation[]; projectNames?: ReadonlyMap<string, string>; onChanged: () => void }): ReactElement {
  const titles = useMemo(() => new Map(conversations.map((c) => [c.id, c.title])), [conversations]);
  // A failure said here is about this page: it goes when the page does.
  useEffect(() => clearFailures, []);
  const [asked] = useHashParam("tab");
  const [sub, setSub] = useState<SubPage>(() => {
    const at = subPageOf(asked);
    return at === "settings" ? "claims" : at;
  });
  // An address that names a sub-page (a search hit, a turn's claims) opens it, here already or not; an old tab's settings go to them.
  useEffect(() => {
    if (asked === undefined) return;
    const at = subPageOf(asked);
    if (at === "settings") window.location.replace(`${SETTINGS}?find=${encodeURIComponent(asked === "jobs" ? "Upkeep" : "Other apps")}`);
    else setSub(at);
  }, [asked]);
  /**
   * Each sub-page is a link to its address; a plain press puts it on the
   * address in this entry's place, so Back from a page opened here comes back
   * to it, and a turn's claims are left behind. A new tab is the browser's.
   */
  const pages: SubPages = {
    label: "Memory",
    current: sub,
    pages: SUBPAGES.map(([id, label]) => ({ id, label, href: `${hrefFor({ name: "memory" })}?tab=${id}` })),
    onGo: (href) => {
      history.replaceState(history.state, "", href);
      const at = subPageOf(new URLSearchParams(href.slice(href.indexOf("?") + 1)).get("tab") ?? undefined);
      if (at !== "settings") setSub(at);
    },
  };
  const menu: OverflowItem[] = [{ label: "Upkeep and other apps", hint: "In Settings", act: () => goTo(SETTINGS) }];
  if (sub === "pages") return <MemoryNotes pages={pages} menu={menu} {...(projectNames ? { projectNames } : {})} />;
  if (sub === "log") return <MemoryLog pages={pages} menu={menu} titles={titles} {...(projectNames ? { projectNames } : {})} />;
  return <MemoryClaims pages={pages} menu={menu} titles={titles} {...(projectNames ? { projectNames } : {})} onChanged={onChanged} />;
}

interface SubPageProps {
  pages: SubPages;
  menu: OverflowItem[];
  projectNames?: ReadonlyMap<string, string>;
}

/** The focus back onto a row by id once the list is drawn again, as the pane shuts. */
function useFocusRow(list: RefObject<HTMLElement | null>): (id: string | null) => void {
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback(
    (id: string | null) => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const box = list.current;
        const row = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id)?.querySelector<HTMLElement>("[data-row-main]");
        (row ?? box)?.focus();
      });
    },
    [list],
  );
}

/** What brings the notes, as state: the schedule that writes them and whether it is on. Never a time that will not come. */
export function notesEmptyWords(tidy: Pick<CronJob, "enabled" | "schedule"> | null): string | undefined {
  if (!tidy) return undefined;
  return tidy.enabled ? `Memory: Tidy, ${scheduleWords(tidy.schedule)}` : "Memory: Tidy is off";
}

interface Note {
  name: string;
  path: string;
  updatedAt: number;
}

/**
 * The notes the tidy writes, one for everywhere and one per project or
 * topic, a row each; a row opens the note in the pane as text. A line
 * written as "- name: value" and edited by hand is read back as the
 * owner's own when asked.
 */
function MemoryNotes({ pages, menu, projectNames }: SubPageProps): ReactElement {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [edited, setEdited] = useState<string[]>([]);
  const [tidy, setTidy] = useState<CronJob | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [text, setText] = useState<{ name: string; markdown: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();
  const focusRow = useFocusRow(list);
  const load = useCallback(() => {
    void api.memoryReview().then(
      (r) => {
        setNotes(r.pages);
        setEdited(r.edited ?? []);
      },
      () => setNotes([]),
    );
    void api.crons().then(
      (all) => setTidy(all.find((c) => c.name === "kos.dream") ?? null),
      () => undefined,
    );
  }, []);
  useEffect(load, [load]);
  // A note the address names (a search hit): opened once, and taken off the address.
  const [named, clearNamed] = useHashParam("page");
  useEffect(() => {
    if (!named) return;
    clearNamed();
    setShown(named);
  }, [named, clearNamed]);
  useEffect(() => {
    if (shown === null) return;
    let live = true;
    void api.memoryPage(shown).then(
      (n) => {
        if (live) setText(n);
      },
      (err: unknown) => {
        if (!live) return;
        toast.error(err);
        setShown(null);
      },
    );
    return () => {
      live = false;
    };
  }, [shown]);
  const close = useCallback(() => {
    if (shown !== null) {
      setCurrent(shown);
      focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow]);
  useBackCloses(shown !== null && mode !== "beside", close);
  const ids = useMemo(() => (notes ?? []).map((n) => n.name), [notes]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && shown !== null),
    onOpen: setShown,
    onPreview: (id) => setShown((was) => (was === id ? null : id)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
  });
  const titleOf = (name: string): string => (name === "global" ? "Everywhere" : (projectNames?.get(name) ?? slugWords(name)));
  const readEdits = (name?: string): void => {
    setBusy(true);
    void api
      .importMemoryPages(name)
      .then(
        (r) => {
          const n = r.imported.reduce((sum, p) => sum + p.imported.length, 0);
          toast.success(n === 0 ? "Nothing new in the edits" : `Read ${n} ${n === 1 ? "line" : "lines"} into memory as yours`);
          load();
        },
        (err: unknown) => toast.error(err),
      )
      .finally(() => setBusy(false));
  };
  // A finger's long press on a note the owner has edited: the one thing its pane can do. Any other has only its opening, a tap.
  const held = useHeldMenu((name) =>
    edited.includes(name)
      ? {
          label: titleOf(name),
          mark: <PageIcon size={18} />,
          items: heldItems([
            { label: "Open", act: () => openRow(name) },
            { label: "Read its edits into memory", act: () => readEdits(name), disabled: busy },
          ]),
        }
      : undefined,
  );
  const openRow = (name: string): void => {
    setCurrent(name);
    setShown(name);
  };
  const state = listState(notes !== null, notes?.length ?? 0);
  const open = shown !== null && text?.name === shown ? text : null;
  return (
    <div className="mem">
      <ListLayout
        bar={<PageBar title="Memory" menu={menu} />}
        filter={
          <FilterBar
            pages={pages}
            {...(edited.length > 0
              ? {
                  tail: (
                    <button type="button" className="btn btn--sm" disabled={busy} title={`Edited since memory wrote them: ${edited.map(titleOf).join(", ")}`} onClick={() => readEdits()}>
                      Read {edited.length} edited into memory
                    </button>
                  ),
                }
              : {})}
          />
        }
        mode={mode}
        pane={
          open && (
            <DetailPane
              title={titleOf(open.name)}
              mark={
                <span className="list-row-tile" data-tone="accent">
                  <PageIcon size={15} />
                </span>
              }
              sub={`memory/${open.name}.md`}
              backLabel="Memory"
              onClose={close}
              {...(edited.includes(open.name)
                ? {
                    primary: (
                      <button type="button" className="btn btn--primary" disabled={busy} onClick={() => readEdits(open.name)}>
                        Read its edits into memory
                      </button>
                    ),
                  }
                : {})}
            >
              <PaneSection>
                <pre className="mem-note">{open.markdown}</pre>
              </PaneSection>
            </DetailPane>
          )
        }
      >
        <div ref={list} className="mem-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Notes" />}
          {state === "empty" && <EmptyState
              title="No notes yet"
              action={
                <a className="btn btn--sm" href="#/settings/memory">
                  Memory settings
                </a>
              }
            >
              {notesEmptyWords(tidy)}
            </EmptyState>}
          {notes && notes.length > 0 && (
            <RowGroup title="Notes" count={notes.length}>
              {notes.map((n) => (
                <Row
                  key={n.name}
                  id={n.name}
                  title={titleOf(n.name)}
                  lead={<PageIcon size={15} />}
                  tone="accent"
                  meta={[n.path, edited.includes(n.name) && "Edited since memory wrote it"]}
                  time={<When at={n.updatedAt} />}
                  open={n.name === shown}
                  current={n.name === keyAt}
                  onFocus={setCurrent}
                  onOpen={openRow}
                  {...held.row(n.name)}
                />
              ))}
            </RowGroup>
          )}
          {held.menu}
        </div>
      </ListLayout>
    </div>
  );
}

interface LogEvent {
  id: number;
  ts: number;
  role: string;
  text: string;
  projectSlug: string | null;
  conversationId: string | null;
  caller: string;
  trust: string;
  shadowed: boolean;
}

/** The lines of the log read at once; a search narrows them. */
const LOG_MOST = 100;
/** The most of one line a pane shows: the log keeps the rest. */
const LINE_MOST = 4000;

/**
 * Every message in and out, kept, and searched by words and by meaning at
 * once: a row each, the newest first. A faded row has dropped out of its
 * chat's view and is still kept here; one from outside says who sent it.
 */
function MemoryLog({ pages, menu, titles, projectNames }: SubPageProps & { titles: ReadonlyMap<string, string> }): ReactElement {
  const [events, setEvents] = useState<LogEvent[] | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();
  const focusRow = useFocusRow(list);
  useEffect(() => {
    let live = true;
    const handle = setTimeout(
      () => {
        void api.memoryLog(query.trim() || undefined, LOG_MOST).then(
          (r) => {
            if (live) setEvents(r.events);
          },
          () => {
            if (live) setEvents([]);
          },
        );
      },
      query ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(handle);
    };
  }, [query]);
  const ids = useMemo(() => (events ?? []).map((e) => String(e.id)), [events]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const open = shown === null ? undefined : events?.find((e) => String(e.id) === shown);
  const close = useCallback(() => {
    if (shown !== null) {
      setCurrent(shown);
      focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow]);
  useBackCloses(open !== undefined && mode !== "beside", close);
  const openChat = (id: string): void => {
    goTo(hrefFor({ name: "chats", id }));
  };
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && open),
    onOpen: setShown,
    onPreview: (id) => setShown((was) => (was === id ? null : id)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
    verbs: {
      o: (id) => {
        const e = events?.find((x) => String(x.id) === id);
        const chat = e && chatOf(e);
        if (chat) openChat(chat);
      },
    },
  });
  const chatTitle = (id: string): string => titles.get(id) ?? "An archived or deleted chat";
  /** A KOS chat to open; an outside app's conversation is its own, with nothing here to open. */
  const chatOf = (e: LogEvent): string | null => (e.conversationId && !e.conversationId.startsWith("caller:") ? e.conversationId : null);
  const place = (slug: string): string => projectNames?.get(slug) ?? slugWords(slug);
  const openRow = (id: string): void => {
    setCurrent(id);
    setShown(id);
  };
  // A finger's long press on a line said in a KOS chat: the way to that chat. One said elsewhere has only its opening, a tap.
  const held = useHeldMenu((id) => {
    const e = events?.find((x) => String(x.id) === id);
    const chat = e && chatOf(e);
    return e && chat ? { label: lineOf(e.text, 120), mark: <QuoteIcon size={18} />, items: heldItems([{ label: "Open", act: () => openRow(id) }, { label: "Open the chat", act: () => openChat(chat) }]) } : undefined;
  });
  const state = listState(events !== null, query ? 1 : (events?.length ?? 0), events?.length ?? 0);
  return (
    <div className="mem">
      <ListLayout
        bar={<PageBar title="Memory" search={{ value: query, onChange: setQuery, noun: "what was said", onEscape: () => focusRow(keyAt) }} menu={menu} />}
        filter={<FilterBar pages={pages} {...(mode === "beside" && events ? { tail: query ? `${events.length} found` : `The newest ${events.length}` } : {})} />}
        mode={mode}
        pane={
          open && (
            <DetailPane
              title={`${open.trust === "external" ? open.caller : speaker(open.role)}, ${chatOf(open) ? chatTitle(chatOf(open)!) : open.conversationId ? "its own conversation" : "no chat"}`}
              mark={
                <span className="list-row-tile" data-tone={open.trust === "external" ? "warn" : "muted"}>
                  <QuoteIcon size={15} />
                </span>
              }
              sub={<When at={open.ts} />}
              backLabel="Memory"
              onClose={close}
              {...(chatOf(open)
                ? {
                    primary: (
                      <button type="button" className="btn btn--primary" onClick={() => openChat(chatOf(open)!)}>
                        Open the chat
                      </button>
                    ),
                  }
                : {})}
            >
              <PaneSection>
                <p className="mem-whole">{open.text.length > LINE_MOST ? `${open.text.slice(0, LINE_MOST)}…` : open.text}</p>
              </PaneSection>
              <PaneSection>
                <Facts
                  facts={[
                    { label: "Said by", value: open.trust === "external" ? `${open.caller}, from outside KOS` : speaker(open.role) },
                    ...(open.projectSlug ? [{ label: "Project", value: place(open.projectSlug) }] : []),
                    {
                      label: "Trust",
                      value:
                        open.trust === "external" ? (
                          <Pill tone="warn" title="Text from outside KOS: read it with care">
                            Outside text
                          </Pill>
                        ) : (
                          <Pill tone="muted">{open.trust === "owner" ? "Yours" : "KOS's"}</Pill>
                        ),
                    },
                    { label: "In its chat", value: open.shadowed ? "Out of its view, kept here" : "In view" },
                  ]}
                />
              </PaneSection>
            </DetailPane>
          )
        }
      >
        <div ref={list} className="mem-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Conversations" />}
          {state === "empty" && <EmptyState title="Nothing said yet" />}
          {state === "no-match" && <EmptyState query={{ noun: "messages", words: query, onClear: () => setQuery("") }} />}
          {events && events.length > 0 && (
            <RowGroup title={query ? "Found" : "Latest"} count={events.length}>
              {events.map((e) => (
                <Row
                  key={e.id}
                  id={String(e.id)}
                  label={`${speaker(e.role)}: ${lineOf(e.text, 120)}`}
                  title={lineOf(e.text, 300)}
                  lead={<QuoteIcon size={15} />}
                  tone={e.trust === "external" ? "warn" : "muted"}
                  meta={[
                    e.trust === "external" ? (
                      <Pill key="who" tone="warn" title="Text from outside KOS: read it with care">
                        via {e.caller}
                      </Pill>
                    ) : (
                      speaker(e.role)
                    ),
                    e.projectSlug && place(e.projectSlug),
                    chatOf(e) ? chatTitle(chatOf(e)!) : e.conversationId && "its own conversation",
                  ]}
                  time={<When at={e.ts} />}
                  {...(e.shadowed ? { className: "is-shadowed" } : {})}
                  open={String(e.id) === shown}
                  current={String(e.id) === keyAt}
                  onFocus={setCurrent}
                  onOpen={openRow}
                  {...held.row(String(e.id))}
                />
              ))}
            </RowGroup>
          )}
          {held.menu}
        </div>
      </ListLayout>
    </div>
  );
}
