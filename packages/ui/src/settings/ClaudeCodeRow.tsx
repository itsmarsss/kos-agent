import { Pill, SettingRow } from "@kos/kit";
import type { ClaudeCodeStatus } from "@kos/shared";
import type { ReactElement } from "react";

/** The Claude Code the host says it runs: its version and which copy, or why it cannot run, or what is off about it. No row when the host reports none. */
export function ClaudeCodeRow({ status }: { status: ClaudeCodeStatus | undefined }): ReactElement | null {
  if (!status) return null;
  const copy = status.source === "bundled" ? "Bundled with KOS" : status.path ? `Shared copy, ${status.path}` : "Shared copy";
  const pill = status.unavailable ? "Unavailable" : status.warning ? "Check" : null;
  // The host's own words, under the row at its whole width: the line above always says which copy runs.
  const reason = status.unavailable ?? status.warning;
  return (
    <SettingRow label="Claude Code" pills={pill ? <Pill tone="warn">{pill}</Pill> : undefined} description={copy} below={reason ? <span className="hint">{reason}</span> : undefined}>
      {status.version && !status.unavailable ? <span className="setting-value setting-value--mono">{status.version}</span> : undefined}
    </SettingRow>
  );
}
