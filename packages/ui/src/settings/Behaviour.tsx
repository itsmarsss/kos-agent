import { SettingsCard, StatusStrip } from "@kos/kit";
import type { ReactElement } from "react";

import { useSettings } from "./data.js";
import { BehaviourNumber, BehaviourSwitch } from "./behaviourrows.js";
import { changedCount } from "./needs.js";

/** How KOS acts when nobody is watching: what runs on its own, how long an ask waits, how hard a turn tries, and builds. */
export function BehaviourTab(): ReactElement {
  const { how, defaults } = useSettings();
  const changed = changedCount(how, defaults);
  return (
    <>
      <StatusStrip
        facts={[
          { label: "Check-ins", value: how ? (how.heartbeatMinutes ? `Every ${how.heartbeatMinutes} min` : "Off") : "…" },
          { label: "Approvals", value: how ? `${how.approvalMinutes} min` : "…" },
          { label: "Limits", value: changed ? `${changed} changed` : "Defaults" },
        ]}
      />
      <SettingsCard title="Unattended work">
        <BehaviourSwitch k="autoFix" label="Try to fix failures on its own" about="Once per schedule: KOS works out why it failed and fixes it if it safely can. Anything risky still asks you, and a failure tells you either way." />
        <BehaviourNumber k="heartbeatMinutes" label="Check in on its own" unit="min" description="0 is off." about="KOS looks at what changed and messages you only if something needs you. The one setting that spends on a timer." words="Check-ins" />
        <BehaviourNumber k="selfPromptsPerHour" label="Schedules that ask KOS, per hour" description="0 stops them." about="Counts schedules that ask KOS to think, not ones that run fixed steps." />
        <BehaviourNumber
          k="catchUpHours"
          label="Run a missed schedule late, up to"
          unit="h"
          description="0 never runs a missed one."
          about="Later than this it is skipped and noted under Runs. One due again within the hour waits for that run; weekly and monthly ones always run."
          words="Missed schedules run late up to"
        />
      </SettingsCard>
      <SettingsCard title="Approvals">
        <BehaviourNumber k="approvalMinutes" label="Wait for your approval" unit="min" description="A chat waits this long; then no answer counts as no." words="Approval wait" />
        <BehaviourNumber k="approvalExpiryHours" label="An unanswered ask keeps" unit="h" about="An ask nobody waits on, such as a schedule's, leaves the Inbox after this." words="Unanswered asks keep for" />
      </SettingsCard>
      <SettingsCard title="Effort" about="A step is one thought and one action. At the limit KOS stops and says it got stuck.">
        <BehaviourNumber k="maxSteps" label="Steps in a turn" />
        <BehaviourNumber k="screenSteps" label="Steps on a screen" description="Never fewer than the steps in a turn." />
        <BehaviourNumber k="fixSteps" label="Steps in a fix attempt" />
      </SettingsCard>
      <SettingsCard title="Builds">
        <BehaviourNumber k="agentMinutes" label="A build may run" unit="min" words="Builds may run" />
        <BehaviourNumber k="agentTurns" label="Steps a build may take" />
        <BehaviourNumber k="stallMinutes" label="A build looks stuck after" unit="min" description="Nothing is stopped." words="Builds look stuck after" />
      </SettingsCard>
    </>
  );
}
