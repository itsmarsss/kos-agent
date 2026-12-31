import type { DragEvent, ReactElement, ReactNode } from "react";

import { ClockIcon, DownloadIcon, Face, heldItems, NavIcon, Row, RowGroup, TrashIcon, UploadIcon, useHeldMenu } from "@kos/kit";
import { slugWords } from "@kos/shared";

import type { Project } from "../api.js";
import { FileIcon } from "../FileIcon.js";
import { goTo } from "../navhistory.js";
import { ProjectMark } from "../ProjectMark.js";
import { hrefFor } from "../routes.js";

/**
 * Where to go, in one quiet list: the workspace and the places in it people
 * go back to, each project by its name and mark, each blob's folder, and the
 * trash last. Beside the files at a desk (`PlacesSide`), where each folder
 * takes a drop and the trash moves what was dropped into it; on a phone it
 * is the Files page's root (`PlacesRows`), each place a row that pushes its
 * folder.
 */

export type Place = { kind: "folder"; path: string } | { kind: "recents" } | { kind: "trash" } | { kind: "places" };

export function samePlace(a: Place, b: Place): boolean {
  return a.kind === b.kind && (a.kind !== "folder" || a.path === (b as { path: string }).path);
}

export interface PlaceItem {
  id: string;
  place: Place;
  label: string;
  icon: ReactNode;
  /** Whose folder it is, by the name of the page that is theirs. */
  whose?: { page: string; href: string; mark: ReactNode };
}

export interface PlaceGroup {
  title: string;
  items: PlaceItem[];
}

const folder = (path: string, label: string, icon: ReactNode, whose?: PlaceItem["whose"]): PlaceItem => ({ id: `f:${path}`, place: { kind: "folder", path }, label, icon, ...(whose ? { whose } : {}) });

export const TRASH_PLACE: PlaceItem = { id: "trash", place: { kind: "trash" }, label: "Trash", icon: <NavIcon name="trash" /> };

/** The places by group. `top` is the workspace's top-level folders that exist, `blobs` the blobs' folders by slug. */
export function placeGroups(top: readonly string[], projects: readonly Project[], blobs: readonly string[]): PlaceGroup[] {
  const places: PlaceItem[] = [
    folder(".", "Workspace", <FileIcon name="Workspace" kind="dir" size={15} />),
    { id: "recents", place: { kind: "recents" }, label: "Recents", icon: <ClockIcon /> },
    ...(top.includes("downloads") ? [folder("downloads", "Downloads", <DownloadIcon size={15} />)] : []),
    ...(top.includes("uploads") ? [folder("uploads", "Uploads", <UploadIcon size={15} />)] : []),
  ];
  // By name, as every list of projects is, KOS's own last as on the rail.
  const mine = [...projects]
    .sort((a, b) => Number(a.type === "system") - Number(b.type === "system") || a.name.localeCompare(b.name))
    .map((p) => folder(`projects/${p.slug}`, p.name, <ProjectMark slug={p.slug} name={p.name} colour={p.colour} />, { page: "Open the project", href: hrefFor({ name: "project", slug: p.slug }), mark: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> }));
  const helpers = [...blobs].sort().map((slug) => folder(`blobs/${slug}`, slugWords(slug), <Face seed={slug} size={16} label="" />, { page: "Open its chat", href: hrefFor({ name: "blobs", blob: slug }), mark: <Face seed={slug} size={28} label="" /> }));
  return [
    { title: "Places", items: places },
    ...(mine.length ? [{ title: "Projects", items: mine }] : []),
    ...(helpers.length ? [{ title: "Blobs", items: helpers }] : []),
  ];
}

type Drop = { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void };

export interface PlacesSideProps {
  groups: PlaceGroup[];
  place: Place;
  go: (place: Place) => void;
  /** What a folder here does with a drop. */
  drop: (dir: string) => Drop;
  over: string | null;
  dropOnTrash: Drop;
}

function Item({ item, current, go, drop, over }: { item: PlaceItem; current: boolean; go: (place: Place) => void; drop?: Drop | undefined; over: boolean }): ReactElement {
  return (
    <button type="button" className={`finder-side-item${current ? " is-current" : ""}${over ? " is-drop" : ""}`} aria-current={current ? "location" : undefined} onClick={() => go(item.place)} {...drop}>
      <span className="finder-side-icon">{item.icon}</span>
      <span className="finder-side-label">{item.label}</span>
    </button>
  );
}

export function PlacesSide({ groups, place, go, drop, over, dropOnTrash }: PlacesSideProps): ReactElement {
  return (
    <nav className="finder-side" aria-label="Places">
      {groups.map((g) => (
        <section key={g.title} className="finder-side-group" aria-label={g.title}>
          <p className="label finder-side-head">{g.title}</p>
          {g.items.map((item) => (
            <Item key={item.id} item={item} current={samePlace(place, item.place)} go={go} drop={item.place.kind === "folder" ? drop(item.place.path) : undefined} over={item.place.kind === "folder" && over === item.place.path} />
          ))}
        </section>
      ))}
      <div className="finder-side-foot">
        <Item item={TRASH_PLACE} current={place.kind === "trash"} go={go} drop={dropOnTrash} over={over === "#trash"} />
      </div>
    </nav>
  );
}

/** A phone's root: each place a row, pushed by a tap; a project's and a blob's folder have a long press, whose they are being a page of its own. */
export function PlacesRows({ groups, go }: { groups: PlaceGroup[]; go: (place: Place) => void }): ReactElement {
  const byId = new Map([...groups.flatMap((g) => g.items), TRASH_PLACE].map((item) => [item.id, item]));
  const open = (id: string): void => {
    const item = byId.get(id);
    if (item) go(item.place);
  };
  const held = useHeldMenu((id) => {
    const item = byId.get(id);
    const whose = item?.whose;
    return whose && { label: item.label, mark: whose.mark, items: heldItems([{ label: "Open", act: () => go(item.place) }, { label: whose.page, act: () => goTo(whose.href) }]) };
  });
  return (
    <div className="finder-places">
      {groups.map((g) => (
        <RowGroup key={g.title} title={g.title}>
          {g.items.map((item) => (
            <Row key={item.id} id={item.id} size="one" title={item.label} {...(item.whose ? { lead: item.whose.mark, bareLead: true } : { lead: item.icon, tone: "accent" as const })} onOpen={open} {...held.row(item.id)} />
          ))}
        </RowGroup>
      ))}
      <RowGroup label="Trash">
        <Row id={TRASH_PLACE.id} size="one" title={TRASH_PLACE.label} lead={<TrashIcon size={15} />} tone="muted" onOpen={open} />
      </RowGroup>
      {held.menu}
    </div>
  );
}
