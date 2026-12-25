import { Explain, SettingsCard, StatusStrip } from "@kos/kit";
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
          { label: "Check-ins", value: how ? (how.heartbeatMinutes ? `Every ${how.heartbeatMinutes} min` : "Off") : "…", detail: "KOS looking around on its own" },
          { label: "Approvals", value: how ? `${how.approvalMinutes} min` : "…", detail: "How long a chat waits on you" },
          { label: "Limits", value: changed ? `${changed} changed` : "Defaults", detail: changed ? "Each marked Changed below" : "As KOS ships them" },
        ]}
      />
      <SettingsCard title="Unattended work" sub={<Explain>The guards against a loop that runs all night.</Explain>}>
        <BehaviourSwitch k="autoFix" label="Try to fix failures on its own" description="The first time a schedule fails, KOS works out why and fixes it if it safely can." more="It tries once per schedule, and still asks you before anything risky. A schedule that fails tells you either way." />
        <BehaviourNumber k="heartbeatMinutes" label="Check in on its own" unit="min" description="Looks at what changed and messages you only if something needs you. 0 is off." more="The one setting that spends on a timer rather than because you asked." words="Check-ins" />
        <BehaviourNumber k="selfPromptsPerHour" label="Schedules that ask KOS, per hour" description="Schedules that ask KOS to think, not ones that run fixed steps. 0 stops them." />
        <BehaviourNumber
          k="catchUpHours"
          label="Run a missed schedule late, up to"
          unit="h"
          description="A schedule due while KOS was off or asleep runs when it is back, if no later than this."
          more="Later, it is skipped, noted under Runs, and the next one runs on time. One whose next run is under an hour away waits for it; weekly and monthly ones always run when KOS is back. 0 never runs a missed one."
          words="Missed schedules run late up to"
        />
      </SettingsCard>
      <SettingsCard title="Approvals">
        <BehaviourNumber k="approvalMinutes" label="Wait for your approval" unit="min" description="A chat waiting on your yes holds still this long; then no answer counts as no." words="Approval wait" />
        <BehaviourNumber k="approvalExpiryHours" label="An unanswered ask keeps" unit="h" description="An ask nobody waits on, such as a schedule's, leaves the Inbox after this." words="Unanswered asks keep for" />
      </SettingsCard>
      <SettingsCard title="Effort" sub="A step is one thought and one action. At the limit KOS stops and says it got stuck.">
        <BehaviourNumber k="maxSteps" label="Steps in a turn" description={<Explain>How many steps KOS may take to answer one message.</Explain>} />
        <BehaviourNumber k="screenSteps" label="Steps on a screen" description="Working a website or an app takes many clicks. Never fewer than the steps in a turn." more="Usually four times the steps in a turn." />
        <BehaviourNumber k="fixSteps" label="Steps in a fix attempt" description={<Explain>Working out why something failed is mostly reading, so it gets more.</Explain>} />
      </SettingsCard>
      <SettingsCard title="Builds">
        <BehaviourNumber k="agentMinutes" label="A build may run" unit="min" description="A build is stopped at this, whatever it is doing." words="Builds may run" />
        <BehaviourNumber k="agentTurns" label="Steps a build may take" description={<Explain>The same limit, counted in steps.</Explain>} />
        <BehaviourNumber k="stallMinutes" label="A build looks stuck after" unit="min" description="Of quiet. Only what the Builds page says; nothing is stopped." words="Builds look stuck after" />
      </SettingsCard>
    </>
  );
}
