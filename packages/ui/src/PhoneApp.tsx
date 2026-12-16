import { Pill, SettingRow, Switch, toast, When } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { ConfirmButton } from "./kit.js";
import { Row } from "./settings/rows.js";
import { currentSubscription, isStandalone, platform, pushApi, pushSupport, subscribeHere, unsubscribeHere, useInstallPrompt, type PushBrowser, type PushSupport } from "./pwa.js";

/**
 * The dashboard on a phone (docs/pwa.md), rows of Settings, Devices, Phones: how to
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
    <>
      <InstallHint />
      <Row label="Notifications on this phone" scope="this-browser" description={notifyHint(support)} {...(here ? { pills: <Pill tone="ok">on</Pill> } : {})}>
        {here && (
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            onClick={() => void pushApi.test(here).then((r) => (r.sent ? toast.success("Sent. It should show in a moment.") : toast.warning("The push service did not take it; try turning notifications off and on.")), (err: unknown) => toast.error(err))}
          >
            Send a test
          </button>
        )}
        <Switch label="Notifications on this phone" on={here !== null} disabled={support !== "ok" || busy} onChange={turn} />
      </Row>
      {(browsers ?? []).map((b) => (
        <SettingRow
          key={b.id}
          label={b.label}
          field="Notifications on this phone"
          mark={b.label.charAt(0).toUpperCase()}
          pills={<>{b.id === here && <Pill tone="accent">This browser</Pill>}{remembers && !b.session && <Pill tone="muted">not remembered</Pill>}</>}
          description={<>{remembers && !b.session ? "Turned on in a browser KOS does not remember: it stops when the token changes. " : null}Notified since <When at={b.createdAt} />{b.lastSentAt ? <>, last <When at={b.lastSentAt} /></> : null}</>}
        >
          <ConfirmButton label="Revoke" className="btn btn--sm btn--ghost" confirmLabel="Revoke" text={`${b.label} gets no more notifications from KOS.`} onConfirm={() => void pushApi.revoke(b.id).then(load, load)} />
        </SettingRow>
      ))}
    </>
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
function InstallHint(): ReactElement {
  const install = useInstallPrompt();
  if (isStandalone()) return <SettingRow label="Install KOS on this phone" pills={<Pill tone="ok">Installed</Pill>} description="KOS is open from the Home Screen." />;
  const where = platform();
  return (
    <SettingRow
      label="Install KOS on this phone"
      description={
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
    </SettingRow>
  );
}
