import { useEffect, useState, type ReactElement } from "react";

import { Row, RowGroup, SheetFoot, When } from "@kos/kit";
import { bytesWords } from "@kos/shared";

import { api, type TrashedFile } from "../api.js";
import { FileIcon } from "../FileIcon.js";
import { ConfirmButton } from "../kit.js";
import { Modal } from "../Modal.js";
import { parentOf } from "./model.js";
import { toneOf } from "./rows.js";
import { FinderMenu } from "./Menu.js";

/**
 * The trash, on the kit's rows: what was moved there, from where and when,
 * each with Restore and Delete forever, as every trash has them. At a desk
 * the two verbs take the time's place under the pointer; a press on a row
 * (the only way under a finger) opens them as its menu. Delete forever and
 * Empty trash each ask once, saying it cannot be undone. Nothing leaves the
 * trash any other way.
 */
export function TrashView({ onChanged, onDone, onError, onCount, where }: { onChanged: () => void; onDone?: (text: string) => void; onError: (text: string) => void; onCount: (n: number) => void; /** A folder in words, as the bar says it: a project by its name. */ where: (dir: string) => string }): ReactElement {
  const [items, setItems] = useState<TrashedFile[] | null>(null);
  useEffect(() => onCount(items?.length ?? 0), [items, onCount]);
  /** What is asked about before it goes for good: one thing, or all of it. */
  const [asking, setAsking] = useState<TrashedFile | "all" | null>(null);
  const [menu, setMenu] = useState<{ item: TrashedFile; at: { x: number; y: number } } | null>(null);
  const read = (): void => {
    void api
      .fileTrash()
      .then((t) => setItems(t.items))
      .catch((err: unknown) => onError(err instanceof Error ? err.message : String(err)));
  };
  useEffect(read, []);
  const act = (work: Promise<unknown>, done?: string): void => {
    void work
      .then(() => {
        read();
        onChanged();
        if (done) onDone?.(done);
      })
      .catch((err: unknown) => onError(err instanceof Error ? err.message : String(err)));
  };
  const from = (item: TrashedFile): string => where(parentOf(item.path));
  const restore = (item: TrashedFile): void => act(api.restoreFile(item.id), `Restored ${item.name} to ${from(item)}`);
  const gone = asking === "all" ? `${items?.length ?? 0} item${items?.length === 1 ? "" : "s"} will be deleted for good.` : asking ? `${asking.name} will be deleted for good.` : "";

  return (
    <div className="finder-trash">
      <div className="finder-trash-bar" data-heads="">
        <span>{items === null ? "" : items.length === 0 ? "Empty" : `${items.length} item${items.length === 1 ? "" : "s"}`}</span>
        <button type="button" className="btn btn--sm btn--danger" disabled={!items?.length} onClick={() => setAsking("all")}>
          Empty trash
        </button>
      </div>
      {items && items.length > 0 && (
        <RowGroup label="Trash">
          {items.map((item) => (
            <Row
              key={item.id}
              id={item.id}
              title={<span className="finder-name">{item.name}</span>}
              label={`${item.name}, from ${from(item)}`}
              lead={<FileIcon name={item.name} kind={item.kind} size={18} />}
              tone={toneOf(item)}
              meta={[`From ${from(item)}`, item.kind === "file" ? bytesWords(item.size) : "Folder"]}
              time={<When at={item.trashedAt} />}
              actions={
                <>
                  <button type="button" className="btn btn--sm" onClick={() => restore(item)}>
                    Restore
                  </button>
                  <ConfirmButton label="Delete forever" text={`Delete ${item.name} for good? This cannot be undone.`} confirmLabel="Delete" onConfirm={() => act(api.emptyFileTrash([item.id]))} />
                </>
              }
              onOpen={() => {
                const r = [...document.querySelectorAll<HTMLElement>(".finder-trash [data-row-id]")].find((el) => el.dataset.rowId === item.id)?.getBoundingClientRect();
                setMenu({ item, at: r ? { x: r.left + 24, y: r.bottom } : { x: 0, y: 0 } });
              }}
              onHold={(_, at) => setMenu({ item, at })}
            />
          ))}
        </RowGroup>
      )}
      <FinderMenu
        open={
          menu && {
            at: menu.at,
            label: `Actions for ${menu.item.name}`,
            about: { name: menu.item.name, mark: <FileIcon name={menu.item.name} kind={menu.item.kind} size={20} /> },
            items: [
              { label: "Restore", act: () => restore(menu.item) },
              { label: "Delete forever", act: () => setAsking(menu.item), danger: true, divided: true },
            ],
          }
        }
        onClose={() => setMenu(null)}
      />
      <Modal
        open={asking !== null}
        size="sm"
        title={asking === "all" ? "Empty the trash?" : "Delete forever?"}
        onClose={() => setAsking(null)}
        footer={
          <SheetFoot
            onCancel={() => setAsking(null)}
            primary={
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  const what = asking;
                  setAsking(null);
                  if (what) act(what === "all" ? api.emptyFileTrash() : api.emptyFileTrash([what.id]));
                }}
              >
                {asking === "all" ? "Empty trash" : "Delete forever"}
              </button>
            }
          />
        }
      >
        <p className="file-dialog">{gone} This cannot be undone.</p>
      </Modal>
    </div>
  );
}
