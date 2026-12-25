import { Explain, Pill, SettingsCard, StatusStrip, toast, useInstantSetting } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api } from "../api.js";
import { CalendarRows } from "../calendar/CalendarSettings.js";
import { ConnectionsPanel } from "../ConnectionsPanel.js";
import { ConfirmButton } from "../kit.js";
import { ownerOnlyWords } from "../owneronly.js";
import { PageTabs } from "../PageTabs.js";
import { hrefFor } from "../routes.js";
import { INNER, type InnerTab } from "../settingsindex.js";
import { switchWords, useBehaviour, useSettings } from "./data.js";
import { needsSignIn } from "./needs.js";
import { Row, SecretRow, SwitchRow, TextRow } from "./rows.js";

/** Everything outside KOS that it reads or talks through: accounts, channels, calendars. */
export function ConnectionsTab({ sub }: { sub: InnerTab | undefined }): ReactElement {
  const s = useSettings();
  const accounts = s.accounts ?? [];
  const connected = accounts.filter((a) => a.status === "connected").length;
  const waiting = accounts.filter(needsSignIn).length;
  const discord = s.status?.discord === true;
  const on = sub ?? "accounts";
  return (
    <>
      <StatusStrip
        facts={[
          { label: "Accounts", value: accounts.length ? `${connected} of ${accounts.length} connected` : "None yet", detail: waiting ? `${waiting} need${waiting === 1 ? "s" : ""} sign-in` : accounts.length ? "All read as they should be" : "Google or Microsoft", ...(waiting ? { tone: "warn" as const } : accounts.length ? { tone: "ok" as const } : {}) },
          { label: "Channels", value: discord ? "Discord" : "Dashboard only", detail: discord ? "Online" : "No channel is connected" },
          { label: "Calendars", value: s.status?.calendar === false ? "Off" : "On", detail: s.status?.calendar === false ? "Switched off under Extensions" : "Read from each account" },
        ]}
      />
      <PageTabs label="Connections" current={on} tabs={INNER.connections.map((t) => ({ id: t.id, label: t.label, href: hrefFor({ name: "settings", section: "connections", sub: t.id }) }))} />
      {on === "accounts" && <ConnectionsPanel />}
      {on === "channels" && <Channels />}
      {on === "calendars" && <CalendarRows />}
    </>
  );
}

/** Discord, iMessage and webhooks: each channel's credentials and its own settings in one place. */
function Channels(): ReactElement {
  const s = useSettings();
  const { payload } = s;
  const [ownerOnly, setOwnerOnly] = useState<string | undefined>(undefined);
  useEffect(() => {
    void api.ownerOnlyChannels().then((r) => setOwnerOnly(ownerOnlyWords(r)), () => undefined);
  }, []);
  const saveEnv = (key: string, value: string): Promise<string> =>
    api.saveSettings({ [key]: value }).then((r) => {
      s.reload();
      if (r.stored === "vault") toast.success(`${payload.secrets[key]?.label ?? "Saved"} kept in the vault`);
      return value;
    });
  /** Clear, asked first: what goes, and what stops without it. */
  const clear = (key: string, label: string, stops: string): ReactElement => (
    <ConfirmButton label="Clear" className="btn btn--sm btn--ghost" text={`Clear the ${label}? ${stops}`} onConfirm={() => void saveEnv(key, "").then(() => toast.success(`${label} cleared`), (err: unknown) => toast.error(err))} />
  );
  const guild = payload.settings["KOS_DISCORD_GUILD"];
  const server = useInstantSetting<string>({ value: guild?.value ?? "", save: (v) => saveEnv("KOS_DISCORD_GUILD", v), words: (v) => (v ? `Discord server set to ${v}` : "Discord server cleared"), note: () => "Applies when KOS next starts." });
  const posts = useBehaviour("jobsPostUnasked", switchWords("Scheduled posts where only you read"));
  const token = payload.secrets["KOS_SECRET_DISCORD"];
  const owner = payload.secrets["KOS_OWNER_DISCORD"];
  const hook = payload.secrets["KOS_HOOK_SECRET"];
  const imessage = s.status?.imessage;
  const discord = s.status?.discord === true;
  return (
    <>
      <SettingsCard title="Discord" action={<Pill tone={discord ? "ok" : "muted"}>{discord ? "Online" : "Off"}</Pill>}>
        {token && <SecretRow label="Bot token" masked={token.masked} description={<Explain>Kept in the vault where there is one. KOS shows the last four only.</Explain>} save={(v) => saveEnv("KOS_SECRET_DISCORD", v)} clear={clear("KOS_SECRET_DISCORD", "Discord bot token", "KOS leaves Discord when it next starts.")} />}
        {owner && <SecretRow label="Your Discord id" masked={owner.masked} description="Your numeric user id, so KOS knows your DMs from anyone else's." save={(v) => saveEnv("KOS_OWNER_DISCORD", v)} clear={clear("KOS_OWNER_DISCORD", "Discord id", "KOS no longer knows your DMs from anyone else's.")} placeholder="123456789012345678" />}
        {guild && <TextRow label="Server" mono pills={<Pill tone="warn">Applies after restart</Pill>} description="A server of yours: KOS lays out a channel per project and per blob in it." placeholder="Its numeric id" control={server} />}
        <SwitchRow label="Scheduled posts where only you read" control={posts} description="Post without asking to you and channels only you can see. Anywhere others read always asks." {...(ownerOnly ? { more: ownerOnly } : {})} />
      </SettingsCard>
      <SettingsCard title="iMessage">
        <Row
          label="Messages thread"
          scope="mac-host"
          onVm="explain"
          explain="Reads your note-to-self thread on the Mac KOS runs on. This KOS runs on a VM, so there is nothing to read."
          description={imessage?.state === "failed" ? `Not running: ${imessage.detail ?? "it could not start"}.` : imessage?.state === "skipped" ? `Skipped: ${imessage.detail ?? "no thread is set"}.` : imessage ? "Watching your note-to-self thread in Messages." : "Set KOS_OWNER_IMESSAGE to your own handle to read your note-to-self thread on this Mac."}
          {...(imessage ? { pills: <Pill tone={imessage.state === "watching" ? "ok" : imessage.state === "failed" ? "danger" : "muted"}>{imessage.state === "watching" ? "Watching" : imessage.state === "failed" ? "Failed" : "Skipped"}</Pill> } : {})}
        />
      </SettingsCard>
      {hook && (
        <SettingsCard title="Webhooks">
          <SecretRow label="Hook secret" masked={hook.masked} description={<Explain door>What a webhook sends to start a job. KOS keeps only a check of it.</Explain>} save={(v) => saveEnv("KOS_HOOK_SECRET", v)} clear={clear("KOS_HOOK_SECRET", "hook secret", "Webhooks can no longer start a job.")} />
        </SettingsCard>
      )}
    </>
  );
}
