import type { PageStore } from "../systems/pages.js";

/**
 * Artifacts as a call found and left them. An artifact keeps every write
 * as a version, so an undo needs no copy of its own: one the turn changed
 * goes back to the version it was at (itself kept as a new version), one
 * it made goes to the trash, which is as far as KOS ever takes one away.
 */

export interface ArtifactState {
  title: string;
  description?: string;
  version: number | null;
  owner: string;
  trashed: boolean;
}

export type Artifacts = Map<string, ArtifactState>;

export interface ArtifactChange {
  id: string;
  before: ArtifactState | null;
  after: ArtifactState | null;
}

const ownerOf = (r: { projectSlug: string | null; blobId?: string }): string => (r.blobId ? `blob:${r.blobId}` : (r.projectSlug ?? "workspace"));

export function readArtifacts(pages: PageStore): Artifacts {
  const out: Artifacts = new Map();
  for (const trashed of [false, true]) {
    for (const r of pages.list(undefined, { trashed })) {
      out.set(r.id, { title: r.title, ...(r.description ? { description: r.description } : {}), version: pages.latestVersion(r.id) ?? null, owner: ownerOf(r), trashed });
    }
  }
  return out;
}

export const sameArtifact = (a: ArtifactState | null, b: ArtifactState | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export function artifactChanges(before: Artifacts, after: Artifacts): ArtifactChange[] {
  const out: ArtifactChange[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(id) ?? null;
    const a = after.get(id) ?? null;
    if (!sameArtifact(b, a)) out.push({ id, before: b, after: a });
  }
  return out;
}

/** Why an artifact's change cannot be put back, or undefined when it can. */
export function artifactRefusal(change: { before: ArtifactState | null; after: ArtifactState | null }): string | undefined {
  const { before, after } = change;
  if (!after) return "it was removed for good, which KOS never does itself";
  if (before && before.owner !== after.owner) return "it was moved to another owner: move it back from the Artifacts page";
  if (before && before.trashed !== after.trashed) return "it went in or out of the trash: change that from the Artifacts page";
  if (before && before.version !== after.version && before.version === null) return "it had no version to go back to";
  return undefined;
}

/** Put an artifact back as it was: its version, its title and description; one the turn made goes to the trash. */
export function restoreArtifact(pages: PageStore, id: string, before: ArtifactState | null): void {
  if (!before) {
    pages.trash(id);
    return;
  }
  if (before.version !== null && pages.latestVersion(id) !== before.version) pages.rollback(id, before.version);
  const now = pages.record(id);
  if (now && (now.title !== before.title || (now.description ?? "") !== (before.description ?? ""))) {
    pages.rename(id, { title: before.title, description: before.description ?? "" });
  }
}
