import { Pill } from "@kos/kit";
import type { ReactElement, ReactNode } from "react";

import type { Behaviour } from "../api.js";
import { numberWords, switchWords, useBehaviour, useSettings } from "./data.js";
import { NumberRow, SwitchRow } from "./rows.js";

type NumberKey = { [K in keyof Behaviour]: Behaviour[K] extends number ? K : never }[keyof Behaviour];
type SwitchKey = { [K in keyof Behaviour]: Behaviour[K] extends boolean ? K : never }[keyof Behaviour];

/** Changed from its default, said beside the label, with Reset beside the control. */
function useChanged<K extends keyof Behaviour>(k: K, set: ((v: Behaviour[K]) => void) | undefined, now: Behaviour[K] | undefined): { pills?: ReactNode; reset?: ReactNode } {
  const { defaults } = useSettings();
  const usual = defaults?.[k];
  if (usual === undefined || now === undefined || now === usual || !set) return {};
  return {
    pills: <Pill tone="accent">Changed</Pill>,
    reset: (
      <button type="button" className="btn btn--sm btn--ghost" title={`Back to ${String(usual)}`} onClick={() => set(usual)}>
        Reset
      </button>
    ),
  };
}

/** One of Behaviour's numbers as a row: saved on blur, held to its range by the host, Changed when it is not the default. */
export function BehaviourNumber({ k, label, unit, description, about, words }: { k: NumberKey; label: string; unit?: string; description?: ReactNode; about?: ReactNode; words?: string }): ReactElement {
  const { limits } = useSettings();
  const control = useBehaviour(k, numberWords(words ?? label, unit));
  const changed = useChanged(k, control?.set, control?.value);
  const range = limits[k];
  return (
    <NumberRow
      label={label}
      control={control}
      {...(unit ? { unit } : {})}
      {...(range ? { range } : {})}
      {...(description ? { description } : {})}
      {...(about ? { about } : {})}
      {...(changed.pills ? { pills: changed.pills } : {})}
      {...(changed.reset ? { after: changed.reset } : {})}
    />
  );
}

/** One of Behaviour's switches as a row. */
export function BehaviourSwitch({ k, label, description, about }: { k: SwitchKey; label: string; description?: ReactNode; about?: ReactNode }): ReactElement {
  const control = useBehaviour(k, switchWords(label));
  return <SwitchRow label={label} control={control} {...(description ? { description } : {})} {...(about ? { about } : {})} />;
}
