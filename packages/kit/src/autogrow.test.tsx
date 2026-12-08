// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { COMPOSER_ROWS, grownHeight, useAutoGrow } from "./autogrow.js";

/** A box whose content is `lines` lines of 20px, under 10px of padding, as jsdom cannot lay text out. */
function Box({ lines }: { lines: number }): ReactElement {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(ref, "x".repeat(lines));
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        if (el) Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => lines * 20 + 10 });
      }}
      style={{ lineHeight: "20px", paddingTop: "5px", paddingBottom: "5px" }}
      readOnly
    />
  );
}

describe("a composer that grows", () => {
  it("grows a line at a time with what is typed, without scrolling", () => {
    const { container, rerender } = render(<Box lines={1} />);
    const box = container.querySelector("textarea")!;
    expect(box.style.height).toBe("30px");
    rerender(<Box lines={4} />);
    expect(box.style.height).toBe("90px");
    expect(box.style.overflowY).toBe("hidden");
  });

  it("stops at the dashboard's twelve lines, then scrolls", () => {
    const { container } = render(<Box lines={30} />);
    const box = container.querySelector("textarea")!;
    expect(box.style.height).toBe(`${COMPOSER_ROWS * 20 + 10}px`);
    expect(box.style.overflowY).toBe("auto");
    expect(grownHeight(30 * 20 + 10, 20, 10, COMPOSER_ROWS)).toEqual({ height: 250, scrolls: true });
  });

  it("is free to take its height in KOS for Chrome's column: no flex basis or ceiling of its own", () => {
    const css = readFileSync(join(__dirname, "../../browser-extension/static/kos.css"), "utf8");
    const rule = /\.composer textarea \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("flex: none");
    expect(rule).not.toContain("max-height");
  });
});
