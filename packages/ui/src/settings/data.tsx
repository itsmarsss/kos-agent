import { useInstantSetting, type InstantControl } from "@kos/kit";
import type { VaultStatus } from "@kos/shared";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { useKept } from "../resource.js";
import { api, type AccountView, type Behaviour, type HostFacts, type PairedDevice, type SettingsPayload, type Status } from "../api.js";
import { secretsApi } from "../secrets.js";
import { socket } from "../socket.js";
import { UNKNOWN_HOST } from "./scope.js";

/**
 * What every tab of Settings reads, read once for the page: the settings
 * themselves, Behaviour's numbers, where KOS runs, and the state the rail
 * and General's Needs you show (accounts that need a sign-in, the vault,
 * devices, whether KOS is halted).
 */
export interface SettingsData {
  payload: SettingsPayload;
  reload: () => void;
  host: HostFacts;
  status: Status | null;
  reloadStatus: () => void;
  /** Behaviour as kept, its defaults and each number's range; null until read. */
  how: Behaviour | null;
  defaults: Behaviour | null;
  limits: Record<string, [number, number]>;
  /** Writes one of Behaviour's values alone, the host keeping the rest; resolves to what was kept. */
  saveHow: <K extends keyof Behaviour>(key: K, value: Behaviour[K]) => Promise<Behaviour[K]>;
  vault: VaultStatus | null;
  reloadVault: () => void;
  /** The connected accounts, kept live as their standing changes; null until read. */
  accounts: AccountView[] | null;
  devices: PairedDevice[] | null;
  /** The owner asked to see what this host leaves out. */
  showHidden: boolean;
  setShowHidden: (on: boolean) => void;
}

const Ctx = createContext<SettingsData | null>(null);

/** Where KOS runs and whether the owner asked to see what it leaves out; a Mac host outside the Settings page (a panel's own test). */
export function useScope(): { host: HostFacts; showHidden: boolean } {
  const data = useContext(Ctx);
  return data ? { host: data.host, showHidden: data.showHidden } : { host: UNKNOWN_HOST, showHidden: false };
}

export function useSettings(): SettingsData {
  const data = useContext(Ctx);
  if (!data) throw new Error("useSettings outside the Settings page");
  return data;
}

const SHOW_HIDDEN_KEY = "kos.settings.showHidden";

function readShowHidden(): boolean {
  try {
    return localStorage.getItem(SHOW_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** What `useSettingsData` gives the page. */
export interface SettingsRead {
  /** What the tabs share; `null` while the settings themselves are unread. */
  data: SettingsData | null;
  error: string | null;
  /** What is drawn was kept from an earlier visit, and KOS has not answered for it on this one: nothing is edited from it. */
  stale: boolean;
  /** The read behind a kept copy failed. */
  failed: boolean;
  retry: () => void;
}

/** Reads what the tabs share, and gives it to them. */
export function useSettingsData(): SettingsRead {
  // Kept between visits (resource.ts): Settings opens on what it last read, and reads again behind it.
  const [payload, setPayload] = useKept<SettingsPayload | null>("settings:payload", null);
  const [error, setError] = useState<string | null>(null);
  // Whether KOS answered for the settings since this page opened: until it does, a kept copy is only something to look at.
  const [confirmed, setConfirmed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useKept<Status | null>("settings:status", null);
  const [how, setHowState] = useKept<Behaviour | null>("settings:behaviour", null);
  const [defaults, setDefaults] = useKept<Behaviour | null>("settings:behaviour-defaults", null);
  const [limits, setLimits] = useKept<Record<string, [number, number]>>("settings:behaviour-limits", {});
  const [vault, setVault] = useKept<VaultStatus | null>("settings:vault", null);
  const [accounts, setAccounts] = useKept<AccountView[] | null>("settings:accounts", null);
  const [devices, setDevices] = useKept<PairedDevice[] | null>("settings:devices", null);
  const [showHidden, setShowHiddenState] = useState(readShowHidden);
  const howRef = useRef<Behaviour | null>(how);
  const howSaves = useRef(0);
  // Per value, the newest save the host has answered: an older answer landing after it is stale.
  const howAnswered = useRef<Partial<Record<keyof Behaviour, number>>>({});

  const reload = useCallback(() => {
    void api.settings().then(
      (r) => {
        setPayload(r);
        setError(null);
        setConfirmed(true);
        setFailed(false);
      },
      (err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
        setFailed(true);
      },
    );
  }, [setPayload]);
  const retry = useCallback(() => {
    setFailed(false);
    reload();
  }, [reload]);
  const reloadStatus = useCallback(() => {
    void api.status().then(setStatus, () => undefined);
  }, []);
  const reloadVault = useCallback(() => {
    void secretsApi.status().then(setVault, () => setVault(null));
  }, []);
  const readAccounts = useCallback(() => {
    void api.connections().then((v) => setAccounts(v.accounts), () => setAccounts([]));
  }, []);

  useEffect(() => {
    reload();
    reloadStatus();
    reloadVault();
    readAccounts();
    void api.behaviour().then(
      (r) => {
        howRef.current = r.behaviour;
        setHowState(r.behaviour);
        setDefaults(r.defaults);
        setLimits(r.limits);
      },
      // Unread, Behaviour's rows wait rather than show numbers that may not be the ones in force: a kept copy goes too.
      () => {
        howRef.current = null;
        setHowState(null);
      },
    );
    void api.devices().then((r) => setDevices(r.devices), () => setDevices([]));
  }, [reload, reloadStatus, reloadVault, readAccounts]);
  // An account's standing changes as a sign-in lands or lapses: the rail's dot and Needs you follow.
  useEffect(() => socket.watch("connections", {}, () => readAccounts()), [readAccounts]);

  const saveHow = useCallback(async <K extends keyof Behaviour>(key: K, value: Behaviour[K]): Promise<Behaviour[K]> => {
    if (!howRef.current) throw new Error("Behaviour is not read yet");
    // Only what changed: the host merges it over what it keeps, so a change made while another is on its way never undoes it.
    const mine = ++howSaves.current;
    const r = await api.saveBehaviour({ [key]: value });
    // A newer save of this value has answered: this answer is older than what the host keeps. A failed save answers nothing, so an older one still lands.
    if (mine < (howAnswered.current[key] ?? 0)) return r.behaviour[key];
    howAnswered.current[key] = mine;
    // The newest save's answer is the whole truth; an older one, answered late, moves only its own key.
    const now: Behaviour = mine === howSaves.current || !howRef.current ? r.behaviour : { ...howRef.current, [key]: r.behaviour[key] };
    howRef.current = now;
    setHowState(now);
    return r.behaviour[key];
  }, []);

  const setShowHidden = useCallback((on: boolean) => {
    setShowHiddenState(on);
    try {
      localStorage.setItem(SHOW_HIDDEN_KEY, on ? "1" : "0");
    } catch {
      // A browser that keeps nothing shows them for this visit only.
    }
  }, []);

  const stale = !confirmed;
  if (!payload) return { data: null, error, stale, failed: stale && failed, retry };
  return {
    stale,
    failed: stale && failed,
    retry,
    data: {
      payload,
      reload,
      host: payload.host ?? status?.host ?? UNKNOWN_HOST,
      status,
      reloadStatus,
      how,
      defaults,
      limits,
      saveHow,
      vault,
      reloadVault,
      accounts,
      devices,
      showHidden,
      setShowHidden,
    },
    error,
  };
}

export function SettingsProvider({ data, children }: { data: SettingsData; children: ReactNode }): ReactElement {
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
}

/** One of Behaviour's values, saved as it changes, with Undo on its toast. */
export function useBehaviour<K extends keyof Behaviour>(key: K, words: (kept: Behaviour[K], asked: Behaviour[K]) => string, note?: (kept: Behaviour[K]) => string | undefined): InstantControl<Behaviour[K]> | null {
  const s = useSettings();
  const fallback = (s.how ?? s.defaults)?.[key];
  const control = useInstantSetting<Behaviour[K]>({
    value: fallback as Behaviour[K],
    save: (v) => s.saveHow(key, v),
    words,
    ...(note ? { note } : {}),
  });
  return s.how ? control : null;
}

/** Words for a number kept: "Steps in a turn set to 100", and when the host held it to its range, that it did. */
export function numberWords(label: string, unit = ""): (kept: number, asked: number) => string {
  const said = (n: number): string => `${n.toLocaleString("en")}${unit ? ` ${unit}` : ""}`;
  return (kept, asked) => (kept === asked ? `${label} set to ${said(kept)}` : `${label} set to ${said(kept)}, the ${kept < asked ? "most" : "least"} allowed`);
}

/** Words for a switch: "Try to fix failures on its own: on". */
export function switchWords(label: string): (on: boolean) => string {
  return (on) => `${label}: ${on ? "on" : "off"}`;
}
