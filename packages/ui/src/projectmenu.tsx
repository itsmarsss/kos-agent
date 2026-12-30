import { heldItems, type HeldMenuOf } from "@kos/kit";
import type { ReactElement } from "react";

import type { Project } from "./api.js";
import { ConfirmRow } from "./kit.js";
import { goTo } from "./navhistory.js";
import { deleteWords } from "./ProjectPane.js";
import { hrefFor } from "./routes.js";

/** What a long press on a project offers, the same from the Projects page and from the chats: KOS's own (Maintenance) is not the owner's to edit, archive or delete. */
export function projectMenu(p: Project, mark: ReactElement, act: { open: () => void; details: () => void; edit: () => void; schedule: () => void; status: (status: string) => void; remove?: (() => void) | undefined }): HeldMenuOf {
  const own = p.type !== "system";
  const archived = p.status === "archived";
  return {
    label: p.name,
    mark,
    items: heldItems([
      { label: "Open", act: act.open },
      { label: "Details", act: act.details },
      own && { label: "Edit", act: act.edit },
      { label: "New schedule", act: act.schedule },
      { label: "Open in Files", act: () => goTo(hrefFor({ name: "files", path: `projects/${p.slug}` })) },
      own && { label: archived ? "Unarchive" : "Archive", act: () => act.status(archived ? "active" : "archived") },
    ]),
    rows: own && act.remove ? <ConfirmRow label="Delete project" confirmLabel="Delete for good" text={deleteWords(p.name)} onConfirm={act.remove} /> : null,
  };
}
