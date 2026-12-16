import { Pill, Switch, toast, When } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { ConfirmButton, FieldRow } from "./kit.js";
import { currentSubscription, isStandalone, platform, pushApi, pushSupport, subscribeHere, unsubscribeHere, useInstallPrompt, type PushBrowser, type PushSupport } from "./pwa.js";

/**
 * The dashboard on a phone (docs/pwa.md), under Settings, Devices: how to
 * put it on the Home Screen, this browser's notifications from KOS, and
 * each browser that has them, to revoke.
 */
export function PhoneApp(): ReactElement {
  const [browsers, setBrowsers] = useState<PushBrowser[] | null>(null);
  const [remembers, setRemembers] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const support = pushSupport();

  const load = useCallback(() => {
    void pushApi.list().then(
      (r) => {
        setBrowsers(r.browsers);
        setRemembers(r.remembers);
      },
      () => setBrowsers([]),
    );
    if (support !== "ok") return;
    // On here only when this browser has a subscription and KOS still keeps it (revoked elsewhere, it is off).
    void currentSubscription()
      .then((sub) => (sub ? pushApi.lookup(sub.endpoint) : null))
      .then((b) => setHere(b?.id ?? null), () => setHere(null));
  }, [support]);
  useEffect(load, [load]);

  const turn = (on: boolean): void => {
    setBusy(true);
    void (on ? subscribeHere().then((b) => setHere(b.id)) : unsubscribeHere().then(() => setHere(null)))
      .catch((err: unknown) => toast.error(err))
      .finally(() => {
        setBusy(false);
        load();
      });
  };

  return (
    <div className="set-group device-rules">
      <h2>KOS on this phone</h2>
      <InstallHint />
      <FieldRow label="Notifications on this phone" hint={notifyHint(support)} badge={here ? <Pill tone="ok">on</Pill> : null}>
        <Switch label="Notifications on this phone" on={here !== null} disabled={support !== "ok" || busy} onChange={turn} />
      </FieldRow>
      {here && (
        <div className="set-inline">
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void pushApi.test(here).then((r) => (r.sent ? toast.success("Sent. It should show in a moment.") : toast.warning("The push service did not take it; try turning notifications off and on.")), (err: unknown) => toast.error(err))}
          >
            Send a test
          </button>
        </div>
      )}
      {browsers && browsers.length > 0 && (
        <div className="set-rows">
          {browsers.map((b) => (
            <FieldRow key={b.id} label={b.label} badge={<>{b.id === here && <Pill tone="accent">this one</Pill>}{remembers && !b.session && <Pill tone="muted">not remembered</Pill>}</>} hint={<>{remembers && !b.session ? "Turned on in a browser KOS does not remember: it stops when the token changes. " : null}On since <When at={b.createdAt} />{b.lastSentAt ? <>, last notified <When at={b.lastSentAt} /></> : null}</>}>
              <ConfirmButton label="Revoke" confirmLabel="Revoke" text={`${b.label} gets no more notifications from KOS.`} onConfirm={() => void pushApi.revoke(b.id).then(load, load)} />
            </FieldRow>
          ))}
        </div>
      )}
    </div>
  );
}

function notifyHint(support: PushSupport): string {
  switch (support) {
    case "install-first":
      return "On an iPhone, KOS can notify you only from the Home Screen: add it there first (below), open it from there, then turn this on.";
    case "insecure":
      return "Notifications need KOS over https, as through Tailscale Serve: this address is plain http.";
    case "unsupported":
      return "This browser does not take notifications from websites.";
    default:
      return "KOS's asks, reminders and failures, and what it tells you, on this phone's lock screen. A press opens them here.";
  }
}

/** How to put KOS on this phone's Home Screen: Chrome's own prompt where it offers one, else the steps for the platform. */
function InstallHint(): ReactElement | null {
  const install = useInstallPrompt();
  if (isStandalone()) return <p className="hint">KOS is open from the Home Screen.</p>;
  const where = platform();
  return (
    <FieldRow
      label="Install KOS on this phone"
      hint={
        install
          ? "KOS opens on its own, full screen, from the Home Screen, and can notify you."
          : where === "ios"
            ? "In Safari, press Share, then Add to Home Screen, then Add. Open KOS from its icon: notifications work only there."
            : where === "android"
              ? "In Chrome, open the menu (⋮), then Add to Home screen, then Install."
              : "On your phone, open this address and add it to the Home Screen: Share, Add to Home Screen on an iPhone; the menu, Add to Home screen in Chrome on Android."
      }
    >
      {install ? (
        <button type="button" className="btn btn--sm btn--primary" onClick={() => void install()}>
          Install
        </button>
      ) : null}
    </FieldRow>
  );
}
