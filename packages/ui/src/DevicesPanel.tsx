import { timeWords } from "@kos/shared";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { HowTo, Pill, SettingRow, SettingsCard, SettingsLoading, StatusStrip, Switch, toast, type ToastHandle, type Tone } from "@kos/kit";

import type { SecretSummary, VaultStatus } from "@kos/shared";

import { api, type ComputerSettings, type DeviceBuild, type DeviceCode, type LanStatus, type PairedDevice, type PushSettings, type PushStatus } from "./api.js";
import { Drawer } from "./Drawer.js";
import { CommandLine } from "./kit.js";

import { secretsApi } from "./secrets.js";
import { Select } from "./Select.js";
import { useScope } from "./settings/data.js";
import { MenuRow, Row } from "./settings/rows.js";
import { onMacHost } from "./settings/scope.js";
import { LoginOff } from "./settings/vault.js";
import { VaultRow } from "./VaultUnlock.js";

/**
 * The computers KOS may use, and pairing one: Settings' Devices tab.
 *
 * A computer is paired by a code made here and typed (or a link opened) in
 * KOS for Mac on it. The list is polled while it is open, so a device coming
 * online, a session starting or the owner pausing it on the computer shows
 * without a reload. Each setting saves as it changes, with Undo on its toast.
 */

const POLL_MS = 3000;

const ASK_MINUTES = [5, 15, 30, 60, 120, 240, 480];

function minutesLabel(m: number): string {
  return m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`;
}

type Change = (patch: Partial<ComputerSettings>, words: string) => void;

const BROWSER_CHOICES: { value: ComputerSettings["browser"]; label: string }[] = [
  { value: "cloud", label: "The cloud browser" },
  { value: "owner", label: "Your Chrome" },
  { value: "ask", label: "Ask each time" },
];

/** Said in every state: the pairing page is anyone's on the network who looks. */
const SHARED_WIFI = "Anyone on the same Wi-Fi can reach its pairing page while it is on, so leave it off on a shared network.";

/**
 * Phones on the home Wi-Fi: off until the owner turns it on. On, KOS opens a
 * listener of its own for them, which pairs and carries the device socket and
 * nothing else; the dashboard stays on this computer alone. On a VM there is
 * no home Wi-Fi: phones reach it over Tailscale.
 */
function PhoneRow({ settings, lan, onChange }: { settings: ComputerSettings; lan: LanStatus | undefined; onChange: Change }): ReactElement | null {
  const on = settings.lan || lan?.forced === true;
  const where = lan?.on ? `${lan.urls.join(", ") || `port ${lan.port}, but this computer has no address on a home network`}. Your iPhone checks KOS shows ${lan.words}.` : undefined;
  return (
    <Row
      label="Phones on this Wi-Fi"
      scope="mac-host"
      onVm="explain"
      explain="On a VM, phones reach KOS over Tailscale, at the dashboard's address."
      description={
        lan?.error ??
        `${
          lan?.forced
            ? `Set by KOS_DEVICE_LAN on the host. ${where ?? ""} `
            : on && where
              ? `At ${where} `
              : ""
        }${SHARED_WIFI}`
      }
      about="KOS for iPhone on your home Wi-Fi pairs and chats with KOS over a line of its own, encrypted and pinned at pairing. Only pairing and that line answer there; the dashboard stays on this computer."
    >
      <Switch label="Phones on this Wi-Fi" on={on} disabled={lan?.forced === true} onChange={(next) => onChange({ lan: next }, `Phones on this Wi-Fi: ${next ? "on" : "off"}`)} />
    </Row>
  );
}

/**
 * One of the APNs key's names, saved when the owner leaves the field.
 *
 * A new saved value replaces the draft only while the owner has no edit of
 * their own in it, and during render rather than in an effect: an effect
 * that copied the value in could run after the first keystroke and erase it.
 */
function PushText({ label, field, value, placeholder, disabled, onSave }: { label: string; field: keyof PushSettings; value: string; placeholder: string; disabled: boolean; onSave: (patch: Partial<PushSettings>, words: string) => void }): ReactElement {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    if (draft === synced) setDraft(value);
  }
  const save = (): void => {
    const next = draft.trim();
    setDraft(next);
    if (next !== value) onSave({ [field]: next }, next ? `${label} set to ${next}` : `${label} cleared`);
  };
  return (
    <SettingRow label={label} wide>
      <input
        className="kos-input"
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
        }}
      />
    </SettingRow>
  );
}

/** Where push stands, in the owner's words: what is wrong, where it is set, or that it is on. */
export function pushStanding(push: PushStatus): string {
  if (push.problem) return push.problem;
  if (push.configured) return push.source === "env" ? "On, set when KOS was started." : "KOS's asks reach each iPhone's lock screen.";
  return "Needs an Apple developer account and a push key.";
}

/** A phone's notifications, in a few words: on, off on the phone, or waiting on KOS's APNs key. */
export function pushWords(d: PairedDevice, push: PushStatus | undefined): string | undefined {
  if (d.kind !== "phone" || !push) return undefined;
  if (!push.configured) return d.push?.on ? "Push ready on the iPhone; KOS has no APNs key yet" : "Push not configured";
  if (!d.push?.on) return "Push off: turn on notifications in KOS for iPhone's Settings";
  return d.push.env === "sandbox" ? "Push on, a build from Xcode" : "Push on";
}

/** The link KOS for iPhone pairs from: the Wi-Fi address, the code, and the certificate it pins. */
export function phoneLink(url: string, code: string, pin: string): string {
  return `${pairingLink(url, code)}&pin=${encodeURIComponent(pin)}`;
}

/** The link KOS for Mac opens itself on, with this dashboard's address in it. */
export function pairingLink(origin: string, code: string): string {
  return `kos-device://pair?url=${encodeURIComponent(origin)}&code=${encodeURIComponent(code)}`;
}

function platformName(platform: string): string {
  return platform === "macos" ? "macOS" : platform === "chrome" ? "Chrome" : platform === "ios" ? "iOS" : platform;
}

/** What is missing for KOS to use it, in the owner's words. */
function missing(d: PairedDevice): string | undefined {
  if (!d.permissions || d.kind !== "computer") return undefined;
  const lacks = [!d.permissions.screen && "Screen Recording", !d.permissions.input && "Accessibility"].filter(Boolean);
  return lacks.length ? `Needs ${lacks.join(" and ")} on the computer` : undefined;
}

/** The build a device runs, in a few words: its commit (its id when built outside a checkout) and when it was built. */
export function buildWords(build: DeviceBuild | undefined, now = Date.now()): string {
  if (!build) return "Build unknown";
  const short = build.commit ? build.commit.slice(0, 7) : build.id;
  return build.builtAt ? `Build ${short}, built ${timeWords(build.builtAt, now)}` : `Build ${short}`;
}

/** Where a device's build stands with KOS's, as a pill, and why when it is not up to date. */
export function updateWords(d: PairedDevice): { pill: string; tone: Tone; why?: string } | undefined {
  const u = d.update;
  if (!u) return undefined;
  const mac = d.kind === "computer";
  const app = d.kind === "browser" ? "KOS for Chrome" : mac ? "KOS for Mac" : "KOS for iPhone";
  if (u.state === "current") return { pill: "Up to date", tone: "ok" };
  if (u.state === "updating") return { pill: "Updating", tone: "accent", why: mac ? "Rebuilding and reopening KOS for Mac" : "Reloading into KOS's build" };
  if (u.state === "unknown") {
    return {
      pill: "Build unknown",
      tone: "muted",
      why: u.reason === "unbuilt" ? `KOS has no build of ${app} to compare with; build KOS (pnpm build)` : `This ${app} is from before builds were stamped${mac ? "; Update now rebuilds it" : "; update it once by hand"}`,
    };
  }
  const why = {
    idle: mac ? "Waiting until no session or turn is on the Mac" : "Reloads once its side panel is idle",
    signing: "Signing is not set up, so an update here would ask for Screen Recording and Accessibility again. Set it up once, or Update anyway",
    xcode: "Run KOS for iPhone again from Xcode on your Mac",
    remote: "On another computer: update it there",
    unproved: u.detail ?? "KOS can't tell this Mac is its own",
    store: "Installed from the store; Chrome updates it",
    off: "Updating on their own is off",
    failed: `The update did not finish${u.detail ? `: ${u.detail}` : ""}`,
    stuck: mac ? "Rebuilt, and still on the old build" : "Still on the old build: is it loaded from this KOS's packages/browser-extension/dist?",
    unbuilt: undefined,
    unstamped: undefined,
  }[u.reason ?? "idle"];
  return { pill: "Behind", tone: "warn", ...(why ? { why } : {}) };
}

/**
 * Copies a command to run by hand and says so. Where the page has no
 * clipboard (a plain-HTTP origin that is not this computer, as over a
 * tailnet) or the browser refuses, the command itself is said and stays
 * until put away, to be read and typed.
 */
export function copyCommand(command: string): void {
  const byHand = (): void => void toast.info("Run this on the device", { description: command, duration: null });
  const wrote = navigator.clipboard?.writeText(command);
  if (!wrote) return byHand();
  void wrote.then(() => toast.success("Copied the update command"), byHand);
}

/** Whether Update now can do anything for it: a Chrome or a Mac on this computer that KOS has a newer build for. */
export function canUpdate(d: PairedDevice): boolean {
  const u = d.update;
  if (!u || !d.online || d.kind === "phone" || u.reason === "remote" || u.reason === "unproved" || u.reason === "store" || u.reason === "unbuilt") return false;
  return u.state === "behind" || (d.kind === "computer" && u.state === "unknown" && u.reason === "unstamped" && d.local === true);
}

export function describeDevice(d: PairedDevice, now = Date.now()): string {
  const browser = d.kind === "browser";
  if (d.kind === "phone") {
    const seen = d.online ? "online" : d.lastSeen ? `offline, last seen ${timeWords(d.lastSeen, now)}` : "never connected";
    return `Your phone${d.os ? `, iOS ${d.os}` : ""}, through KOS for iPhone · chat only, no computer use · ${seen}`;
  }
  if (!d.online) return d.lastSeen ? `Offline, last seen ${timeWords(d.lastSeen, now)}` : browser ? "Never connected. Pair it from KOS for Chrome." : "Never connected. Open KOS for Mac on it.";
  const parts = [
    browser && d.cloud
      ? "A Chromium on KOS's server; watch and take over in its viewer"
      : browser
      ? `Your own Chrome${d.os ? ` on ${d.os}` : ""}`
      : `Your computer${[platformName(d.platform), d.os].filter(Boolean).length ? `, ${[platformName(d.platform), d.os].filter(Boolean).join(" ")}` : ""}, through KOS for Mac`,
    browser && d.consent !== "kos" ? "asks in Chrome" : d.consent === "kos" ? "starts through your approvals" : "asks on the computer",
    missing(d),
  ].filter(Boolean);
  if (d.session) {
    const until = new Date(d.session.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const where = d.session.target?.kind === "window" ? `, in ${d.session.target.app ?? "one window"}` : "";
    parts.push(`${d.session.paused ? "Paused by you" : "In use"}: ${d.session.title}, "${d.session.task}"${where}, until ${until}`);
  }
  return parts.join(" · ");
}


/** A device in one line, for a phone's row: what it runs and the app it comes through, and when it was last seen if it is away. */
export function deviceMeta(d: PairedDevice, now = Date.now()): string {
  const what = d.kind === "browser" ? (d.cloud ? "Cloud browser" : ["Chrome", d.os].filter(Boolean).join(" on ")) : [platformName(d.platform), d.os].filter(Boolean).join(" ");
  const app = d.kind === "phone" ? "KOS for iPhone" : d.kind === "browser" ? "KOS for Chrome" : "KOS for Mac";
  const seen = d.online ? undefined : d.lastSeen ? `seen ${timeWords(d.lastSeen, now)}` : "never connected";
  return [what, app, seen].filter(Boolean).join(" · ");
}

/**
 * Asks pushed to phones: the APNs key's id, the team, the app's bundle id,
 * and the vault secret that holds the .p8. The key itself is added on the
 * Secrets page, as a note, so it is sealed, scrubbed and never shown again.
 */
function PushRules({ push, onSave, onVault }: { push: PushStatus; onSave: (patch: Partial<PushSettings>, words: string) => void; onVault: () => void }): ReactElement {
  const [secrets, setSecrets] = useState<SecretSummary[]>([]);
  const [vault, setVault] = useState<VaultStatus | null>(null);
  useEffect(() => void secretsApi.status().then(setVault, () => undefined), []);
  useEffect(() => {
    void secretsApi.list().then((all) => setSecrets(all.filter((s) => s.source === "vault" && (s.kind === "note" || s.kind === "apikey"))), () => setSecrets([]));
  }, [vault?.state]);
  const locked = vault?.state === "locked";
  const fromEnv = push.source === "env";
  const p = push.settings;
  const options = [{ value: "", label: "None" }, ...secrets.map((s) => ({ value: s.handle, label: s.label, hint: s.handle }))];
  if (p.secret && !secrets.some((s) => s.handle === p.secret)) options.push({ value: p.secret, label: p.secret, ...(locked ? {} : { hint: "not in the vault" }) });
  return (
    <>
      <SettingRow label="Phone notifications" pills={<Pill tone={push.problem ? "warn" : push.configured ? "ok" : "muted"}>{push.problem ? "Not working" : push.configured ? "On" : "Off"}</Pill>} description={pushStanding(push)}
        below={
          <HowTo label="How to fill these in">
            <ol>
              <li>APNs key: the .p8 file's text, added on the Secrets page as a note.</li>
              <li>Key ID: the 10 letters and digits Apple shows beside the key.</li>
              <li>Team ID: your Apple developer team's, under Membership.</li>
              <li>Bundle ID: KOS for iPhone's, as its Xcode target signs it.</li>
            </ol>
          </HowTo>
        }
      />
      {locked && <VaultRow
          status={vault}
          onDone={(opened) => {
            setVault(opened);
            onVault();
          }}
        />}
      <SettingRow label="APNs key" wide>
        <Select label="APNs key" value={p.secret} options={options} disabled={fromEnv} onChange={(secret) => onSave({ secret }, secret ? "APNs key chosen" : "APNs key cleared")} />
      </SettingRow>
      <PushText label="Key ID" field="keyId" value={p.keyId} placeholder="ABC123DEFG" disabled={fromEnv} onSave={onSave} />
      <PushText label="Team ID" field="teamId" value={p.teamId} placeholder="DEF123GHIJ" disabled={fromEnv} onSave={onSave} />
      <PushText label="Bundle ID" field="topic" value={p.topic} placeholder="com.you.kos-phone" disabled={fromEnv} onSave={onSave} />
    </>
  );
}

/** A device's mark: its kind in a letter. */
const MARKS: Record<PairedDevice["kind"], string> = { computer: "M", browser: "C", phone: "P" };

function DeviceRow({ device, push, onChanged, onRemove }: { device: PairedDevice; push: PushStatus | undefined; onChanged: () => void; onRemove: () => void }): ReactElement {
  const [name, setName] = useState<string | null>(null);
  const save = (): void => {
    const next = name?.trim();
    setName(null);
    if (next && next !== device.name) void api.renameDevice(device.id, next).then(onChanged, onChanged);
  };
  const state = device.session ? (
    <Pill tone={device.session.paused ? "warn" : "accent"}>{device.session.paused ? "paused" : "in use"}</Pill>
  ) : (
    <Pill tone={device.online ? "ok" : "muted"}>{device.online ? "online" : "offline"}</Pill>
  );
  const update = updateWords(device);
  // Up to date is said on the build's line; a pill is for what wants the owner, so rows read alike.
  const current = update?.tone === "ok";
  // Its build and where that stands, never folded away: the reason is what the owner acts on.
  const note = [...(device.online ? [current ? `${update?.pill}, ${buildWords(device.build).replace(/^B/, "b")}` : buildWords(device.build), update?.why] : []), pushWords(device, push)].filter(Boolean).join(" · ") || undefined;
  const command = device.online ? device.update?.command : undefined;
  return (
    <MenuRow
      label={device.name}
      field="Devices"
      {...(name === null
        ? {
            phone: {
              meta: deviceMeta(device),
              note: missing(device) ?? (current ? undefined : update?.why),
              actions: [
                ...(device.session ? [{ label: "Stop", act: () => void api.stopDevice(device.id).then(onChanged, onChanged) }] : []),
                ...(canUpdate(device) ? [{ label: device.update?.reason === "signing" ? "Update anyway" : "Update now", act: () => void api.updateDevice(device.id).then(onChanged, onChanged) }] : []),
                // One that only updates by hand: the note says why, this is how.
                ...(command ? [{ label: "Copy the update command", act: () => copyCommand(command) }] : []),
              ],
            },
          }
        : {})}
      actions={[
        { label: "Rename", act: () => setName(device.name) },
        { label: "Remove", danger: true, act: onRemove, confirm: { text: `Unpair ${device.name}? KOS cannot use it until you pair it again.`, yes: "Remove" } },
      ]}
      mark={MARKS[device.kind]}
      pills={
        <>
          {state}
          {update && !current && <Pill tone={update.tone}>{update.pill}</Pill>}
        </>
      }
      description={describeDevice(device)}
      {...(note || command ? { below: <>{note && <p className="setting-desc">{note}</p>}{command && <CommandLine command={command} />}</> } : {})}
    >
      {name !== null ? (
        <input
          className="kos-input"
          value={name}
          autoFocus
          aria-label="Device name"
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setName(null);
          }}
        />
      ) : (
        <>
          {device.session && (
            <button type="button" className="btn btn--sm" onClick={() => void api.stopDevice(device.id).then(onChanged, onChanged)}>
              Stop
            </button>
          )}
          {canUpdate(device) && (
            <button type="button" className="btn btn--sm" onClick={() => void api.updateDevice(device.id).then(onChanged, onChanged)}>
              {device.update?.reason === "signing" ? "Update anyway" : "Update now"}
            </button>
          )}
        </>
      )}
    </MenuRow>
  );
}

/**
 * Where the two apps come from, for an owner who has neither: both are built
 * from KOS's own folder, so each is one step there, said as the command to run.
 * On a VM that folder is not on the owner's computer: they build from a clone.
 */
function GetTheApps({ mac }: { mac: boolean }): ReactElement {
  return (
    <SettingRow
      label="Get the apps"
      below={
        <div className="device-get">
          <HowTo label="How to install KOS for Mac">
            <p>{mac ? "Open Terminal in KOS's folder" : "Clone KOS on your Mac, open Terminal in it"} and paste this.</p>
            <CommandLine command="packages/device-macos/scripts/bundle.sh --install" />
          </HowTo>
          <HowTo label="How to install KOS for Chrome">
            <p>
              {mac ? "In" : "Build it in that clone with pnpm build, then in"} chrome://extensions turn on Developer mode, press Load unpacked, and pick packages/browser-extension/dist in {mac ? "KOS's folder" : "the clone"}.
            </p>
          </HowTo>
        </div>
      }
    />
  );
}

function PairingCode({ code, now, mac, onDone }: { code: DeviceCode; now: number; mac: boolean; onDone: () => void }): ReactElement {
  const origin = window.location.origin;
  const link = pairingLink(origin, code.code);
  const left = Math.max(0, Math.ceil((code.expiresAt - now) / 60_000));
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string): void => {
    void navigator.clipboard.writeText(text).then(() => setCopied(what));
  };
  return (
    <div className="device-pair">
      <p className="device-code" aria-label="Pairing code">
        {code.code}
      </p>
      <p className="hint">
        {left > 0
          ? `This code works once, for ${left} more minute${left === 1 ? "" : "s"}.`
          : "This code has expired. Make another."}
      </p>
      {left > 0 && code.cloud && (
        <>
          <p className="hint">Nothing typed or decided in the cloud browser speaks for you.</p>
          <HowTo label="How to pair it">
            <p>In the cloud browser's viewer: open KOS for Chrome from the puzzle piece, paste the link from Copy link, name it Cloud browser, and Pair.</p>
          </HowTo>
        </>
      )}
      {left > 0 && !code.cloud && (
        <HowTo label="How to pair">
          <ol>
            {mac && <li>On this Mac: press Open KOS for Mac, and it pairs on its own.</li>}
            <li>{mac ? "On another Mac" : "On a Mac"}: open KOS for Mac, choose Add a KOS, and paste the link from Copy link. Or type this KOS's address, {origin}, and the code.</li>
            <li>In Chrome: open KOS for Chrome from the toolbar, choose Add a KOS, and paste the same link.</li>
          </ol>
        </HowTo>
      )}
      {code.lan && !code.cloud && left > 0 && (
        <p className="hint">
          iPhone on this Wi-Fi: {code.lan.url}. Check it shows <strong>{code.lan.words}</strong> before you pair.
        </p>
      )}
      <div className="set-inline">
        {!code.cloud && mac && (
          <a className="btn btn--primary btn--sm" href={link}>
            Open KOS for Mac
          </a>
        )}
        <button type="button" className="btn btn--sm" onClick={() => copy("link", link)}>
          {copied === "link" ? "Link copied" : "Copy link"}
        </button>
        {code.lan && !code.cloud && (
          <button type="button" className="btn btn--sm" onClick={() => copy("phone", phoneLink(code.lan!.url, code.code, code.lan!.pin))}>
            {copied === "phone" ? "Phone link copied" : "Copy phone link"}
          </button>
        )}
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => copy("code", code.code)}>
          {copied === "code" ? "Code copied" : "Copy code"}
        </button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}


/** A Mac just unpaired whose key still opens the vault. */
interface VaultKeyLeft {
  locked: boolean;
  slot: string;
  name: string;
}

/** After unpairing a Mac that opens the vault at login: its key taken away too, with the passphrase, or left as it is. */
function EndVaultKey({ left, onVault, onClose }: { left: VaultKeyLeft | null; onVault: () => void; onClose: () => void }): ReactElement {
  // The one it was open on is drawn while it slides away.
  const last = useRef(left);
  if (left) last.current = left;
  const shown = left ?? last.current;
  const words = shown && `${shown.name} keeps a key to the vault.`;
  return (
    <Drawer open={left !== null} title="Unlock at login" onClose={onClose}>
      {shown && words && <LoginOff key={shown.slot} slot={shown.slot} locked={shown.locked} hint={words} onChanged={onVault} onClose={onClose} />}
    </Drawer>
  );
}

const nothing = (): void => undefined;

/** The devices tab's own cards: paired devices and pairing, sessions, the browser KOS works in, phones and updates. */
export function DevicesPanel({ browser, phone, seed, onVault = nothing }: { /** Told when the vault was opened or a key to it went, for what else shows it. */ onVault?: () => void; browser?: ReactElement; phone?: ReactElement; /** The devices as the page already read them: drawn at once, and read again here with the rest. */ seed?: PairedDevice[] | null } = {}): ReactElement {
  const { host } = useScope();
  const mac = onMacHost(host);
  const [devices, setDevices] = useState<PairedDevice[] | null>(seed ?? null);
  const [settings, setSettings] = useState<ComputerSettings | null>(null);
  const [lan, setLan] = useState<LanStatus | undefined>(undefined);
  const [push, setPush] = useState<PushStatus | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [joined, setJoined] = useState<string | null>(null);
  const [left, setLeft] = useState<VaultKeyLeft | null>(null);
  const known = useRef<Set<string> | null>(null);
  const kept = useRef<ComputerSettings | null>(null);
  /** Each setting's one live Undo: a newer change to it puts the older toast away. */
  const live = useRef(new Map<keyof ComputerSettings, ToastHandle>());

  const load = useCallback(() => {
    void api.devices().then(
      (r) => {
        setError(null);
        setDevices(r.devices);
        setSettings(r.settings);
        kept.current = r.settings;
        setLan(r.lan);
        setPush(r.push);
        // A device that appears while a code is up is the one that used it.
        const before = known.current;
        known.current = new Set(r.devices.map((d) => d.id));
        const fresh = before ? r.devices.find((d) => !before.has(d.id)) : undefined;
        if (fresh) {
          setCode(null);
          setJoined(fresh.name);
        }
      },
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      load();
      setNow(Date.now());
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  /** A change shown at once, written, and said with Undo, which writes what was there before. */
  const change: Change = (patch, words) => {
    const before = kept.current;
    if (!before) return;
    const undo = Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as keyof ComputerSettings]])) as Partial<ComputerSettings>;
    const keys = Object.keys(patch) as (keyof ComputerSettings)[];
    const write = (p: Partial<ComputerSettings>, back?: Partial<ComputerSettings>): void => {
      for (const k of keys) {
        live.current.get(k)?.dismiss();
        live.current.delete(k);
      }
      setSettings((s) => (s ? { ...s, ...p } : s));
      void api.setComputerSettings(p).then(
        (next) => {
          setSettings(next);
          kept.current = next;
          // The listener follows the setting at once; its address and words come with the next read.
          if (p.lan !== undefined) load();
          if (back) {
            const said = toast.success(words, {
              action: {
                label: "Undo",
                // Only while what it set is still what is kept.
                run: () => {
                  if (keys.every((k) => kept.current?.[k] === p[k])) write(back);
                },
              },
            });
            for (const k of keys) live.current.set(k, said);
          } else toast.success(`Put back: ${words}`);
        },
        (err: unknown) => {
          setSettings(kept.current);
          toast.error(err);
        },
      );
    };
    write(patch, undo);
  };

  const savePush = (patch: Partial<PushSettings>, words: string): void => {
    void api.setPush(patch).then(
      (next) => {
        setPush(next);
        toast.success(words);
      },
      (err: unknown) => toast.error(err),
    );
  };

  const add = (cloud: boolean): void => {
    setJoined(null);
    void api.deviceCode(cloud).then((made) => setCode(cloud ? { ...made, cloud } : made), (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  /** Unpaired; one that opened the vault keeps a key to it, so ending that is offered next. */
  const unpair = async (device: PairedDevice): Promise<void> => {
    const before = await secretsApi.status().catch(() => null);
    await api.removeDevice(device.id).catch(toast.error);
    load();
    const after = await secretsApi.status().catch(() => null);
    const slot = after?.devices?.find((d) => !d.device && before?.devices?.some((was) => was.id === d.id && was.device === device.id));
    onVault();
    if (after && slot) setLeft({ locked: after.state === "locked", slot: slot.id, name: slot.name });
  };

  if (error) return <p className="hint">{error}</p>;
  if (!devices) return <SettingsLoading cards={[3, 4]} detail={false} />;
  const online = devices.filter((d) => d.online).length;
  const inUse = devices.filter((d) => d.session).length;
  const behind = devices.filter((d) => d.update?.state === "behind").length;
  const options = settings ? [...new Set([...ASK_MINUTES, settings.askMinutes])].sort((a, b) => a - b) : ASK_MINUTES;
  const chrome = devices.some((d) => d.kind === "browser");
  return (
    <>
      <EndVaultKey left={left} onVault={onVault} onClose={() => setLeft(null)} />
      <StatusStrip
        facts={[
          { label: "Devices", value: devices.length ? `${online} of ${devices.length} online` : "None paired", ...(devices.length ? { detail: devices.map((d) => d.name).join(", "), tone: "ok" as const } : {}) },
          { label: "Sessions", value: inUse ? `${inUse} in use` : "None now" },
          { label: "Updates", value: behind ? `${behind} behind` : "Up to date", ...(behind ? { tone: "warn" as const } : {}) },
        ]}
      />
      <SettingsCard
        title="Devices"
        sub="Asks before a session, unless you chose Always allow or Auto's Start sessions too. Click or type on it to pause."
        action={
          code ? undefined : (
            <>
              <button type="button" className="btn btn--sm btn--ghost" data-field="Add the cloud browser" onClick={() => add(true)}>
                Add the cloud browser
              </button>
              <button type="button" className="btn btn--sm" data-field="Add a device" onClick={() => add(false)}>
                Add a device
              </button>
            </>
          )
        }
        {...(joined ? { note: <span>Paired {joined}.</span> } : {})}
      >
        {devices.length === 0 && !code && <SettingRow label="Nothing paired yet" />}
        {devices.length === 0 && !code && <GetTheApps mac={mac} />}
        {devices.map((d) => (
          <DeviceRow key={d.id} device={d} push={push} onChanged={load} onRemove={() => void unpair(d)} />
        ))}
        {code && (
          <div className="settings-card-body">
            <PairingCode code={code} now={now} mac={mac} onDone={() => setCode(null)} />
          </div>
        )}
      </SettingsCard>
      {settings && (
        <SettingsCard title="Sessions">
          <SettingRow label="KOS asks for" description="Each computer can allow less: its own longest session wins." wide>
            <Select label="KOS asks for" value={String(settings.askMinutes)} options={options.map((m) => ({ value: String(m), label: minutesLabel(m) }))} onChange={(v) => change({ askMinutes: Number(v) }, `KOS asks for ${minutesLabel(Number(v))}`)} />
          </SettingRow>
          <SettingRow label="Work you did not start may use a computer" description="A schedule, a blob's own timer or a guest in a channel may ask for a session; the computer asks you first, unless you chose Always allow." about="Off by default. On, the Inbox asks instead if you set the computer to.">
            <Switch label="Work you did not start may use a computer" on={settings.unattended} onChange={(on) => change({ unattended: on }, `Work you did not start may use a computer: ${on ? "on" : "off"}`)} />
          </SettingRow>
        </SettingsCard>
      )}
      {(settings && chrome) || browser ? (
        <SettingsCard title="Browser">
          {settings && chrome && (
            <SettingRow label="KOS works in" about="When a chat names no Chrome; naming one in a chat always wins, and the side panel works in its own Chrome. Each choice falls back to the other browser while its own is offline." wide>
              <Select label="KOS works in" value={settings.browser} options={BROWSER_CHOICES} onChange={(v) => change({ browser: v as ComputerSettings["browser"] }, `KOS works in ${BROWSER_CHOICES.find((c) => c.value === v)?.label.toLowerCase() ?? v}`)} />
            </SettingRow>
          )}
          {browser}
        </SettingsCard>
      ) : null}
      {settings && (
        <SettingsCard title="Phones">
          <PhoneRow settings={settings} lan={lan} onChange={change} />
          {phone}
          {push && (
            <details className="setting-fold" open={push.configured || Boolean(push.problem)}>
              <summary className="setting-fold-head">Advanced: phone notifications through Apple</summary>
              <PushRules onVault={onVault} push={push} onSave={savePush} />
            </details>
          )}
        </SettingsCard>
      )}
      {settings && (
        <SettingsCard title="Updates">
          <SettingRow
            label="Update devices on their own"
            about={mac ? "KOS for Chrome reloads itself once idle. KOS for Mac on this computer is rebuilt and reopened once idle, only when your signing key is set up, so it keeps its permissions. KOS for iPhone updates from Xcode." : "KOS for Chrome reloads itself once its side panel is idle. A KOS for Mac on another computer updates there; KOS for iPhone updates from Xcode."}
          >
            <Switch label="Update devices on their own" on={settings.autoUpdate} onChange={(on) => change({ autoUpdate: on }, `Update devices on their own: ${on ? "on" : "off"}`)} />
          </SettingRow>
        </SettingsCard>
      )}
    </>
  );
}
