import { PageBar } from "@kos/kit";
import type { ReactElement } from "react";

import { SpendPanel } from "./SpendPanel.js";

/**
 * What KOS has spent: tokens as each provider counted them, by model and by
 * day, and what they cost at the rates set here. A report, so a page of its
 * own under System, not a tab of Settings; Models links here.
 */
export function UsagePage(): ReactElement {
  return (
    <section className="usage-page">
      <PageBar title="Usage" details={{ about: "Tokens as each provider counted them, and what they cost." }} />
      <SpendPanel />
    </section>
  );
}
