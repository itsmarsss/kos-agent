// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DetailPane, ListLayout } from "./DetailPane.js";
import { Row, RowGroup } from "./List.js";
import { useRowMoves } from "./rowMoves.js";

interface Ran {
  el: HTMLElement;
  frames: Keyframe[];
  end: () => void;
}
let ran: Ran[];
let still: boolean;
const H = 60;

beforeEach(() => {
  ran = [];
  still = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: /reduced-motion/.test(q) && still, addEventListener: () => undefined, removeEventListener: () => undefined }));
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    let end = (): void => undefined;
    const finished = new Promise<void>((r) => (end = r));
    ran.push({ el: this, frames, end });
    return { finished, cancel: () => undefined } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  // Each row H tall, one under another; nothing else has a place.
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.matches(".list-row") ? [...this.parentElement!.children].indexOf(this) * H : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
    return this.closest(".list-col");
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

const list = (ids: string[], open?: string): ReactElement => (
  <ListLayout bar={null} mode="beside" pane={open && <DetailPane key={open} title={open} backLabel="Inbox" onClose={() => undefined} />}>
    <RowGroup label="Waiting">
      {ids.map((id) => (
        <Row key={id} id={id} title={id} onOpen={() => undefined} />
      ))}
    </RowGroup>
  </ListLayout>
);
const moved = (): string[] => ran.map(({ el, frames }) => `${el.dataset.rowId ?? el.className} ${String(frames[0]!.transform ?? frames[0]!.opacity)}`);

it("closes up under a row that leaves, which fades where it stood and is no one's", async () => {
  const { rerender, container } = render(list(["a", "b", "c", "d"]));
  expect(ran).toEqual([]);
  rerender(list(["a", "c", "d"]));
  expect(moved()).toEqual([`c translateY(${H}px)`, `d translateY(${H}px)`, "list-rows list-rows--leaving 1"]);
  const ghost = container.querySelector<HTMLElement>(".list-rows--leaving")!;
  expect([ghost.style.top, ghost.inert, ghost.getAttribute("aria-hidden"), ghost.textContent]).toEqual([`${H}px`, true, "true", "b"]);
  expect(container.querySelectorAll('[data-row-id="b"], .list-rows--leaving [data-row-main]')).toHaveLength(0);
  await act(async () => ran.at(-1)!.end());
  expect(container.querySelector(".list-rows--leaving")).toBeNull();
});

it("brings a new row in on the rise, those under it making room", () => {
  const { rerender } = render(list(["a", "b"]));
  rerender(list(["a", "n", "b"]));
  expect(moved()).toEqual(["n translateY(8px)", `b translateY(-${H}px)`]);
});

it("fades a list that became another as one, and moves nothing when no row came or went", () => {
  const { rerender } = render(list(["a", "b", "c"]));
  rerender(list(["a", "b", "c"]));
  expect(ran).toEqual([]);
  rerender(list(["x", "y"]));
  expect(moved()).toEqual(["list-col 0.4"]);
});

it("brings in the next row's pane as it takes the last one's place, not the first one opened", () => {
  const { rerender } = render(list(["a", "b"]));
  rerender(list(["a", "b"], "a"));
  ran = [];
  rerender(list(["a", "b"], "b"));
  expect(ran.map(({ el }) => el.classList.contains("list-pane"))).toEqual([true]);
});

it("cuts with reduced motion", () => {
  still = true;
  const { rerender, container } = render(list(["a", "b"], "a"));
  rerender(list(["b"], "b"));
  expect(ran).toEqual([]);
  expect(container.querySelector(".list-rows--leaving")).toBeNull();
});

it("moves rows that change places among themselves only where the list asks for it, and says nothing of a long list's next stretch", () => {
  const Ordered = ({ ids, order }: { ids: string[]; order: boolean }): ReactElement => {
    const col = useRef<HTMLDivElement>(null);
    useRowMoves(col, { order });
    return (
      <div ref={col} className="list-col">
        <ul className="list-rows">
          {ids.map((id) => (
            <Row key={id} id={id} title={id} onOpen={() => undefined} />
          ))}
        </ul>
      </div>
    );
  };
  const { rerender } = render(<Ordered ids={["a", "b", "c"]} order={false} />);
  rerender(<Ordered ids={["c", "a", "b"]} order={false} />);
  expect(ran).toEqual([]);
  cleanup();
  const ordered = render(<Ordered ids={["a", "b", "c"]} order />);
  ordered.rerender(<Ordered ids={["c", "a", "b"]} order />);
  expect(moved()).toEqual([`c translateY(${2 * H}px)`, `a translateY(${-H}px)`, `b translateY(${-H}px)`]);
  ran = [];
  ordered.rerender(<Ordered ids={["c", "a", "b", ...Array.from({ length: 40 }, (_, i) => `n${i}`)]} order />);
  expect(ran).toEqual([]);
});
