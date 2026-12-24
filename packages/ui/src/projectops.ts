import { useCallback, useRef, useState } from "react";
import { toast } from "@kos/kit";
import { isState, STATE_WORDS } from "@kos/shared";

import { api, type Project } from "./api.js";
import type { ProjectChange } from "./ProjectEdit.js";

/**
 * What the owner does to a project, the same from the Projects list and
 * from its own page: save an edit (only what changed), and set its status,
 * which is reversible and so acts at once with Undo.
 */
export interface ProjectOps {
  busy: boolean;
  save: (slug: string, change: ProjectChange) => Promise<void>;
  setStatus: (project: Pick<Project, "slug" | "name" | "status">, status: string) => Promise<void>;
}

export function useProjectOps(onChanged: () => void | Promise<void>): ProjectOps {
  const [busy, setBusy] = useState(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const save = useCallback(async (slug: string, change: ProjectChange): Promise<void> => {
    const { colour, ...words } = change;
    setBusy(true);
    try {
      try {
        if (Object.keys(words).length > 0) await api.updateProject(slug, words);
        if (colour !== undefined) await api.setProjectColour(slug, colour);
      } finally {
        // Read again whatever happened: a save that half failed has still written its first half.
        await changed.current();
      }
      toast.success("Saved");
    } finally {
      setBusy(false);
    }
  }, []);

  const setStatus = useCallback(async (project: Pick<Project, "slug" | "name" | "status">, status: string): Promise<void> => {
    const write = async (to: string, undo?: string): Promise<void> => {
      setBusy(true);
      try {
        await api.setProjectStatus(project.slug, to);
        await changed.current();
        const word = isState(to) ? STATE_WORDS[to].word : to;
        toast.success(`${project.name} is ${word.toLowerCase()}`, undo === undefined ? {} : { action: { label: "Undo", run: () => void write(undo) } });
      } catch (err) {
        toast.error(err);
      } finally {
        setBusy(false);
      }
    };
    if (status !== project.status) await write(status, project.status);
  }, []);

  return { busy, save, setStatus };
}
