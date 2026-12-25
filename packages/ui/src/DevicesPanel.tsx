import { timeWords } from "@kos/shared";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Pill, SettingRow, SettingsCard, SettingsLoading, StatusStrip, Switch, toast, type ToastHandle, type Tone } from "@kos/kit";

import type { SecretSummary } from "@kos/shared";

import { api, type ComputerSettings, type DeviceBuild, type DeviceCode, type LanStatus, type PairedDevice, type PushSettings, type PushStatus } from "./api.js";
import { CommandLine } from "./kit.js";

import { secretsApi } from "./secrets.js";
import { Select } from "./Select.js";
import { useScope } from "./settings/data.js";
import { MenuRow, Row } from "./settings/rows.js";
import { onMacHost } from "./settings/scope.js";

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
      explain="Phones reach this KOS over Tailscale, at the address you open the dashboard at. A VM has no home Wi-Fi."
      description={
        lan?.error ??
        `${
          lan?.forced
            ? `On, set by KOS_DEVICE_LAN on the host. ${where ?? ""}`
            : on
              ? `KOS for iPhone reaches KOS at ${where ?? "its own address."} Only pairing and the device line answer there; the dashboard stays on this computer.`
              : "Off by default. On, KOS for iPhone on your home Wi-Fi can pair and chat with KOS over a line of its own, encrypted and pinned at pairing; the dashboard stays on this computer."
        } ${SHARED_WIFI}`
      }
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
function PushText({ label, hint, field, value, placeholder, disabled, onSave }: { label: string; hint: string; field: keyof PushSettings; value: string; placeholder: string; disabled: boolean; onSave: (patch: Partial<PushSettings>, words: string) => void }): ReactElement {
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
    <SettingRow label={label} description={hint} wide>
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
  if (push.configured) return push.source === "env" ? "On, set when KOS was started. Each iPhone with notifications on gets KOS's asks, to approve or deny from the lock screen." : "On. Each iPhone with notifications on gets KOS's asks, to approve or deny from the lock screen.";
  return "Off. To get KOS's asks on an iPhone's lock screen, you need an Apple developer account and a push key from Apple; the fields below say where each part comes from.";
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
      ? "KOS's cloud browser, a Chromium beside KOS on its server, through KOS for Chrome; you watch and take over in its viewer"
      : browser
      ? `Your own Chrome${d.os ? ` on ${d.os}` : ""}, through KOS for Chrome; not KOS's browser`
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
function PushRules({ push, onSave }: { push: PushStatus; onSave: (patch: Partial<PushSettings>, words: string) => void }): ReactElement {
  const [secrets, setSecrets] = useState<SecretSummary[]>([]);
  useEffect(() => {
    void secretsApi.list().then((all) => setSecrets(all.filter((s) => s.source === "vault" && (s.kind === "note" || s.kind === "apikey"))), () => setSecrets([]));
  }, []);
  const fromEnv = push.source === "env";
  const p = push.settings;
  const options = [{ value: "", label: "None" }, ...secrets.map((s) => ({ value: s.handle, label: s.label, hint: s.handle }))];
  if (p.secret && !secrets.some((s) => s.handle === p.secret)) options.push({ value: p.secret, label: p.secret, hint: "not in the vault" });
  return (
    <>
      <SettingRow label="Phone notifications" pills={<Pill tone={push.problem ? "warn" : push.configured ? "ok" : "muted"}>{push.problem ? "Not working" : push.configured ? "On" : "Off"}</Pill>} description={pushStanding(push)} />
      <SettingRow label="APNs key" description="The .p8 file's text, added on the Secrets page as a note. KOS reads it from the vault and never shows it." wide>
        <Select label="APNs key" value={p.secret} options={options} disabled={fromEnv} onChange={(secret) => onSave({ secret }, secret ? "APNs key chosen" : "APNs key cleared")} />
      </SettingRow>
      <PushText label="Key ID" field="keyId" value={p.keyId} placeholder="ABC123DEFG" disabled={fromEnv} onSave={onSave} hint="The 10 letters and digits Apple shows beside the key." />
      <PushText label="Team ID" field="teamId" value={p.teamId} placeholder="DEF123GHIJ" disabled={fromEnv} onSave={onSave} hint="Your Apple developer team's, under Membership." />
      <PushText label="Bundle ID" field="topic" value={p.topic} placeholder="com.you.kos-phone" disabled={fromEnv} onSave={onSave} hint="KOS for iPhone's, as its Xcode target signs it." />
    </>
  );
}

/** A device's mark: its kind in a letter. */
const MARKS: Record<PairedDevice["kind"], string> = { computer: "M", browser: "C", phone: "P" };

function DeviceRow({ device, push, onChanged }: { device: PairedDevice; push: PushStatus | undefined; onChanged: () => void }): ReactElement {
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
        { label: "Remove", danger: true, act: () => void api.removeDevice(device.id).then(onChanged, onChanged), confirm: { text: `Unpair ${device.name}? KOS forgets its key and cannot use it until you pair it again.`, yes: `Remove ${device.name}` } },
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
  const where = mac ? "KOS's folder" : "a clone of KOS on your Mac";
  return (
    <SettingRow
      label="Get the apps"
      description={`Neither app is in a store yet: each is made from ${where}, once. Do this first, then Add a device.`}
      below={
        <div className="device-get">
          <p className="hint">KOS for Mac lets KOS work a Mac. {mac ? "Open Terminal in KOS's folder" : "Clone KOS on your Mac, open Terminal in it"} and paste this; it builds the app and puts it in Applications:</p>
          <CommandLine command="packages/device-macos/scripts/bundle.sh --install" />
          <p className="hint">
            KOS for Chrome lets KOS work in tabs of your own Chrome. {mac ? "" : "Build it in that clone with pnpm build, then: "}In Chrome, open chrome://extensions, turn on Developer mode, press Load unpacked, and pick packages/browser-extension/dist in {mac ? "KOS's folder" : "the clone"}.
          </p>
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
        <p className="hint">
          In the cloud browser's viewer: open KOS for Chrome from the puzzle piece, paste the link from Copy link, name it Cloud browser, and Pair. It pairs as KOS's cloud browser: KOS works in it, and nothing typed or decided there speaks for you.
        </p>
      )}
      {left > 0 && !code.cloud && (
        <ol className="device-steps hint">
          {mac && <li>On this Mac: press Open KOS for Mac below, and it pairs on its own.</li>}
          <li>{mac ? "On another Mac" : "On a Mac"}: open KOS for Mac, choose Add a KOS, and paste the link from Copy link. Or type this KOS's address, {origin}, and the code.</li>
          <li>In Chrome: open KOS for Chrome from the toolbar, choose Add a KOS, and paste the same link.</li>
        </ol>
      )}
      {code.lan && left > 0 && (
        <p className="hint">
          On an iPhone on this Wi-Fi, paste the phone link into KOS for iPhone, or enter {code.lan.url} and this code. Check your iPhone shows{" "}
          <strong>{code.lan.words}</strong> before you pair.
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
        {code.lan && (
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


/** The devices tab's own cards: paired devices and pairing, sessions, the browser KOS works in, phones and updates. */
export function DevicesPanel({ browser, phone, seed }: { browser?: ReactElement; phone?: ReactElement; /** The devices as the page already read them: drawn at once, and read again here with the rest. */ seed?: PairedDevice[] | null } = {}): ReactElement {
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

  if (error) return <p className="hint">{error}</p>;
  if (!devices) return <SettingsLoading cards={[3, 4]} />;
  const online = devices.filter((d) => d.online).length;
  const inUse = devices.filter((d) => d.session).length;
  const behind = devices.filter((d) => d.update?.state === "behind").length;
  const options = settings ? [...new Set([...ASK_MINUTES, settings.askMinutes])].sort((a, b) => a - b) : ASK_MINUTES;
  const chrome = devices.some((d) => d.kind === "browser");
  return (
    <>
      <StatusStrip
        facts={[
          { label: "Devices", value: devices.length ? `${online} of ${devices.length} online` : "None paired", detail: devices.length ? devices.map((d) => d.name).join(", ") : "Add a device below", ...(devices.length ? { tone: "ok" as const } : {}) },
          { label: "Sessions", value: inUse ? `${inUse} in use` : "None now", detail: settings ? `KOS asks for ${minutesLabel(settings.askMinutes)}` : "" },
          { label: "Updates", value: behind ? `${behind} behind` : "Up to date", detail: settings?.autoUpdate ? "Devices update on their own" : "Updated by hand", ...(behind ? { tone: "warn" as const } : {}) },
        ]}
      />
      <SettingsCard
        title="Devices"
        sub="Each asks you before every session, shows you whenever KOS is in control, and pauses the moment you touch the mouse or keyboard."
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
        {devices.length === 0 && !code && <SettingRow label="Nothing paired yet" description="Get KOS for Mac or KOS for Chrome below, then press Add a device." />}
        {devices.length === 0 && !code && <GetTheApps mac={mac} />}
        {devices.map((d) => (
          <DeviceRow key={d.id} device={d} push={push} onChanged={load} />
        ))}
        {code && (
          <div className="settings-card-body">
            <PairingCode code={code} now={now} mac={mac} onDone={() => setCode(null)} />
          </div>
        )}
      </SettingsCard>
      {settings && (
        <SettingsCard title="Sessions">
          <SettingRow label="KOS asks for" description="When the chat does not say. Each computer can allow less: its own longest session wins." wide>
            <Select label="KOS asks for" value={String(settings.askMinutes)} options={options.map((m) => ({ value: String(m), label: minutesLabel(m) }))} onChange={(v) => change({ askMinutes: Number(v) }, `KOS asks for ${minutesLabel(Number(v))}`)} />
          </SettingRow>
          <SettingRow label="Work you did not start may use a computer" description="A schedule, a blob's own timer or a guest in a channel may ask for a session; the computer still asks you first." more="Off by default. On, the Inbox asks instead if you set the computer to.">
            <Switch label="Work you did not start may use a computer" on={settings.unattended} onChange={(on) => change({ unattended: on }, `Work you did not start may use a computer: ${on ? "on" : "off"}`)} />
          </SettingRow>
        </SettingsCard>
      )}
      {(settings && chrome) || browser ? (
        <SettingsCard title="Browser">
          {settings && chrome && (
            <SettingRow label="KOS works in" description="When a chat names no Chrome. Naming one in a chat always wins; the side panel works in its own Chrome." more="The cloud browser while it is online, else your Chrome; your Chrome while it is online, else the cloud browser; or KOS asks you which." wide>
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
              <PushRules push={push} onSave={savePush} />
            </details>
          )}
        </SettingsCard>
      )}
      {settings && (
        <SettingsCard title="Updates">
          <SettingRow
            label="Update devices on their own"
            description={mac ? "KOS for Chrome reloads itself once idle; KOS for Mac on this computer is rebuilt and reopened once idle." : "KOS for Chrome reloads itself into KOS's new build once its side panel is idle."}
            more={mac ? "KOS for Mac rebuilds only when your signing key is set up, so it keeps its permissions. KOS for iPhone updates from Xcode; it says when one is ready." : "A KOS for Mac on another computer updates there. KOS for iPhone updates from Xcode; it says when one is ready."}
          >
            <Switch label="Update devices on their own" on={settings.autoUpdate} onChange={(on) => change({ autoUpdate: on }, `Update devices on their own: ${on ? "on" : "off"}`)} />
          </SettingRow>
        </SettingsCard>
      )}
    </>
  );
}
