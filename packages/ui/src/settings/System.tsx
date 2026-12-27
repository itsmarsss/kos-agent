import { DangerZone, SettingsCard, StatusStrip, toast, useUnconfirmed, type StatusFact } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api, type HostFacts, type RestartState } from "../api.js";
import { ConfirmButton } from "../kit.js";
import { useSettings } from "./data.js";
import { Note, Row } from "./rows.js";
import { onMacHost } from "./scope.js";
import { ScreenCard } from "./ScreenCard.js";
import { UpdatesCard } from "./Updates.js";

const WALLS = { all: "Commands walled off", part: "Commands partly walled off", none: "Commands not walled off", refused: "Commands refused" };

/** How far the container's commands are kept from KOS's keys, and why not whole; nothing to say off a VM. */
export function commandsFact({ commands }: Pick<HostFacts, "commands">): StatusFact[] {
  if (!commands) return [];
  return [
    { label: "Sandbox", value: WALLS[commands.holds], ...(commands.detail ? { detail: commands.detail, tone: "warn" } : {}) },
    ...(commands.refused ?? []).map(({ name, why }): StatusFact => ({ label: name, value: "Stopped", detail: why, tone: "warn" })),
  ];
}

/** Where KOS runs, its version and updates, what this device measures of its screen, restarting it, and halting it. */
export function SystemTab(): ReactElement {
  const s = useSettings();
  const { payload, host } = s;
  // A kept copy does not know whether KOS runs now: the readout waits for the answer.
  const unconfirmed = useUnconfirmed();
  const turnedOff = s.status?.serviceTurnedOff;
  const [restart, setRestart] = useState<RestartState | null>(s.status?.restart ?? null);
  // While the tab is open the restart's wait is read again, so "waiting on" stays true.
  useEffect(() => {
    const read = (): void => {
      void api.status().then((st) => setRestart(st.restart ?? null), () => undefined);
    };
    read();
    const t = window.setInterval(read, 3000);
    return () => window.clearInterval(t);
  }, []);
  const where = host.contained ? "A VM, in a container" : onMacHost(host) ? "This Mac" : "This computer";
  const halt = (halted: boolean): void => {
    void api.setKill(halted).then(
      () => {
        if (halted) toast.info("KOS halted", { description: "No turn or scheduled job runs until you resume it." });
        else toast.success("KOS resumed");
        s.reload();
      },
      (err: unknown) => toast.error(err),
    );
  };

  return (
    <>
      <StatusStrip
        facts={[
          unconfirmed
            ? { label: "KOS", value: "Checking" }
            : { label: "KOS", value: payload.halted ? "Halted" : "Running", ...(payload.halted ? { detail: "Nothing runs until you resume it" } : {}), tone: payload.halted ? "warn" : "ok" },
          { label: "Runs on", value: where },
          ...commandsFact(host),
          ...(turnedOff ? [{ label: "Start at login", value: "Turned off", detail: turnedOff, tone: "warn" as const }] : []),
          { label: "Restart", value: restart?.pending ? "Waiting" : "None asked for", ...(restart?.pending ? { detail: restart.busy.length ? `On ${restart.busy.join(", ")}` : "Restarting now" } : {}) },
        ]}
      />
      <SettingsCard title="Workspace">
        <Row label="Workspace" wide>
          <span className="setting-value setting-value--mono" title={payload.workspace}>
            {payload.workspace}
          </span>
        </Row>
        <Row label="Settings file" about="Outside the workspace, so KOS can't read your keys." wide>
          <span className="setting-value setting-value--mono" title={payload.envPath ?? undefined}>
            {payload.envPath ?? "none"}
          </span>
        </Row>
        {payload.sitesUrl && (
          <Row label="Sites served at" wide>
            <span className="setting-value setting-value--mono">{payload.sitesUrl}</span>
          </Row>
        )}
        <Row label="Show in Finder" scope="mac-host" onVm="hide">
          <button type="button" className="btn btn--sm" onClick={() => void api.openWorkspace().then(() => toast.success("Opened the workspace in Finder"), (err: unknown) => toast.error(err))}>
            Show in Finder
          </button>
        </Row>
      </SettingsCard>
      <UpdatesCard contained={host.contained} />
      <ScreenCard />
      <SettingsCard
        title="Restart"
        {...(restart?.pending
          ? { note: <Note>{restart.busy.length === 0 ? "Restarting now. The page reconnects on its own." : `Restarting when idle. Waiting on: ${restart.busy.join(", ")}.`}</Note> }
          : {})}
      >
        <Row label="Restart KOS" description="Waits until no chat is mid-turn and no build is running.">
          {restart?.pending ? (
            <button type="button" className="btn btn--sm" onClick={() => void api.cancelRestart().then(setRestart, (err: unknown) => toast.error(err))}>
              Cancel restart
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--sm"
              disabled={restart !== null && !restart.supported}
              title={restart !== null && !restart.supported ? "Nothing would start KOS again: it is not running under launchd or kos start" : undefined}
              onClick={() => void api.requestRestart().then(setRestart, (err: unknown) => toast.error(err))}
            >
              Restart KOS
            </button>
          )}
        </Row>
      </SettingsCard>
      <DangerZone>
        <Row label="Halt KOS" description="Stops every turn and scheduled job until you resume.">
          {payload.halted ? (
            <button type="button" className="btn btn--sm btn--primary" onClick={() => halt(false)}>
              Resume KOS
            </button>
          ) : (
            <ConfirmButton label="Halt KOS" text="Halt KOS? Every turn stops now and no scheduled job runs until you resume." onConfirm={() => halt(true)} />
          )}
        </Row>
      </DangerZone>
    </>
  );
}
