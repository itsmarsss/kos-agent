import { Card, Collapse, DrawerRow, EmptyState, NavIcon, Row, RowGroup, When } from "@kos/kit";
import { useEffect, useState, type ReactElement } from "react";

import { api, type ArtifactSummary, type PageSummary } from "./api.js";
import { KIND_WORD } from "./artifactowner.js";
import { onTurnEnd } from "./progress.js";

/**
 * The artifacts a project or a blob owns, beside its chat: each one's kind,
 * title and when it changed, opening in place on a click. Beside the chat on
 * a wide screen; on a narrow one, a row under the chat that opens to the same
 * list.
 */

/** Whose rail it is: a project's, by its slug, or a blob's, by its name. */
export type RailOwner = { project: string } | { blob: string };

/** What an owner owns: the living blob's own (not what a removed blob of its name left), or a project's. */
export const ownedBy = (owner: RailOwner, a: Pick<PageSummary, "projectSlug" | "blob" | "blobRemoved">): boolean =>
  "blob" in owner ? a.blob === owner.blob && !a.blobRemoved : a.projectSlug === owner.project;

/**
 * Every artifact's title by its id, read again as each turn ends: what a
 * reference in KOS's words is called ("October spending memo"), where the
 * chip showed the id it was written with. Empty until the list has come.
 */
export function useArtifactTitles(): ReadonlyMap<string, string> {
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    let stale = false;
    const read = (): void =>
      void api
        .artifacts()
        .then((list) => !stale && setTitles(new Map(list.map((a) => [a.id, a.title]))))
        .catch(() => undefined);
    read();
    const stop = onTurnEnd(read);
    return () => {
      stale = true;
      stop();
    };
  }, []);
  return titles;
}

/**
 * An owner's artifacts, newest first. Read when the owner changes, when
 * `again` does (what is open in place was closed or changed), and when a turn
 * ends, since a turn is what makes one.
 */
export function useOwnedArtifacts(owner: RailOwner | undefined, again?: unknown): ArtifactSummary[] {
  const [items, setItems] = useState<ArtifactSummary[]>([]);
  // The owner as plain values, so an equal owner made anew by a parent's render reads nothing.
  const blob = owner && "blob" in owner ? owner.blob : undefined;
  const project = owner && "project" in owner ? owner.project : undefined;
  // Another owner's list is not shown while this one's is read.
  useEffect(() => setItems([]), [blob, project]);
  useEffect(() => {
    const whose: RailOwner | undefined = blob ? { blob } : project ? { project } : undefined;
    if (!whose) return;
    let stale = false;
    const read = (): void =>
      void api
        .artifacts()
        .then((list) => !stale && setItems(list.filter((a) => ownedBy(whose, a)).sort((a, b) => b.updatedAt - a.updatedAt)))
        .catch(() => undefined);
    read();
    const stop = onTurnEnd(read);
    return () => {
      stale = true;
      stop();
    };
  }, [blob, project, again]);
  return items;
}

export interface ArtifactRailProps {
  items: PageSummary[];
  /** The artifact open in place now, marked in the list. */
  open?: string;
  onOpen: (item: PageSummary) => void;
}

function Rows({ items, open, onOpen }: ArtifactRailProps): ReactElement {
  if (items.length === 0) return <EmptyState variant="inline">None yet</EmptyState>;
  return (
    <RowGroup bare label="Artifacts">
      {items.map((a) => (
        <Row key={a.id} id={a.id} size="compact" lead={<NavIcon name={a.artifactKind} />} tone="muted" title={a.title} label={`${a.title}, ${a.kind === "html" ? KIND_WORD[a.artifactKind] : "Widget page"}`} open={a.id === open} time={<When at={a.updatedAt} />} onOpen={() => onOpen(a)} />
      ))}
    </RowGroup>
  );
}

/** The list as a card, for the panel beside the chat. */
export function ArtifactRail(props: ArtifactRailProps): ReactElement {
  return (
    <Card className="project-panel-section" title="Artifacts" count={props.items.length}>
      <Rows {...props} />
    </Card>
  );
}

/** The list folded into one row, for under the chat on a narrow screen. */
export function ArtifactStrip(props: ArtifactRailProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  if (props.items.length === 0) return null;
  const latest = props.items[0]!;
  return (
    <div className="artifact-strip">
      <DrawerRow
        icon={<NavIcon name="artifacts" />}
        tone="muted"
        title={`Artifacts (${props.items.length})`}
        detail={`Latest: ${latest.title}`}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />
      <Collapse open={open}>
        <Rows
          {...props}
          onOpen={(a) => {
            setOpen(false);
            props.onOpen(a);
          }}
        />
      </Collapse>
    </div>
  );
}
