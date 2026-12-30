import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  Card,
  Count,
  EmptyState,
  FilterBar,
  heldItems,
  hintWords,
  ListLayout,
  listState,
  NewButton,
  PageBar,
  ease,
  Row,
  RowGroup,
  RowsLoading,
  toast,
  useHeldMenu,
  useListKeys,
  usePageArrive,
  usePaneMode,
  When,
  type ChipOption,
} from "@kos/kit";
import { m } from "motion/react";
import type { SecretSummary, VaultStatus } from "@kos/shared";

import { useBackCloses } from "./backcloses.js";
import { useHashParam } from "./hashparams.js";
import { hrefFor } from "./routes.js";
import { deleteSecret, deleteWords, SecretPane } from "./secretpane.js";
import { ConfirmRow } from "./kit.js";
import { KIND_LOOK, SecretMark } from "./secretparts.js";
import { refusal, secretsApi, SecretsError } from "./secrets.js";
import { SecretSheet } from "./SecretSheet.js";
import { SetupForm } from "./VaultGate.js";
import { VaultLocked } from "./VaultUnlock.js";
import { inUse, KIND_FILTERS, kindCounts, opensByPassphrase, secretShown, whereWords, withSecret, type KindFilter } from "./secretstate.js";
import { goTo } from "./navhistory.js";

/**
 * Secrets: the passwords, cards and keys KOS uses without seeing them.
 *
 * The vault's state is the page's. Locked, the page is where it is unlocked
 * (VaultUnlock.tsx), over the env file's secrets, the only ones it can list;
 * the bar's chip puts the focus in the passphrase. Open, it is a row a
 * secret, by its label, its hint and where it may be used; a row opens its
 * pane. Values go in and never come back out, but by a reveal with a
 * step-up. How the vault opens, its key, passphrase, unlock at login and
 * Wipe are in Settings, Security, where the open chip goes.
 */

const SECURITY = hrefFor({ name: "settings", section: "security" });

export function SecretsPage({ conversations = [] }: { conversations?: readonly { id: string; title: string }[] }): ReactElement {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [secrets, setSecrets] = useState<SecretSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  /** Whose pane is open, and whether it opened on its label and values to change: its row's Edit alone asks for that. */
  const [pane, setPane] = useState<{ id: string; edit: boolean } | null>(null);
  const shown = pane?.id ?? null;
  const setShown = useCallback((id: string | null, edit = false): void => setPane(id === null ? null : { id, edit }), []);
  const [current, setCurrent] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** Opened from this page: the list arrives in the lock's place, rather than being there at once as on a visit. */
  const [justOpened, setJustOpened] = useState(false);
  const arrives = usePageArrive();
  const list = useRef<HTMLDivElement>(null);
  const lock = useRef<HTMLElement>(null);
  const mode = usePaneMode();

  /** The vault and its secrets read again; says whether it could be. */
  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const s = await secretsApi.status();
      setStatus(s);
      setSecrets(await secretsApi.list());
      setError(null);
      return true;
    } catch (err) {
      setError(refusal(err));
      return false;
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const all = useMemo(() => secrets ?? [], [secrets]);
  const rows = useMemo(() => all.filter((s) => secretShown(s, filter, query)), [all, filter, query]);
  const ids = useMemo(() => rows.map((s) => s.handle), [rows]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const open = shown === null ? undefined : rows.find((s) => s.handle === shown);
  const ready = status?.state === "ready";

  // A secret the address names (a search hit): its pane, once the list has it.
  const [asked, clearAsked] = useHashParam("open");
  useEffect(() => {
    if (!asked || !secrets?.some((s) => s.handle === asked)) return;
    clearAsked();
    setFilter("all");
    setQuery("");
    setCurrent(asked);
    setShown(asked);
  }, [asked, secrets, clearAsked]);

  /** The focus onto a row, once the list is drawn again. */
  const focusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), []);
  const focusRow = useCallback((id: string | null): void => {
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      const box = list.current;
      const row = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id)?.querySelector<HTMLElement>("[data-row-main]");
      (row ?? box)?.focus();
    });
  }, []);
  /** The pane's say before it is left: an edit with something typed asks to discard it first. */
  const leaving = useRef<((then: () => void) => boolean) | null>(null);
  const leave = useCallback((then: () => void): void => {
    if (!leaving.current?.(then)) then();
  }, []);
  // Shut, the pane gives the focus back to its row; on a phone the row is tapped again, never focused for a keyboard that is not there.
  const close = useCallback((): void => {
    leave(() => {
      if (shown !== null) {
        setCurrent(shown);
        if (mode !== "page") focusRow(shown);
      }
      setShown(null);
    });
  }, [shown, setShown, focusRow, mode, leave]);
  /** Another row in the pane, once what is typed in this one is kept or let go. */
  const show = useCallback((id: string | null, edit = false): void => leave(() => setShown(id, edit)), [leave, setShown]);
  useBackCloses(open !== undefined && mode !== "beside", close);
  // Filtered out, or gone (deleted, the vault locked), a row's pane shuts with it.
  useEffect(() => {
    if (shown !== null && secrets !== null && !ids.includes(shown)) setShown(null);
  }, [shown, setShown, ids, secrets]);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && open !== undefined),
    onOpen: (id) => openRow(id),
    onPreview: (id) => (id === shown ? close() : show(id)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
  });

  // An answer older than what the page holds (two saves crossing) is not drawn over the newer.
  const changed = useCallback(
    (next: SecretSummary) =>
      setSecrets((was) => {
        const held = was?.find((s) => s.handle === next.handle)?.version;
        return held !== undefined && next.version !== undefined && held > next.version ? was : withSecret(was ?? [], next);
      }),
    [],
  );
  /**
   * A change made from the version it was made over. Refused as stale (the
   * secret changed since, in another tab, the CLI, an approval's grant), the
   * page reads the list again and hands the secret as it is now with the
   * refusal, so the pane can say what changed and save again over it.
   */
  const patch = useCallback(
    async (handle: string, change: Parameters<typeof secretsApi.update>[1], expected: number | undefined): Promise<SecretSummary> => {
      try {
        const saved = await secretsApi.update(handle, change, expected);
        changed(saved);
        return saved;
      } catch (err) {
        if (err instanceof SecretsError && err.status === 409) {
          const all = await secretsApi.list().catch(() => null);
          if (all) setSecrets(all);
          const fresh = all?.find((s) => s.handle === handle);
          if (fresh) err.fresh = fresh;
        }
        throw err;
      }
    },
    [changed],
  );
  const deleted = useCallback(
    (handle: string) => {
      const at = ids.indexOf(handle);
      const next = ids[at + 1] ?? ids[at - 1] ?? null;
      setSecrets((was) => (was ?? []).filter((s) => s.handle !== handle));
      setShown(null);
      setCurrent(next);
      if (mode !== "page") focusRow(next);
    },
    [ids, mode, focusRow],
  );
  /** The list is read before the lock goes, so it takes the lock's place whole. */
  const unlocked = async (opened: VaultStatus): Promise<void> => {
    const now = await secretsApi.list().catch((err: unknown) => {
      setError(refusal(err));
      return null;
    });
    if (now) setSecrets(now);
    setJustOpened(true);
    setStatus(opened);
    focusRow(null);
  };

  const counts = kindCounts(all, query);
  const chips: ChipOption<KindFilter>[] = KIND_FILTERS.filter(([f]) => f === "all" || f === filter || counts[f] > 0).map(([f, words]) => [f, <>{words} <Count n={counts[f]} /></>] as const);
  const vault = rows.filter((s) => s.source === "vault");
  const env = rows.filter((s) => s.source === "env");
  const state = listState(secrets !== null, all.length, rows.length);

  const locked = status?.state === "locked";
  const toPassphrase = (): void => lock.current?.querySelector<HTMLInputElement>("[data-secret]")?.focus();
  const bar = (
    <PageBar
      title="Secrets"
      // On a phone the chips count them, and a group that is only some of them: the title and the vault's state keep the bar's room.
      {...(ready && secrets && mode !== "page" ? { count: all.length } : {})}
      {...(ready ? { status: { tone: "live", word: mode === "page" ? "Open" : "Vault open", onPress: () => goTo(SECURITY) } } : {})}
      {...(locked ? { status: { tone: "needs", word: mode === "page" ? "Locked" : "Vault locked", ...(opensByPassphrase(status) ? { onPress: toPassphrase } : {}) } } : {})}
      {...(locked ? {} : { search: { value: query, onChange: setQuery, noun: "secrets", onEscape: () => focusRow(keyAt) } })}
      primary={ready && <NewButton label="New secret" onClick={() => setAdding(true)} />}
    />
  );
  const openRow = (id: string, edit = false): void => {
    setCurrent(id);
    show(id, edit);
  };
  /** A phone's long press, on one the vault keeps: what its pane can do, and no more. Its values are shown in the pane alone, past the step-up it asks there. */
  const held = useHeldMenu((id) => {
    const s = all.find((one) => one.handle === id);
    if (!s || s.source === "env") return undefined;
    return {
      label: s.label,
      mark: <SecretMark kind={s.kind} />,
      items: heldItems([
        { label: "Open", act: () => openRow(id) },
        { label: "Edit", act: () => openRow(id, true) },
      ]),
      rows: <ConfirmRow label="Delete" confirmLabel="Delete for good" text={deleteWords(s)} onConfirm={() => deleteSecret(s, deleted)} />,
    };
  });
  const row = (s: SecretSummary): ReactElement => (
    <Row
      key={s.handle}
      id={s.handle}
      title={s.label}
      lead={KIND_LOOK[s.kind].icon}
      tone={KIND_LOOK[s.kind].tone}
      meta={[
        s.hint && <span className="kos-mono">{hintWords(s.hint)}</span>,
        inUse(s) ? whereWords(s.use) : <span className="secret-unused">{whereWords(s.use)}</span>,
        s.source === "env" && "env file",
      ]}
      {...(s.lastUsedAt ? { time: <When at={s.lastUsedAt} /> } : {})}
      open={s.handle === shown}
      current={s.handle === keyAt}
      onFocus={setCurrent}
      onOpen={(id) => openRow(id)}
      {...(mode === "page" ? held.row(s.handle) : {})}
    />
  );

  return (
    <div className="secrets">
      <ListLayout
        bar={bar}
        mode={mode}
        {...(!locked && (state === "rows" || state === "no-match") ? { filter: <FilterBar chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }} /> } : {})}
        pane={
          open &&
          status && (
            <SecretPane
              key={open.handle}
              secret={open}
              status={status}
              conversations={conversations}
              taken={all.filter((s) => s.source === "vault" && s.handle !== open.handle).map((s) => s.label)}
              onClose={close}
              onChanged={changed}
              patch={patch}
              reread={refresh}
              onDeleted={deleted}
              leaving={leaving}
              edit={pane?.edit === true}
            />
          )
        }
      >
        <m.div key={locked ? "locked" : "list"} ref={list} className="secret-rows" tabIndex={-1} {...(justOpened ? arrives : {})} transition={ease}>
          {error && (
            <p className="ops-alert ops-alert--err" role="alert">
              {error}
            </p>
          )}
          {status?.state === "absent" && (
            <Card title="Set up the vault">
              <SetupForm
                onDone={(made) => {
                  setStatus(made);
                  void refresh();
                }}
              />
            </Card>
          )}
          {locked && <VaultLocked status={status} onDone={unlocked} autoFocus={mode !== "page"} boxRef={lock} />}
          {state === "loading" && <RowsLoading label="Secrets" />}
          {state === "empty" && ready && (
            <EmptyState
              title="No secrets yet"
              action={
                <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
                  New secret
                </button>
              }
            />
          )}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "secrets",
                words: query,
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                },
              }}
            />
          )}
          {vault.length > 0 && (
            <RowGroup title="In the vault" count={vault.length} said={vault.length === counts[filter]}>
              {vault.map(row)}
            </RowGroup>
          )}
          {held.menu}
          {env.length > 0 && (
            <RowGroup title="From the env file" count={env.length} said={env.length === counts[filter]}>
              {env.map(row)}
            </RowGroup>
          )}
        </m.div>
      </ListLayout>
      <SecretSheet
        open={adding}
        conversations={conversations}
        taken={all.filter((s) => s.source === "vault").map((s) => s.label)}
        onClose={() => setAdding(false)}
        onSaved={(made) => {
          setAdding(false);
          toast.success(`Added ${made.label}`);
          void refresh().then(() => {
            setFilter("all");
            setQuery("");
            setCurrent(made.handle);
            setShown(made.handle);
          });
        }}
      />
    </div>
  );
}
