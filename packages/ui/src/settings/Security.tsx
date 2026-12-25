import { toolWords } from "@kos/shared";
import { DangerZone, Pill, SettingRow, SettingsCard, StatusStrip, Tag, toast, useInstantSetting, useUnconfirmed } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type BrowserSessions, type PermissionRule } from "../api.js";
import { ConfirmButton } from "../kit.js";
import { DashboardAccess } from "../TokenGate.js";
import { useSettings } from "./data.js";
import { SecretRow, TextRow } from "./rows.js";
import { VaultCard, vaultWord, WipeRow } from "./vault.js";

/** The settings the host keeps in its environment file that decide where it listens, in the order shown: each with its default as the field's placeholder, and the one fact to act by. */
const NETWORK = [
  { key: "KOS_HOST", usual: "127.0.0.1", fact: "Anything but 127.0.0.1 exposes KOS to your network: set a dashboard token too." },
  { key: "KOS_PORT", usual: "4317" },
  { key: "KOS_SITES_PORT", usual: "Dashboard port + 1", fact: "0 turns serving off." },
] as const;
const SHOWN_RULES = 5;

/** A host as it is kept: what was typed, without a scheme or a path, which is the natural thing to paste. */
export function cleanHost(typed: string): string {
  return typed
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
}

/** Who can reach KOS, and what KOS may reach. */
export function SecurityTab(): ReactElement {
  const s = useSettings();
  const { payload, host, vault } = s;
  const [listed, setListed] = useState<BrowserSessions | null>(null);
  const [rules, setRules] = useState<PermissionRule[] | null>(null);
  const [allRules, setAllRules] = useState(false);
  const loadRules = useCallback(() => {
    void api.permissions().then((r) => setRules(r.rules), () => setRules([]));
  }, []);
  useEffect(loadRules, [loadRules]);
  const onRead = useCallback((l: BrowserSessions | null) => setListed(l), []);
  /** Read the browsers again: a sign-out from here changes the list and the strip. */
  const [browsersRead, setBrowsersRead] = useState(0);

  const env = payload.settings;
  const token = payload.secrets["KOS_DASHBOARD_TOKEN"];
  const saveEnv = (key: string, value: string): Promise<string> => api.saveSettings({ [key]: value }).then(() => {
    s.reload();
    return value;
  });
  const hostsRaw = env["KOS_ALLOWED_HOSTS"]?.value ?? "";
  // The list is written whole, so it is only ever written from one KOS answered for on this visit: a kept copy could bring back a site removed elsewhere.
  const unconfirmed = useUnconfirmed();
  const hosts = useInstantSetting<string[]>({
    value: hostsRaw.split(",").map((h) => h.trim()).filter(Boolean),
    save: (list) => (unconfirmed ? Promise.reject(new Error("Settings are still loading")) : saveEnv("KOS_ALLOWED_HOSTS", list.join(", ")).then(() => list)),
    words: (list, _asked) => `Sites KOS may reach: ${list.length}`,
    note: () => "From the next time KOS starts.",
    same: (a, b) => a.join() === b.join(),
  });
  const [adding, setAdding] = useState("");
  const add = (): void => {
    const h = cleanHost(adding);
    setAdding("");
    if (h && !hosts.value.includes(h)) hosts.set([...hosts.value, h]);
  };
  const revokeAll = (): void => {
    void Promise.all((rules ?? []).map((r) => api.revokePermission(r.id))).then(
      () => toast.success("Every remembered approval revoked", { description: "KOS asks again before each." }),
      (err: unknown) => toast.error(err),
    ).finally(loadRules);
  };
  const others = (listed?.sessions ?? []).filter((x) => x.id !== listed?.current);
  const signOutOthers = (): void => {
    void Promise.all(others.map((x) => api.revokeBrowser(x.id))).then(
      () => toast.success("Signed out every other browser", { description: "Each asks for the token on its next request." }),
      (err: unknown) => toast.error(err),
    ).finally(() => setBrowsersRead((n) => n + 1));
  };
  const shownRules = allRules ? (rules ?? []) : (rules ?? []).slice(0, SHOWN_RULES);

  return (
    <>
      <StatusStrip
        facts={[
          { label: "Token", value: token?.masked ? "Set" : "Not set", ...(token?.masked ? {} : { detail: host.contained ? "A VM needs one" : "Anyone on this computer can open KOS" }), tone: token?.masked ? "ok" : "warn" },
          { label: "Browsers", value: listed?.on ? `${listed.sessions.length} remembered` : "None remembered", ...(listed?.current ? { detail: "This one included" } : {}) },
          { label: "Vault", value: vaultWord(vault), ...(vault?.state === "locked" ? { detail: "Keys and logins wait", tone: "warn" as const } : vault?.state === "ready" ? { tone: "ok" as const } : {}) },
        ]}
      />
      <SettingsCard title="Who can open KOS">
        <SecretRow
          label="Dashboard token"
          masked={token?.masked}
          description="A new one signs out every remembered browser."
          save={(v) => saveEnv("KOS_DASHBOARD_TOKEN", v).then(() => toast.success("Dashboard token saved", { description: "Every other browser asks for it again." }))}
        />
        <DashboardAccess key={browsersRead} onRead={onRead} />
      </SettingsCard>
      <SettingsCard title="Network">
        {NETWORK.filter((n) => env[n.key]).map((n) => (
          <NetworkRow key={n.key} label={env[n.key]!.label} usual={n.usual} {...("fact" in n ? { fact: n.fact } : {})} value={env[n.key]!.value} save={(v) => saveEnv(n.key, v)} />
        ))}
      </SettingsCard>
      <SettingsCard title="Sites KOS may reach" sub="Read without asking; any other site asks first. Sending anything to a site always asks." about="Always on a site's ask adds it here." field="Sites KOS may reach">
        <div className="settings-card-body">
          {hosts.value.length ? (
            <div className="setting-tags">
              {hosts.value.map((h) => (
                <Tag key={h} mono remove={{ label: `Remove ${h}`, onRemove: () => hosts.set(hosts.value.filter((x) => x !== h)) }}>
                  {h}
                </Tag>
              ))}
            </div>
          ) : (
            <p className="hint">None listed: every fetch asks first.</p>
          )}
          <form
            className="setting-add"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input className="kos-input" aria-label="A site KOS may reach" placeholder="rss.example.com" value={adding} spellCheck={false} onChange={(e) => setAdding(e.target.value)} />
            <button type="submit" className="btn btn--sm" disabled={!cleanHost(adding)}>
              Add site
            </button>
          </form>
        </div>
      </SettingsCard>
      <SettingsCard
        title="Remembered approvals"
        sub="Revoke one and KOS asks again."
        about="Each is an Always you pressed on an ask."
        {...((rules?.length ?? 0) > SHOWN_RULES
          ? {
              foot: (
                <button type="button" className="link" onClick={() => setAllRules((v) => !v)}>
                  {allRules ? "Show fewer" : `Show all ${rules!.length}`}
                </button>
              ),
            }
          : {})}
      >
        {rules?.length === 0 && <SettingRow label="Nothing kept yet" />}
        {shownRules.map((r) => (
          <SettingRow
            key={r.id}
            label={`${toolWords(r.tool)}${r.scope ? ` · ${r.scope}` : ""}`}
            field="Remembered approvals"
            description={`${r.job !== null ? `For the schedule ${r.jobName ?? "(gone)"} alone` : r.project ? `In project ${r.project}` : "Everywhere"}${r.matches ? "" : ". Matches nothing now; revoke it"}`}
          >
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => void api.revokePermission(r.id).then(() => toast.success("Revoked", { description: "KOS asks again before it." }), (err: unknown) => toast.error(err)).finally(loadRules)}>
              Revoke
            </button>
          </SettingRow>
        ))}
      </SettingsCard>
      <VaultCard vault={vault} onChanged={s.reloadVault} />
      <DangerZone>
        <SettingRow label="Sign out every other browser" description={others.length ? "Each asks for the token again." : "None is remembered now."}>
          <ConfirmButton label="Sign out all" disabled={others.length === 0} text={`Sign out ${others.length} other browser${others.length === 1 ? "" : "s"}? Each asks for the dashboard token on its next request.`} onConfirm={signOutOthers} />
        </SettingRow>
        <SettingRow label="Revoke every remembered approval" description={rules?.length ? `KOS asks again before each of the ${rules.length}.` : "None is kept now."}>
          <ConfirmButton label="Revoke all" disabled={!rules?.length} text={`Revoke all ${rules?.length ?? 0} remembered approvals? KOS asks you again before each.`} onConfirm={revokeAll} />
        </SettingRow>
        {vault?.state === "ready" && <WipeRow vault={vault} onChanged={s.reloadVault} />}
      </DangerZone>
    </>
  );
}

/** Where KOS listens: read-only on a VM, whose compose file sets it; elsewhere applied when KOS next starts. */
function NetworkRow({ label, usual, fact, value, save }: { label: string; usual: string; fact?: string; value: string; save: (v: string) => Promise<string> }): ReactElement | null {
  const { host } = useSettings();
  const control = useInstantSetting<string>({ value, save, words: (v) => (v ? `${label} set to ${v}` : `${label} back to its default`), note: () => "Applies when KOS next starts." });
  return (
    <TextRow
      label={label}
      field={label}
      scope="vm-config"
      {...(fact ? { description: fact } : {})}
      mono
      placeholder={usual}
      control={control}
      {...(host.contained ? {} : { pills: <Pill tone="warn">Applies after restart</Pill> })}
      fixed={<span className="setting-value setting-value--mono">{value || usual}</span>}
    />
  );
}
