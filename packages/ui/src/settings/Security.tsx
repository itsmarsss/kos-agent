import { toolWords } from "@kos/shared";
import { DangerZone, Pill, SettingRow, SettingsCard, StatusStrip, Tag, toast, useInstantSetting } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type BrowserSessions, type PermissionRule } from "../api.js";
import { ConfirmButton } from "../kit.js";
import { hrefFor } from "../routes.js";
import { DashboardAccess } from "../TokenGate.js";
import { useSettings } from "./data.js";
import { Note, Row, SecretRow, TextRow } from "./rows.js";
import { onMacHost } from "./scope.js";

/** The settings the host keeps in its environment file that decide where it listens, in the order shown. */
const NETWORK = ["KOS_HOST", "KOS_PORT", "KOS_SITES_PORT"] as const;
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
  const hosts = useInstantSetting<string[]>({
    value: hostsRaw.split(",").map((h) => h.trim()).filter(Boolean),
    save: (list) => saveEnv("KOS_ALLOWED_HOSTS", list.join(", ")).then(() => list),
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
  const vaultWord = vault?.state === "locked" ? "Locked" : vault?.state === "ready" ? "Open" : "None yet";

  return (
    <>
      <StatusStrip
        facts={[
          { label: "Token", value: token?.masked ? "Set" : "Not set", detail: token?.masked ? "Every request carries it" : host.contained ? "A VM needs one" : "Anyone on this computer can open KOS", ...(token?.masked ? { tone: "ok" as const } : host.contained ? { tone: "warn" as const } : {}) },
          { label: "Browsers", value: listed?.on ? `${listed.sessions.length} remembered` : "None remembered", detail: listed?.current ? "This one included" : "Kept signed in by a cookie" },
          { label: "Vault", value: vaultWord, detail: vault?.state === "locked" ? "Keys and logins wait" : vault?.state === "ready" ? "Keys and logins at hand" : "Made on the Secrets page", ...(vault?.state === "locked" ? { tone: "warn" as const } : vault?.state === "ready" ? { tone: "ok" as const } : {}) },
        ]}
      />
      <SettingsCard title="Who can open KOS">
        <SecretRow
          label="Dashboard token"
          masked={token?.masked}
          description="Every request must carry it. Needed wherever KOS is reachable beyond one computer. A new one signs out every remembered browser."
          save={(v) => saveEnv("KOS_DASHBOARD_TOKEN", v).then(() => toast.success("Dashboard token saved", { description: "Every other browser asks for it again." }))}
        />
        <DashboardAccess key={browsersRead} onRead={onRead} />
      </SettingsCard>
      <SettingsCard title="Network" {...(host.contained ? { note: <Note>The VM's compose file decides these. Change them there and redeploy.</Note> } : {})}>
        {NETWORK.filter((k) => env[k]).map((k) => (
          <NetworkRow key={k} label={env[k]!.label} hint={env[k]!.hint} value={env[k]!.value} save={(v) => saveEnv(k, v)} />
        ))}
      </SettingsCard>
      <SettingsCard title="Sites KOS may reach" sub="Read without asking; any other site asks first, and Always there adds it here. Sending anything to a site always asks." field="Sites KOS may reach">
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
            <p className="hint">Nothing is listed, so every fetch asks you first.</p>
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
        sub="Each is an Always you pressed. Revoke one and KOS asks again."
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
        {rules?.length === 0 && <SettingRow label="Nothing kept yet" description="When KOS asks before a risky step, Always lets it take that same step again without asking." />}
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
      <SettingsCard title="Secrets" action={<Pill tone={vault?.state === "locked" ? "warn" : vault?.state === "ready" ? "ok" : "muted"}>{vaultWord}</Pill>}>
        <Row label="Vault" description="Logins, cards and keys KOS fills in without seeing them, where each may be used, and when it asks." wide>
          <a className={`btn btn--sm${vault?.state === "locked" ? " btn--primary" : ""}`} href={hrefFor({ name: "secrets" })}>
            {vault?.state === "locked" ? "Unlock" : "Open Secrets"}
          </a>
        </Row>
        <Row label="Unlock at login" scope="mac-host" onVm="explain" description="KOS for Mac on this computer opens the vault while you are logged in." explain="KOS for Mac on the host opens the vault while you are logged in. On this VM it opens with its passphrase.">
          <span className="setting-value">{vault?.devices?.length ? `On, with ${vault.devices.map((d) => d.name).join(", ")}` : onMacHost(host) && vault?.mac && "reason" in vault.mac ? vault.mac.reason : "Off"}</span>
          <a className="link" href={hrefFor({ name: "secrets" })}>
            Change
          </a>
        </Row>
      </SettingsCard>
      <DangerZone>
        <SettingRow label="Sign out every other browser" description={`Every remembered browser but this one asks for the token again.${others.length ? "" : " None is remembered now."}`}>
          <ConfirmButton label="Sign out all" disabled={others.length === 0} text={`Sign out ${others.length} other browser${others.length === 1 ? "" : "s"}? Each asks for the dashboard token on its next request.`} onConfirm={signOutOthers} />
        </SettingRow>
        <SettingRow label="Revoke every remembered approval" description={`KOS asks again before each of the ${rules?.length ?? 0}.`}>
          <ConfirmButton label="Revoke all" disabled={!rules?.length} text={`Revoke all ${rules?.length ?? 0} remembered approvals? KOS asks you again before each.`} onConfirm={revokeAll} />
        </SettingRow>
      </DangerZone>
    </>
  );
}

/** Where KOS listens: read-only on a VM, whose compose file sets it; elsewhere applied when KOS next starts. */
function NetworkRow({ label, hint, value, save }: { label: string; hint: string; value: string; save: (v: string) => Promise<string> }): ReactElement | null {
  const { host } = useSettings();
  const control = useInstantSetting<string>({ value, save, words: (v) => (v ? `${label} set to ${v}` : `${label} back to its default`), note: () => "Applies when KOS next starts." });
  return (
    <TextRow
      label={label}
      field={label}
      scope="vm-config"
      description={hint}
      mono
      placeholder="default"
      control={control}
      {...(host.contained ? {} : { pills: <Pill tone="warn">Applies after restart</Pill> })}
      fixed={<span className="setting-value setting-value--mono">{value || "default"}</span>}
    />
  );
}
