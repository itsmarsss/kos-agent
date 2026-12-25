// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { COMPOSER_ROWS, grownHeight, useAutoGrow } from "./autogrow.js";

/** A box whose content is `lines` lines of 20px, under 10px of padding, as jsdom cannot lay text out. */
function Box({ lines, ceiling }: { lines: number; ceiling?: string }): ReactElement {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(ref, "x".repeat(lines));
  return (
    <textarea
      ref={(el) => {
        ref.current = el;
        if (el) Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => lines * 20 + 10 });
      }}
      style={{ lineHeight: "20px", paddingTop: "5px", paddingBottom: "5px", ...(ceiling ? { maxHeight: ceiling } : {}) }}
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

  it("keeps under the box's own max-height, and scrolls there rather than clipping", () => {
    const { container, rerender } = render(<Box lines={8} ceiling="100px" />);
    const box = container.querySelector("textarea")!;
    expect(box.style.height).toBe("100px");
    expect(box.style.overflowY).toBe("auto");
    rerender(<Box lines={2} ceiling="100px" />);
    expect(box.style.height).toBe("50px");
    expect(box.style.overflowY).toBe("hidden");
  });

  it("is sized again as the window is: a ceiling that comes down over a draft makes it scroll", () => {
    const { container } = render(<Box lines={6} />);
    const box = container.querySelector("textarea")!;
    expect([box.style.height, box.style.overflowY]).toEqual(["130px", "hidden"]);
    box.style.maxHeight = "97px";
    window.dispatchEvent(new Event("resize"));
    expect([box.style.height, box.style.overflowY]).toEqual(["97px", "auto"]);
  });

  it("takes its height in KOS for Chrome's column, under the same ceiling as the dashboard's", () => {
    const rule = (file: string, selector: RegExp): string => selector.exec(readFileSync(join(__dirname, file), "utf8"))?.[1] ?? "";
    const panel = rule("../../browser-extension/static/kos.css", /\.composer textarea \{([^}]*)\}/);
    expect(panel).toContain("flex: none");
    expect(panel).toContain("max-height: 40vh");
    expect(rule("../../ui/src/styles.css", /\.chats-composer textarea \{([^}]*)\}/)).toContain("max-height: 40vh");
  });
});
