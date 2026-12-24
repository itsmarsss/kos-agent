
import type { AccountView, Behaviour, PairedDevice, SettingsPayload } from "../api.js";
import { hrefFor } from "../routes.js";
import type { SettingsTab } from "../settingsindex.js";
import { onMacHost } from "./scope.js";
import type { SettingsData } from "./data.js";

/** One thing waiting on the owner, with what puts it right. */
export interface NeedItem {
  id: string;
  title: string;
  detail: string;
  /** Where to go to act, or what to do here. */
  action: { label: string; href: string } | { label: string; run: "resume" };
}

/** An account that cannot be read until the owner does something in it. */
export function needsSignIn(a: AccountView): boolean {
  return a.status === "needs_reconnect" || a.status === "needs_admin";
}

/** Everything General's Needs you lists, most pressing first. */
export function needsYou(d: Pick<SettingsData, "accounts" | "vault" | "status" | "host"> & { payload: Pick<SettingsPayload, "halted" | "envWritable" | "envPath"> }): NeedItem[] {
  const out: NeedItem[] = [];
  if (d.payload.halted) out.push({ id: "halted", title: "KOS is halted", detail: "No turn or scheduled job runs until you resume it.", action: { label: "Resume", run: "resume" } });
  for (const a of d.accounts ?? []) {
    if (!needsSignIn(a)) continue;
    const admin = a.status === "needs_admin";
    out.push({
      id: `account:${a.id}`,
      title: admin ? `${a.label} needs an admin's approval` : `${a.label} needs sign-in`,
      detail: admin ? "Its school or work admin has to approve KOS before it can be read." : `${a.address ? `${a.address}: ` : ""}KOS cannot read it until you sign in again.`,
      action: { label: admin ? "Open" : "Sign in", href: hrefFor({ name: "settings", section: "connections", sub: "accounts" }) },
    });
  }
  if (d.vault?.state === "locked") {
    out.push({
      id: "vault",
      title: "The vault is locked",
      detail: onMacHost(d.host) ? "Keys and saved logins wait until it opens." : "Keys and saved logins wait until it opens. On this VM it opens with its passphrase after each restart.",
      action: { label: "Unlock", href: hrefFor({ name: "secrets" }) },
    });
  }
  if (!d.payload.envWritable) {
    out.push({
      id: "env",
      title: "Nothing here can be saved to the settings file",
      detail: d.payload.envPath ? "The settings file is inside the workspace, where KOS can read it. Move it out and restart." : "This host was started without a settings file.",
      action: { label: "Open System", href: hrefFor({ name: "settings", section: "system" }) },
    });
  }
  const claude = d.status?.claudeCode;
  if (claude?.unavailable || claude?.warning) {
    out.push({
      id: "claude-code",
      title: claude.unavailable ? "Claude Code is unavailable" : "Check the host's Claude Code",
      detail: claude.unavailable ?? claude.warning ?? "",
      action: { label: "Open Models", href: hrefFor({ name: "settings", section: "models" }) },
    });
  }
  if (d.status?.imessage?.state === "failed") {
    out.push({ id: "imessage", title: "iMessage is not running", detail: d.status.imessage.detail ?? "It could not start.", action: { label: "Open", href: hrefFor({ name: "settings", section: "connections", sub: "channels" }) } });
  }
  return out;
}

/** What the rail and the phone's list say beside a tab: a dot or a count when it needs the owner, and a line of where it stands. */
export interface TabMeta {
  dot?: "warn";
  count?: number;
  line: string;
}

/** How many of Behaviour's values differ from their defaults. */
export function changedCount(how: Behaviour | null, defaults: Behaviour | null): number {
  if (!how || !defaults) return 0;
  return (Object.keys(defaults) as (keyof Behaviour)[]).filter((k) => k !== "engine" && how[k] !== defaults[k]).length;
}

export function tabMeta(tab: SettingsTab, d: Pick<SettingsData, "accounts" | "vault" | "status" | "host" | "how" | "defaults"> & { payload: Pick<SettingsPayload, "halted" | "envWritable" | "envPath">; devices: PairedDevice[] | null }): TabMeta {
  switch (tab) {
    case "general": {
      const n = needsYou(d).length;
      return n ? { count: n, line: `Needs you: ${n}` } : { line: "Nothing needs you" };
    }
    case "models":
      return { line: d.status?.engine ? `Chats run on ${d.status.engine}` : "Chats run on a model provider" };
    case "connections": {
      const accounts = d.accounts ?? [];
      const waiting = accounts.filter(needsSignIn).length;
      if (waiting) return { dot: "warn", line: `${waiting} need${waiting === 1 ? "s" : ""} sign-in` };
      return { line: accounts.length ? `${accounts.length} account${accounts.length === 1 ? "" : "s"}` : "No accounts yet" };
    }
    case "devices": {
      const online = (d.devices ?? []).filter((x) => x.online).length;
      return { line: d.devices?.length ? `${online} online` : "Nothing paired" };
    }
    case "behaviour": {
      const n = changedCount(d.how, d.defaults);
      return { line: n ? `${n} changed from the defaults` : "Defaults" };
    }
    case "memory":
      return { line: d.how ? `Undo kept ${d.how.undoDays} days` : "What a chat rereads" };
    case "security":
      if (d.vault?.state === "locked") return { dot: "warn", line: "Vault locked" };
      return { line: d.vault?.state === "ready" ? "Vault open" : "No vault yet" };
    case "extensions":
      return { line: "Skills, MCP servers and modules" };
    case "system":
      if (d.payload.halted) return { dot: "warn", line: "Halted" };
      return { line: d.host.contained ? "Running on a VM" : onMacHost(d.host) ? "Running on this Mac" : "Running" };
  }
}

