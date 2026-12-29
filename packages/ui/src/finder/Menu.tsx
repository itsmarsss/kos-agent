import type { ReactElement } from "react";

import { Menu, type MenuAbout, type MenuItem } from "@kos/kit";

export type { MenuItem };

/**
 * The file manager's menu: what a right click on a row, the menu key or the
 * ⋯ in the toolbar opens, for whatever is selected. The kit's one `Menu`, at
 * the point it was asked for.
 */
export function FinderMenu({ open, onClose }: { open: { at: { x: number; y: number }; items: MenuItem[]; label: string; about?: MenuAbout } | null; onClose: () => void }): ReactElement {
  return <Menu open={open !== null} {...(open ? { at: open.at } : {})} items={open?.items ?? []} onClose={onClose} label={open?.label ?? "Actions"} className="finder-menu" {...(open?.about ? { about: open.about } : {})} />;
}
