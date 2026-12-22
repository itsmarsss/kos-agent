import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import {
  Card,
  clearSecretValues,
  Count,
  EmptyState,
  FilterBar,
  hintWords,
  IconButton,
  ListLayout,
  listState,
  PageBar,
  PlusIcon,
  readSecretValues,
  Row,
  RowGroup,
  RowsLoading,
  SecretField,
  takeSecretValues,
  toast,
  useListKeys,
  usePaneMode,
  When,
  type ChipOption,
  type PageBarProps,
} from "@kos/kit";
import type { SecretSummary, VaultStatus } from "@kos/shared";

import { useBackCloses } from "./backcloses.js";
import { useHashParam } from "./hashparams.js";
import { hrefFor } from "./routes.js";
import { SecretPane } from "./secretpane.js";
import { KIND_LOOK, MISMATCH, typedTwice } from "./secretparts.js";
import { refusal, secretsApi, SecretsError } from "./secrets.js";
import { SecretSheet } from "./SecretSheet.js";
import { inUse, KIND_FILTERS, kindCounts, opensByPassphrase, scrubbedWords, secretShown, unlocksWords, whereWords, withSecret, type KindFilter } from "./secretstate.js";

/**
 * Secrets: the passwords, cards and keys KOS uses without seeing them.
 *
 * The vault's state is the page's: the bar's chip says open or locked, and
 * its details card says how it opens and, while locked, takes the
 * passphrase. Then a row a secret, by its label, its hint and where it may
 * be used; a row opens its pane. Values go in and never come back out, but
 * by a reveal with a step-up. Locked, nothing that needs the vault works:
 * the page says why, with Unlock, and lists only the env file's secrets.
 * Its key, passphrase, unlock at login and Wipe are in Settings, Security.
 */

const SECURITY = hrefFor({ name: "settings", section: "security" });

export function SecretsPage({ conversations = [] }: { conversations?: readonly { id: string; title: string }[] }): ReactElement {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [secrets, setSecrets] = useState<SecretSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const s = await secretsApi.status();
      setStatus(s);
      setSecrets(await secretsApi.list());
      setError(null);
    } catch (err) {
      setError(refusal(err));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Locked when the page is first drawn: the card that unlocks it opens, saying why nothing works.
  const toldLocked = useRef(false);
  useEffect(() => {
    if (status === null || toldLocked.current) return;
    toldLocked.current = true;
    if (status.state === "locked") setCardOpen(true);
  }, [status]);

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
  }, [shown, focusRow, mode, leave]);
  /** Another row in the pane, once what is typed in this one is kept or let go. */
  const show = useCallback((id: string | null): void => leave(() => setShown(id)), [leave]);
  useBackCloses(open !== undefined && mode !== "beside", close);
  // Filtered out, or gone (deleted, the vault locked), a row's pane shuts with it.
  useEffect(() => {
    if (shown !== null && secrets !== null && !ids.includes(shown)) setShown(null);
  }, [shown, ids, secrets]);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && open !== undefined),
    onOpen: show,
    onPreview: (id) => (id === shown ? close() : show(id)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
  });

  /** The secrets as last read or answered, for a change sent after another and an Undo from a pane since shut. */
  const held = useRef<SecretSummary[] | null>(null);
  held.current = secrets;
  const changed = useCallback((next: SecretSummary) => {
    held.current = withSecret(held.current ?? [], next);
    setSecrets((was) => withSecret(was ?? [], next));
  }, []);
  const read = useCallback((handle: string) => held.current?.find((s) => s.handle === handle), []);
  /**
   * One change at a time, each from the version the page holds once the one
   * before it is answered. One refused as stale (the secret changed since,
   * in another tab or by an approval) has the page read again and says so.
   */
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const patch = useCallback(
    async (handle: string, change: Parameters<typeof secretsApi.update>[1]): Promise<SecretSummary> => {
      const sent = writes.current.then(() => secretsApi.update(handle, change, read(handle)?.version));
      writes.current = sent.catch(() => undefined);
      try {
        const saved = await sent;
        changed(saved);
        return saved;
      } catch (err) {
        if (!(err instanceof SecretsError) || err.status !== 409) throw err;
        void refresh();
        throw new Error(`${refusal(err)}. It is read again; nothing was changed.`);
      }
    },
    [read, changed, refresh],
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
  const unlocked = (opened: VaultStatus): void => {
    setCardOpen(false);
    setStatus(opened);
    toast.success("Vault open", { description: "KOS can fill from it again." });
    void refresh();
  };

  const counts = kindCounts(all, query);
  const chips: ChipOption<KindFilter>[] = KIND_FILTERS.filter(([f]) => f === "all" || f === filter || counts[f] > 0).map(([f, words]) => [f, <>{words} <Count n={counts[f]} /></>] as const);
  const vault = rows.filter((s) => s.source === "vault");
  const env = rows.filter((s) => s.source === "env");
  const state = listState(secrets !== null, all.length, rows.length);

  const notReady = status?.state === "locked" ? "New secret: unlock the vault first" : "New secret: set up the vault first";
  const bar = (
    <PageBar
      title="Secrets"
      // On a phone the group's head counts them: the title and the vault's state keep the bar's room.
      {...(ready && secrets && mode !== "page" ? { count: all.length } : {})}
      {...barState(status, unlocked, mode === "page")}
      detailsOpen={cardOpen}
      onDetailsOpen={setCardOpen}
      search={{ value: query, onChange: setQuery, noun: "secrets", onEscape: () => focusRow(keyAt) }}
      primary={
        // On a phone a + at the bar's end, so the title and the vault's state keep their room.
        mode === "page" ? (
          <IconButton label={ready ? "New secret" : notReady} disabled={!ready} onClick={() => setAdding(true)}>
            <PlusIcon size={16} title="" />
          </IconButton>
        ) : (
          <button type="button" className="btn btn--primary" disabled={!ready} {...(ready ? {} : { title: notReady })} onClick={() => setAdding(true)}>
            New secret
          </button>
        )
      }
    />
  );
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
        s.source === "env" && "From the env file",
      ]}
      {...(s.lastUsedAt ? { time: <When at={s.lastUsedAt} /> } : {})}
      open={s.handle === shown}
      current={s.handle === keyAt}
      onFocus={setCurrent}
      onOpen={(id) => {
        setCurrent(id);
        show(id);
      }}
    />
  );

  return (
    <div className="secrets">
      <ListLayout
        bar={bar}
        mode={mode}
        {...(state === "rows" || state === "no-match" ? { filter: <FilterBar chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }} {...(mode === "beside" ? { tail: "KOS never sees a value" } : {})} /> } : {})}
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
              read={read}
              onDeleted={deleted}
              leaving={leaving}
            />
          )
        }
      >
        <div ref={list} className="secret-rows" tabIndex={-1}>
          {error && (
            <p className="ops-alert ops-alert--err" role="alert">
              {error}
            </p>
          )}
          {status?.state === "absent" && (
            <SetupCard
              onDone={(made) => {
                setStatus(made);
                void refresh();
              }}
            />
          )}
          {status?.state === "locked" && (
            <EmptyState
              title="The vault is locked"
              action={
                <button type="button" className="btn btn--primary" onClick={() => setCardOpen(true)}>
                  {opensByPassphrase(status) ? "Unlock" : "Why it is locked"}
                </button>
              }
            >
              KOS cannot fill a password, card or key until it is open. Chats that need one wait and ask.
            </EmptyState>
          )}
          {state === "loading" && <RowsLoading label="Secrets" />}
          {state === "empty" && ready && (
            <EmptyState
              title="No secrets yet"
              action={
                <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
                  New secret
                </button>
              }
            >
              Logins, cards and keys KOS fills in for you without ever seeing them.
            </EmptyState>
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
            <RowGroup title="In the vault" count={vault.length}>
              {vault.map(row)}
            </RowGroup>
          )}
          {env.length > 0 && (
            <RowGroup title="From the env file" count={env.length}>
              {env.map(row)}
            </RowGroup>
          )}
        </div>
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

/** The bar's chip and details card for the vault as it stands: open, or locked with the way to open it. On a phone the chip says it in one word, so the title keeps its room. */
function barState(status: VaultStatus | null, onUnlocked: (s: VaultStatus) => void, short: boolean): Pick<PageBarProps, "status" | "details"> {
  if (!status || status.state === "absent") return {};
  const elsewhere = { label: "Its key", value: <a className="link" href={SECURITY}>Settings, Security</a> };
  if (status.state === "ready") {
    return {
      status: { tone: "live", word: short ? "Open" : "Vault open", opensDetails: true },
      details: {
        about: "KOS fills these in without ever seeing them: a value goes from the vault to the page it is typed into.",
        facts: [{ label: "Opens", value: unlocksWords(status) }, { label: "Hidden", value: scrubbedWords(status.scrubbed) }, elsewhere],
      },
    };
  }
  return {
    status: { tone: "needs", word: short ? "Locked" : "Vault locked", opensDetails: true },
    details: {
      about: "KOS cannot fill a password, card or key until it is open. Until then KOS hides these values in what it writes by matching their shape, not the exact text. Names stay hidden while locked: they are encrypted with the vault.",
      facts: [{ label: "Opens", value: unlocksWords(status) }, elsewhere],
      children: <UnlockForm status={status} onDone={onUnlocked} />,
    },
  };
}

/** The passphrase, in the details card: read, and cleared only once it has worked, so a failed try keeps what was typed. */
function UnlockForm({ status, onDone }: { status: VaultStatus; onDone: (s: VaultStatus) => void }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mac = status.devices?.[0]?.name;
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = e.currentTarget;
    const { passphrase } = readSecretValues(form);
    if (!passphrase) return setError("Type the passphrase.");
    setBusy(true);
    try {
      const opened = await secretsApi.unlock(passphrase);
      clearSecretValues(form);
      setError(null);
      onDone(opened);
    } catch (err) {
      setError(refusal(err));
      // Kept for a retry (KOS restarting, say), and selected, so a mistyped one is typed over rather than added to.
      form.querySelector<HTMLInputElement>("input[data-secret]")?.select();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="secret-unlock">
      {status.problem && (
        <p className="secret-warn" role="alert">
          {status.problem}
        </p>
      )}
      {status.atLogin && <p className="secret-warn">{status.atLogin}</p>}
      {opensByPassphrase(status) && (
        <form aria-label="Unlock the vault" data-autofocus="" onSubmit={(e) => void submit(e)} autoComplete="off">
          {mac && <p className="hint">KOS for Mac on {mac} opens the vault when it connects; until then, or if it cannot, type the passphrase.</p>}
          <div className="secret-reveal-row">
            <SecretField label="Passphrase" name="passphrase" />
            <button type="submit" className="btn btn--primary" disabled={busy}>
              Unlock
            </button>
          </div>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

/** No vault yet: made here, with a passphrase or a key file. */
function SetupCard({ onDone }: { onDone: (s: VaultStatus) => void }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (!typedTwice(e.currentTarget, "passphrase", "again")) return setError(MISMATCH);
    const { passphrase } = takeSecretValues(e.currentTarget);
    setError(null);
    setBusy(true);
    try {
      const made = await secretsApi.init(passphrase);
      toast.success("Vault made", { description: passphrase ? "It locks after each start until you type the passphrase." : "A key file opens it when KOS starts." });
      onDone(made);
    } catch (err) {
      setError(refusal(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Set up the vault">
      <form className="secret-gate-form" onSubmit={(e) => void submit(e)} autoComplete="off">
        <p className="hint">
          Secrets are kept encrypted on this computer, outside the workspace. Without a passphrase, a key file beside the vault opens it when KOS starts. With one, there is no key file: the vault stays locked after each start until you type it, and a forgotten passphrase loses every secret.
        </p>
        <div className="secret-gate-row">
          <SecretField label="Passphrase (optional)" name="passphrase" newPassword />
          <SecretField label="Type it again" name="again" newPassword />
          <button type="submit" className="btn btn--primary" disabled={busy}>
            Create vault
          </button>
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Card>
  );
}
