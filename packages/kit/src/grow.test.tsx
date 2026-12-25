// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GrowMore, useGrowing } from "./grow.js";

let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
vi.stubGlobal(
  "IntersectionObserver",
  class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      seen = cb;
    }
    observe(): void {}
    disconnect(): void {}
  },
);

afterEach(cleanup);

function List({ name, total, reach }: { name: string; total: number; reach?: number }): React.ReactElement {
  const { shown, more } = useGrowing(name, total, { step: 10, ...(reach === undefined ? {} : { reach }) });
  return (
    <ul>
      {Array.from({ length: shown }, (_, i) => (
        <li key={i}>row {i}</li>
      ))}
      {more && <GrowMore onMore={more} />}
    </ul>
  );
}

describe("a long list drawn a stretch at a time", () => {
  it("draws the first stretch, and the next as its end nears the screen, up to the whole list", () => {
    const { container } = render(<List name="a" total={25} />);
    expect(screen.getAllByText(/^row/)).toHaveLength(10);
    act(() => seen?.([{ isIntersecting: true }]));
    expect(screen.getAllByText(/^row/)).toHaveLength(20);
    act(() => seen?.([{ isIntersecting: true }]));
    expect(screen.getAllByText(/^row/)).toHaveLength(25);
    // All drawn: nothing left to ask for.
    expect(container.querySelector(".grow-more")).toBeNull();
  });

  it("draws as far as the row that must show", () => {
    render(<List name="b" total={100} reach={34} />);
    expect(screen.getAllByText(/^row/)).toHaveLength(40);
  });

  it("comes back as far as it had grown", () => {
    const first = render(<List name="c" total={100} />);
    act(() => seen?.([{ isIntersecting: true }]));
    first.unmount();
    render(<List name="c" total={100} />);
    expect(screen.getAllByText(/^row/)).toHaveLength(20);
  });

  it("draws a short list whole", () => {
    const { container } = render(<List name="d" total={4} />);
    expect(screen.getAllByText(/^row/)).toHaveLength(4);
    expect(container.querySelector(".grow-more")).toBeNull();
  });
});
